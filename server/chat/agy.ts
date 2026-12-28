import fs from 'fs';
import os from 'os';
import path from 'path';
import { setTimeout as sleep } from 'node:timers/promises';
import { WIN } from '../base/paths.ts';
import { quoteCommand } from '../base/proc.ts';
import { HttpError } from '../base/http.ts';
import { logErr } from '../base/util.ts';
import * as agyStore from '../base/agystore.ts';
import { agyLogout } from './agylogout.ts';
import * as agysteps from './agysteps.ts';
import * as agysubs from './agysubs.ts';
import { agyQuota, type AgyLimit } from './agyquota.ts';
import { fakeAgyHub } from './host.ts';
import { need, tail, text } from './keyed.ts';
import type { AgentDef, AgyAccount, AgySeen, AgyTokenEntry, Chat, Core } from './chat.ts';

function agyCmd() {
  const installed = path.join(os.homedir(), '.gemini', 'bin', WIN ? 'agy.exe' : 'agy');
  return fs.existsSync(installed) ? installed : 'agy';
}
let ways = [
  { id: 'oauth-personal', name: 'Log in with Google', description: 'Log in with your Google account' },
  { id: 'oauth-business', name: 'Log in with Gemini Enterprise', description: 'Log in with your Gemini Enterprise account' },
  { id: 'gemini-api-key', name: 'Gemini API key', description: 'Use an API key with Gemini Developer API' },
  { id: 'agent-platform', name: 'Gemini Enterprise Agent Platform', description: 'Use Gemini Enterprise Agent Platform (formerly Vertex AI) with Application Default Credentials' },
];
const AGY_KEY = 'gemini-api-key';
export const SKIP = 'skip-permissions', SANDBOX = 'sandbox';
const GOOGLE = new Set(['oauth-personal', 'oauth-business']);
const LOG = /^acp-server-(\d{4})(\d\d)(\d\d)_(\d\d)(\d\d)(\d\d)-(\d+)\.log$/;
const KEEP_MS = 30 * 24 * 3600e3;
function pruneAgyLog(log: AgyTokenEntry[] | undefined, now = Date.now()): AgyTokenEntry[] {
  if (!Array.isArray(log)) return [];
  return log.filter((e) => e && typeof e.at === 'number' && now - e.at <= KEEP_MS && e.total > 0);
}
export function recordAgyUsage(usage: any, at = Date.now()): AgyTokenEntry | null {
  if (!usage || typeof usage !== 'object') return null;
  const input = Number(usage.inputTokens ?? usage.input ?? 0) || 0;
  const output = Number(usage.outputTokens ?? usage.output ?? 0) || 0;
  const cached = (Number(usage.cachedReadTokens ?? usage.cached ?? 0) || 0) + (Number(usage.cachedWriteTokens ?? 0) || 0);
  const thinking = Number(usage.thoughtTokens ?? usage.thinking ?? 0) || 0;
  const total = Number(usage.totalTokens ?? usage.total ?? 0) || input + output + cached + thinking;
  return total > 0 ? { at, total, input, output, cached, thinking } : null;
}
async function email(c: Chat) {
  const dir = path.join(agyStore.agyHome(), 'log'), from = Math.floor((c.agyAt || 0) / 1e3) * 1e3, pid = c.proc?.pid;
  const logs: { name: string; start: number; mine: boolean }[] = [];
  for (const name of await fs.promises.readdir(dir).catch(() => [] as string[])) {
    const m = LOG.exec(name), start = m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : 0;
    if (!m || start < from) continue;
    const st = await fs.promises.stat(path.join(dir, name)).catch(() => null);
    if (st && st.mtimeMs >= from) logs.push({ name, start, mine: +m[7] === pid });
  }
  logs.sort((x, y) => +y.mine - +x.mine || x.start - y.start);
  for (const l of logs) {
    const found = [...(await fs.promises.readFile(path.join(dir, l.name), 'utf8').catch(() => '')).matchAll(/applyAuthResult: email=([^,\s]+)/g)];
    if (found.length) return found[found.length - 1][1];
  }
  return null;
}
const SANDBOX_OPTION = { value: SANDBOX, name: 'Sandbox', description: 'Runs terminal commands inside a restricted sandbox with workspace access and no network. Fewer approval prompts without skipping all permissions.' };
const SKIP_OPTION = { value: SKIP, name: 'Dangerously skip permissions', description: 'Approves every tool request without asking: file edits, commands, web requests and MCP tools. Your deny rules still apply. Use it only where a mistake can be undone.' };
const noModels = (s: any) => Array.isArray(s?.configOptions) && !s.configOptions.find((o: any) => o.id === 'model')?.options?.length;
const options = (c: Chat, list: any[]) => list?.map((o) => (o.id !== 'mode' ? o : { ...o, options: [...o.options, SANDBOX_OPTION, SKIP_OPTION], ...(c.agySkip ? { currentValue: SKIP } : c.agySandbox ? { currentValue: SANDBOX } : {}) }));

export function antigravityAgent(k: Core) {
  let outs = 0;
  function accounts() {
    const a = k.auth().antigravity || {};
    if (a.accounts) return { accounts: a.accounts, use: a.accounts.some((x) => x.id === a.use) ? a.use : undefined };
    return a.method ? { accounts: [{ id: 'g1', method: a.method, ...(a.apiKey ? { apiKey: a.apiKey } : {}), ...(a.fresh ? { fresh: true } : {}) }], use: 'g1' } : { accounts: [] as AgyAccount[], use: undefined };
  }
  function save(list: AgyAccount[], use: string | undefined) {
    const a = k.auth(), own = a.antigravity?.own;
    k.saveAuth({ ...a, antigravity: { accounts: list, ...(use ? { use } : {}), ...(own ? { own } : {}) } });
  }
  function way(): { id?: string; method: string | null; apiKey?: string; fresh?: boolean } {
    const { accounts: list, use } = accounts(), acc = list.find((x) => x.id === use);
    return acc ? { id: acc.id, method: acc.method, apiKey: acc.apiKey, fresh: acc.fresh } : { method: process.env.GEMINI_API_KEY ? AGY_KEY : null };
  }
  function note(id: string | null | undefined, fn: (x: AgySeen) => AgySeen) {
    try {
      keep(id, fn);
    } catch (e) {
      logErr('agy.note', e);
    }
  }
  function keep(id: string | null | undefined, fn: (x: AgySeen) => AgySeen) {
    if (id) {
      const { accounts: list, use } = accounts(), acc = list.find((x) => x.id === id);
      if (acc) save(list.map((x) => (x === acc ? { ...x, ...fn(x) } : x)), use);
      return;
    }
    const a = k.auth(), g = a.antigravity || {};
    k.saveAuth({ ...a, antigravity: { ...g, own: { ...g.own, ...fn(g.own || {}) } } });
  }
  async function seen(c: Chat, s: any) {
    const then = outs;
    const tier = s?._meta?.antigravity?.tier?.name, acc = accounts().accounts.find((x) => x.id === c.agyAcc);
    if (typeof tier === 'string' && tier) note(c.agyAcc, () => ({ tier }));
    if (acc ? !GOOGLE.has(acc.method) : way().method) return;
    for (const ms of [0, 1e3, 5e3, 30e3]) {
      if (ms) await sleep(ms, undefined, { ref: false });
      const found = await email(c);
      if (then !== outs) return;
      if (found) return note(c.agyAcc, (x) => (x.email === found ? {} : { email: found, ...(x.email ? { tokens: 0, tokenLog: [] } : {}) }));
    }
  }
  const line = (w: { method: string | null; apiKey?: string }) => (!w.method ? 'your Antigravity CLI sign-in' : w.method === AGY_KEY ? `API key ${tail(w.apiKey || process.env.GEMINI_API_KEY)}${w.apiKey ? '' : ' (from the environment)'}` : ways.find((x) => x.id === w.method)?.name || w.method);
  function info() {
    const w = way(), { accounts: list, use } = accounts(), now = Date.now();
    const seenOf = (x: AgySeen = {}) => {
      const hasLog = Array.isArray(x.tokenLog);
      const tokenLog = hasLog ? pruneAgyLog(x.tokenLog, now) : undefined;
      const tokens = hasLog ? tokenLog!.reduce((s, e) => s + e.total, 0) : x.tokens || 0;
      return { email: x.email || null, tier: x.tier || null, tokens, ...(hasLog ? { tokenLog } : {}) };
    };
    const shown = list.map((x) => ({ id: x.id, method: x.method, line: line(x), inUse: x.id === use, ...seenOf(x) }));
    return { method: w.method, line: line(w), ways, accounts: shown, use: use || null, ...seenOf(list.find((x) => x.id === use) || k.auth().antigravity?.own) };
  }
  const keyNow = () => {
    const w = way();
    return `${w.method}|${w.apiKey || ''}`;
  };
  function env() {
    const out = { ...process.env }, { method, apiKey } = way();
    if (method !== AGY_KEY) delete out.GEMINI_API_KEY;
    else if (apiKey) out.GEMINI_API_KEY = apiKey;
    return out;
  }
  function switched() {
    k.dropSpares('antigravity');
    let busy = 0;
    for (const c of k.chats()) {
      if (c.agent !== 'antigravity' || c.quiet || !c.kept || c.asleep || c.ended) continue;
      if (c.busy || (c.queue.length && !c.held) || c.own) busy += +(c.napAfter = true);
      else if (c.inited && c.sessionId && !c.rousing) {
        c.hydrated = true;
        k.nap(c);
      }
    }
    return busy;
  }
  function saveWay(method: string, apiKey: unknown) {
    if (!ways.some((w) => w.id === method)) throw new HttpError(400, 'no such way to sign in');
    const { accounts: list, use } = accounts(), now = list.find((x) => x.id === use);
    const key = method === AGY_KEY ? text(apiKey, /^\S{20,200}$/, 'API key') || (now?.method === AGY_KEY ? now.apiKey : undefined) : undefined;
    if (method === AGY_KEY) need(key || process.env.GEMINI_API_KEY, 'API key');
    let acc = list.find((x) => x.method === method && (method !== AGY_KEY || x.apiKey === key));
    if (!acc) {
      let n = 1;
      while (list.some((x) => x.id === 'g' + n)) n++;
      acc = { id: 'g' + n, method, ...(key ? { apiKey: key } : {}) };
    }
    const id = acc.id;
    save([...list.filter((x) => x.id !== id), { ...acc, fresh: true }], id);
    return switched();
  }
  async function signOut() {
    const { cmd, args } = k.agentOf('antigravity'), clean = env();
    delete clean.GEMINI_API_KEY;
    try {
      await agyLogout(cmd, args, clean);
    } catch (e) {
      throw new HttpError(502, `Antigravity CLI couldn't sign out: ${(e as Error).message}.`);
    }
    outs++;
    read = null;
    const list = accounts().accounts.map((x) => (GOOGLE.has(x.method) ? { id: x.id, method: x.method } : x));
    k.saveAuth({ ...k.auth(), antigravity: { accounts: list } });
    return switched();
  }
  function use(id: string) {
    const { accounts: list } = accounts(), acc = list.find((x) => x.id === id);
    if (!acc) throw new HttpError(404, 'no such account');
    save(list.map((x) => (x.id === id ? { ...x, fresh: true } : x)), id);
    return switched();
  }
  function forget(id: string) {
    const { accounts: list, use: now } = accounts();
    if (!list.some((x) => x.id === id)) throw new HttpError(404, 'no such account');
    save(list.filter((x) => x.id !== id), now === id ? undefined : now);
    return now === id ? switched() : 0;
  }
  async function signIn(c: Chat) {
    const { id, method, fresh } = way();
    if (!method || (!fresh && method !== AGY_KEY)) return;
    await k.rpc(c, 'authenticate', { methodId: method });
    if (!fresh || !id) return;
    const { accounts: list, use: now } = accounts();
    save(list.map((x) => (x.id === id ? { ...x, fresh: undefined } : x)), now);
  }
  async function setMode(c: Chat, mode: string) {
    const skip = mode === SKIP, sandbox = mode === SANDBOX;
    if (c.busy && !skip) throw new HttpError(409, 'Wait for this turn to end, or stop it, then change this mode.');
    const wasSkip = !!c.agySkip, wasSandbox = !!c.agySandbox;
    if (wasSkip !== skip || wasSandbox !== sandbox) {
      c.agySkip = skip;
      c.agySandbox = sandbox;
      if (c.busy) {
        c.napAfter = true;
        c.saved();
        const configs = k.setNow(c).configs;
        if (configs) k.emit(c, { type: 'update', update: { sessionUpdate: 'config_option_update', configOptions: k.optionsOf(c, configs) } });
        return null;
      }
      c.hydrated = true;
      k.nap(c);
      try {
        c = k.wake(c);
        await c.woken;
      } catch (e: any) {
        c.agySkip = wasSkip;
        c.agySandbox = wasSandbox;
        throw e;
      }
      c.saved();
    }
    return skip || sandbox ? null : k.rpc(c, 'session/set_config_option', { sessionId: c.sessionId, configId: 'mode', value: mode });
  }
  let read: { at: number; key: string; said: Promise<AgyLimit[] | null> } | null = null;
  function limits(max = 60e3) {
    const { method } = way();
    if (method && !GOOGLE.has(method)) return Promise.resolve([] as AgyLimit[]);
    const key = keyNow();
    if (!read || read.key !== key || Date.now() - read.at > max) {
      const fake = fakeAgyHub();
      const now = { at: Date.now(), key, said: agyQuota(fake ? process.execPath : agyCmd(), fake ? [fake] : [], env()) };
      read = now;
      now.said.then((list) => list || (now.at = 0));
    }
    return read.said;
  }
  let cmdOver: string | null = null, probeOver: string | null = null;
  const def: AgentDef = {
    name: 'Antigravity Agent',
    word: 'Antigravity',
    program: 'antigravity',
    get cmd() { return cmdOver ?? agyCmd(); },
    set cmd(v: string) { cmdOver = v; },
    args: ['acp'],
    get probe() { return probeOver ?? `${quoteCommand(agyCmd())} --version`; },
    set probe(v: string) { probeOver = v; },
    hint: 'Antigravity Agent needs Antigravity CLI 1.5 or newer on this PC: antigravity.google/docs/cli.',
    protocol: 'acp',
    rewind: 'copy',
    compact: true,
    steer: 'prompt',
    asking: ['default', 'plan'],
    bypass: [SKIP],
    plans: [],
    effortId: 'thought_level',
    store: agyStore,
    env,
    keyNow,
    spareKey: () => 'agy:' + JSON.stringify(way()),
    spareMode: (mode) => (mode === SKIP || mode === SANDBOX ? mode : ''),
    applySpareMode: (c, mode) => {
      if (mode === SKIP) c.agySkip = true;
      else if (mode === SANDBOX) c.agySandbox = true;
    },
    info,
    saveKey: async (body) => {
      const busy = body.method == null ? await signOut() : saveWay(String(body.method), body.apiKey);
      return { ...info(), busy };
    },
    login: { cmd: () => `${quoteCommand(agyCmd())} acp --login` },
    boot: (c) => void Object.assign(c, { agyAcc: way().id || null, agyAt: Date.now() }),
    flags: (c) => [...(c.agySkip ? ['--dangerously-skip-permissions'] : []), ...(c.agySandbox ? ['--sandbox'] : [])],
    authenticate: async (c, init) => {
      if (init?.authMethods?.length) ways = init.authMethods;
      await signIn(c);
    },
    opened: (c, s, first) => {
      if (first && noModels(s)) throw Object.assign(new Error('Not signed in yet.'), { code: -32000 });
      agysteps.begin(c);
      if (first) seen(c, s).catch(() => {});
    },
    options,
    mode: (c) => (c.agySkip ? SKIP : c.agySandbox ? SANDBOX : undefined),
    setMode: (c, mode, config) => {
      const to = typeof mode === 'string' ? mode : config?.id === 'mode' ? String(config.value) : '';
      if (!to || (to !== SKIP && to !== SANDBOX && !c.agySkip && !c.agySandbox)) return undefined;
      return setMode(c, to).then((r) => {
        if (r?.configOptions) k.emit(c, { type: 'update', update: { sessionUpdate: 'config_option_update', configOptions: options(c, r.configOptions) } });
        else if (typeof mode === 'string') {
          const list = k.setNow(c).configs;
          if (list) k.emit(c, { type: 'update', update: { sessionUpdate: 'config_option_update', configOptions: k.optionsOf(c, list) } });
        }
        if (typeof mode === 'string') k.emit(c, { type: 'update', update: { sessionUpdate: 'current_mode_update', currentModeId: to } });
      });
    },
    used: (c, r) => {
      const entry = recordAgyUsage(r?.usage);
      if (entry) note(c.agyAcc, (x) => ({ tokens: (x.tokens || 0) + entry.total, tokenLog: [...pruneAgyLog(x.tokenLog, entry.at), entry] }));
    },
    waiting: (c) => agysubs.waiting(c),
    cancel: (c) => agysubs.cancel(c),
  };
  return { def, info, use, forget, limits };
}
