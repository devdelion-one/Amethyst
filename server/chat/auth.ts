import { spawn, exec, execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { setTimeout as sleep } from 'node:timers/promises';
import { configDir } from './transcripts.ts';
import * as live from '../base/live.ts';
import * as accts from '../base/accounts.ts';
import * as spares from './spares.ts';
import { atWork } from './behind.ts';
import type { Account, Share } from '../base/accounts.ts';
import { logErr, readOwn, replaceSync } from '../base/util.ts';
import { caseKey, WIN } from '../base/paths.ts';
import { HttpError } from '../base/http.ts';
import { need, tail, text } from './keyed.ts';
import { hasFakeAgent } from './host.ts';
import type { AuthCfg, Chat, Core, How, Limit } from './chat.ts';

type Limits = { claude: (id: string | null | undefined, max?: number, am?: number) => Promise<Limit[] | null>; forget: (id: string) => void; codex?: (id?: string, max?: number) => Promise<Limit[] | null>; forgetCodex?: (id?: string) => void };
type Init = { dataDir: string; claudeTerms?: (id?: string, am?: number) => number; claudeTermsOn?: (id: string) => number; archive?: (from: string, label: string) => Promise<unknown>; limits?: Limits };

const KEY = /^sk-ant-[\w-]{20,}$/;
let k: Core;
let authFile: string | null = null, claudeTermsOff: (id?: string, am?: number) => number = () => 0, claudeTermsOn: (id: string) => number = () => 0;
let lim: Limits = { claude: async () => null, forget: () => {} };
const onSave: (() => void)[] = [];
const wire = (kit: Core) => void (k = kit);
function init({ dataDir, claudeTerms, claudeTermsOn: on, archive, limits }: Init) {
  authFile = path.join(dataDir, 'agents.json');
  if (claudeTerms) claudeTermsOff = claudeTerms;
  if (on) claudeTermsOn = on;
  if (limits) lim = limits;
  accts.init({ archive, inUse: (am) => accountNow(readAuth(), am) });
}
const limitsOf = (id: string | null | undefined, max?: number, am?: number) => lim.claude(id, max, am);
const forgetLimits = (id: string) => lim.forget(id);
const codexLimitsOf = (id?: string, max?: number) => (lim.codex ? lim.codex(id, max) : Promise.resolve(null));
const forgetCodexLimits = (id?: string) => lim.forgetCodex?.(id);
const termsOff = (id?: string, am?: number) => claudeTermsOff(id, am);

const METHODS: Record<string, { label: string; login?: string }> = {
  claude: { label: 'Claude Code' },
  console: { label: 'Anthropic Console account', login: '--console' },
  key: { label: 'Anthropic API key' },
  bedrock: { label: 'Amazon Bedrock' },
  aws: { label: 'Claude Platform on AWS' },
  vertex: { label: 'Google Cloud' },
  foundry: { label: 'Microsoft Foundry' },
};
let lastRead: AuthCfg | null = null, missed = '';
function readAuth(): AuthCfg {
  const { got, bad } = readOwn<AuthCfg>(authFile!);
  if (!bad) return structuredClone((lastRead = got || {}));
  if (!lastRead) missed = bad;
  return structuredClone(lastRead || {});
}
const onSaveAuth = (fn: () => void) => void onSave.push(fn);
function saveAuth(obj: AuthCfg) {
  const bad = readOwn(authFile!).bad || missed;
  missed = '';
  if (bad) throw new HttpError(409, bad);
  onSave.forEach((fn) => fn());
  replaceSync(authFile!, JSON.stringify(obj), { mode: 0o600 });
}
function writeAuth(patch: AuthCfg) {
  saveAuth({ ...readAuth(), ...patch });
}

const accountsOf = (a = readAuth()): Account[] => [{ id: 'default' }, ...(a.accounts || [])];
const accountNow = (a = readAuth(), am = 1) => accountsOf(a).find((x) => x.id === ((am > 1 && a.ams?.[am]) || a.account)) || accountsOf(a)[0];
function pinAm(am: number) {
  const a = readAuth();
  if (am <= 1 || a.ams?.[am]) return;
  try {
    writeAuth({ ams: { ...a.ams, [am]: accountNow(a).id } });
  } catch (e) {
    logErr('auth.pinAm', e);
  }
}
const amOf = (c: Chat): number => live.get(c.id)?.am || 1;
const accountDirs = () => accountsOf().flatMap((a) => (a.dir ? [a.dir] : []));
const accountEnv = (acc: Account) => (acc.dir ? { CLAUDE_CONFIG_DIR: acc.dir } : {});
const repairs = new Map<string, accts.Ready>();
const runsOn = (id: string) => [...k.chats()].filter((c) => c.acct === id && !c.ended && c.proc && c.proc.exitCode == null).length + claudeTermsOn(id);
function tidy(acc: Account) {
  if (!acc.dir) return null;
  const r = accts.ready(acc, !runsOn(acc.id));
  const was = repairs.get(acc.id);
  if (r.fixed.length || r.kept.length || r.waits.length) repairs.set(acc.id, { fixed: [...new Set([...(was?.fixed || []), ...r.fixed])], kept: [...new Set([...(was?.kept || []), ...r.kept])], waits: r.waits });
  else if (was) repairs.set(acc.id, { ...was, waits: [] });
  return r;
}
const tidyLater = (id: string) => setTimeout(() => {
  const acc = accountsOf().find((x) => x.id === id);
  if (acc && repairs.get(id)?.waits.length) tidy(acc);
}, 1500).unref?.();
const claudeAccount = (am = 1) => {
  pinAm(am);
  const acc = accountNow(readAuth(), am);
  tidy(acc);
  return { id: acc.id, env: accountEnv(acc), settings: (root: string) => accts.memorySetting(acc, root) };
};
const tilde = (p: string) => (caseKey(p).startsWith(caseKey(os.homedir()) + path.sep) ? '~' + p.slice(os.homedir().length).split(path.sep).join('/') : p);
function accountSetup(acc: Account) {
  const r = repairs.get(acc.id);
  return { id: acc.id, dir: acc.dir || configDir(), where: tilde(acc.dir || configDir()), share: accts.shareOf(acc), items: accts.items(acc), fixed: r?.fixed || [], kept: r?.kept || [], waits: r?.waits || [], running: runsOn(acc.id) };
}
const FAKE_CC = process.env.MIND_CLAUDE_CODE;
let claudeCode: { path: string | null; signedIn: boolean; accounts: Partial<Record<string, { signedIn: boolean; email: string; plan: string }>>; at: number } = { path: null, signedIn: false, accounts: {}, at: 0 }, ccReading: Promise<void> | null = null, ccQueued: Promise<void> | null = null;
let claudeDeduped: { email: string } | null = null;
function takeClaudeDedup() {
  const d = claudeDeduped;
  claudeDeduped = null;
  return d;
}
const ccExec = (file: string, args: string[], env: NodeJS.ProcessEnv) =>
  new Promise<{ out: string; err: Error | null; stderr: string }>((res) =>
    execFile(FAKE_CC ? process.execPath : file, FAKE_CC ? [FAKE_CC, ...args] : args, { timeout: 15e3, windowsHide: true, env }, (err, out, stderr) =>
      res({ out: String(out || ''), err: err || null, stderr: String(stderr || '') }),
    ),
  );
const ccRun = async (file: string, args: string[], env: NodeJS.ProcessEnv) => {
  const r = await ccExec(file, args, env);
  if (r.err && !r.out.trim()) logErr(`auth.ccRun(${args.join(' ')})`, r.stderr.trim() || r.err);
  return r.out;
};
function ccProgram(found: string[]) {
  const real = found.find((p) => !WIN || /\.exe$/i.test(p));
  if (real) return real;
  for (const p of found) {
    const pkg = path.join(path.dirname(p), 'node_modules', '@anthropic-ai', 'claude-code');
    const hit = [path.join(pkg, 'bin', 'claude.exe'), path.join(pkg, 'cli.js')].find((x) => fs.existsSync(x));
    if (hit) return hit;
  }
  return null;
}
async function ccLocate() {
  if (FAKE_CC !== undefined) return FAKE_CC || null;
  const out = await new Promise<string>((res) => exec(WIN ? 'where claude' : 'command -v claude', { timeout: 15e3, windowsHide: true }, (_e, o) => res(String(o || ''))));
  const usual = path.join(os.homedir(), '.local', 'bin', WIN ? 'claude.exe' : 'claude');
  return ccProgram([...out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean), ...(fs.existsSync(usual) ? [usual] : [])]);
}
function readClaudeCode(force = false): Promise<void> {
  if (ccReading) {
    if (!force) return ccReading;
    return (ccQueued ||= ccReading.then(() => {
      ccQueued = null;
      return readClaudeCode(false);
    }));
  }
  return (ccReading = (async () => {
    const file = await ccLocate();
    const accounts: typeof claudeCode.accounts = {};
    const list = accountsOf();
    if (file) {
      await Promise.all(list.map(async (acc) => {
        tidy(acc);
        let s: any = null;
        const r = await ccExec(file, ['auth', 'status'], { ...envFor({ method: null, cfg: {} }), ...accountEnv(acc) });
        try {
          s = JSON.parse(r.out);
        } catch (e) {
          logErr(`auth.status(${acc.id})`, r.err ? `${r.err.message}${r.stderr.trim() ? `: ${r.stderr.trim()}` : ''}` : e);
        }
        if (s && typeof s === 'object') {
          accounts[acc.id] = { signedIn: s.loggedIn === true, email: String(s.email || ''), plan: String(s.subscriptionType || '') };
        } else if (claudeCode.accounts[acc.id]) {
          accounts[acc.id] = claudeCode.accounts[acc.id];
        } else {
          accounts[acc.id] = { signedIn: false, email: '', plan: '' };
        }
      }));
      const seen = new Map<string, Account>();
      const drop: Account[] = [];
      for (const acc of list) {
        const info = accounts[acc.id];
        if (!info?.signedIn || !info.email) continue;
        const key = info.email.trim().toLowerCase();
        if (seen.has(key)) {
          if (acc.dir) {
            drop.push(acc);
            claudeDeduped = { email: info.email };
          }
        } else {
          seen.set(key, acc);
        }
      }
      if (drop.length) {
        const dropIds = new Set(drop.map((x) => x.id));
        const a = readAuth();
        const nextAccounts = (a.accounts || []).filter((x) => !dropIds.has(x.id));
        const ams = Object.fromEntries(Object.entries(a.ams || {}).filter(([, x]) => !dropIds.has(x)));
        try {
          writeAuth({ accounts: nextAccounts, account: a.account && dropIds.has(a.account) ? undefined : a.account, ams });
        } catch (e) {
          logErr('auth.dedup', e);
        }
        await Promise.all(drop.map(async (acc) => {
          delete accounts[acc.id];
          forgetLimits(acc.id);
          await ccRun(file, ['auth', 'logout'], { ...envFor({ method: null, cfg: {} }), ...accountEnv(acc) }).catch(() => {});
          if (acc.dir) fs.rmSync(path.join(acc.dir, '.credentials.json'), { force: true });
        }));
      }
    }
    claudeCode = { path: file, signedIn: !!accounts[accountNow().id]?.signedIn, accounts, at: Date.now() };
    ccReading = null;
  })());
}
async function claudeCodeNow(force = false) {
  const p = readClaudeCode(force);
  if (force || !claudeCode.signedIn) await p;
}
async function claudeRead() {
  if (!claudeCode.at) await readClaudeCode();
}
async function claudeFor(id: string | null | undefined, am: number) {
  await claudeRead();
  let how = auth(am), acc = how.cfg.account!;
  if (id != null && id !== acc) {
    if (!claudeCode.path || !claudeCode.accounts[id]?.signedIn) return null;
    how = { method: 'claude', cfg: { ...how.cfg, account: id } };
    acc = id;
  }
  if (how.method !== 'claude' || !claudeCode.path) return null;
  const h = how;
  return { acc, file: claudeCode.path, env: () => envFor(h) };
}

function auth(am = 1) {
  const a = readAuth(), acc = accountNow(a, am).id;
  let method = a.method || (a.anthropicApiKey ? 'key' : null);
  if (!method && process.env.ANTHROPIC_API_KEY) method = 'env';
  if (!method && !a.off) method = 'claude';
  if (method === 'claude' && !claudeCode.accounts[acc]?.signedIn) method = null;
  return { method, cfg: { ...a, account: acc } };
}
function authInfo(am = 1) {
  const { method, cfg } = auth(am);
  const b = cfg.bedrock || {}, w = cfg.aws || {}, v = cfg.vertex || {}, f = cfg.foundry || {};
  const who: { plan?: string; email?: string } = claudeCode.accounts[accountNow(cfg).id] || {};
  const line = ({
    claude: `your Claude Code sign-in${who.plan || who.email ? ` (${[who.plan && who.plan[0].toUpperCase() + who.plan.slice(1), who.email].filter(Boolean).join(', ')})` : ''}`,
    console: 'your Anthropic Console account',
    key: `API key ${tail(cfg.anthropicApiKey)}`,
    env: `API key ${tail(process.env.ANTHROPIC_API_KEY)} (from the environment)`,
    bedrock: `Amazon Bedrock, ${b.region || 'your AWS region'}${b.apiKey ? ', key ' + tail(b.apiKey) : b.profile ? ', profile ' + b.profile : ''}`,
    aws: `Claude Platform on AWS, ${w.workspaceId || ''}`,
    vertex: `Google Cloud, ${v.project || ''}, ${v.region || 'global'}`,
    foundry: `Microsoft Foundry, ${f.resource || ''}${f.apiKey ? ', key ' + tail(f.apiKey) : ''}`,
  } as Record<string, string>)[method as string];
  const accounts = accountsOf(cfg).map((x) => ({ id: x.id, signedIn: false, email: '', plan: '', ...claudeCode.accounts[x.id], dir: tilde(x.dir || configDir()), share: accts.shareOf(x), running: runsOn(x.id), repair: repairs.get(x.id) || null }));
  return { method, line: line || null, methods: Object.keys(METHODS), claudeCode: { installed: !!claudeCode.path, signedIn: !!claudeCode.accounts[cfg.account]?.signedIn }, accounts, account: cfg.account };
}

const ROUTING = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_MANTLE', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'CLAUDE_CODE_USE_ANTHROPIC_AWS', 'AWS_BEARER_TOKEN_BEDROCK', 'ANTHROPIC_AWS_API_KEY', 'ANTHROPIC_AWS_WORKSPACE_ID', 'ANTHROPIC_FOUNDRY_API_KEY', 'ANTHROPIC_FOUNDRY_AUTH_TOKEN', 'ANTHROPIC_FOUNDRY_RESOURCE', 'ANTHROPIC_VERTEX_PROJECT_ID'];
function envFor({ method, cfg }: How) {
  const env = { ...process.env };
  for (const k of ROUTING) if (!(method === 'env' && k === 'ANTHROPIC_API_KEY')) delete env[k];
  const set = (k: string, v: unknown) => v && (env[k] = String(v));
  if (method === 'key') set('ANTHROPIC_API_KEY', cfg.anthropicApiKey);
  if (method === 'claude') {
    set('CLAUDE_CODE_EXECUTABLE', claudeCode.path);
    const acc = accountNow(cfg);
    tidy(acc);
    Object.assign(env, accountEnv(acc));
  }
  if (method === 'bedrock') {
    const b = cfg.bedrock || {};
    env.CLAUDE_CODE_USE_BEDROCK = '1';
    set('AWS_REGION', b.region);
    set('AWS_PROFILE', b.profile);
    set('AWS_BEARER_TOKEN_BEDROCK', b.apiKey);
  }
  if (method === 'aws') {
    const w = cfg.aws || {};
    env.CLAUDE_CODE_USE_ANTHROPIC_AWS = '1';
    set('ANTHROPIC_AWS_WORKSPACE_ID', w.workspaceId);
    set('AWS_REGION', w.region);
    set('AWS_PROFILE', w.profile);
    set('ANTHROPIC_AWS_API_KEY', w.apiKey);
  }
  if (method === 'vertex') {
    const v = cfg.vertex || {};
    env.CLAUDE_CODE_USE_VERTEX = '1';
    set('ANTHROPIC_VERTEX_PROJECT_ID', v.project);
    env.CLOUD_ML_REGION = v.region || 'global';
  }
  if (method === 'foundry') {
    const f = cfg.foundry || {};
    env.CLAUDE_CODE_USE_FOUNDRY = '1';
    set('ANTHROPIC_FOUNDRY_RESOURCE', f.resource);
    set('ANTHROPIC_FOUNDRY_API_KEY', f.apiKey);
  }
  return env;
}

const REGION = /^[a-z]{2}(-gov)?-[a-z]+-\d$/;
function settingsFor(method: string, body: any): AuthCfg {
  if (method === 'key') return { anthropicApiKey: need(text(body.apiKey, KEY, 'API key (they start with sk-ant-)'), 'API key') };
  if (method === 'bedrock') return { bedrock: { region: text(body.region, REGION, 'AWS region'), profile: text(body.profile, /^[\w.@-]{1,64}$/, 'AWS profile'), apiKey: text(body.apiKey, /^\S{20,4000}$/, 'Bedrock API key') } };
  if (method === 'aws') return { aws: { workspaceId: need(text(body.workspaceId, /^wrkspc_\w{6,}$/, 'workspace ID'), 'workspace ID'), region: text(body.region, REGION, 'AWS region'), profile: text(body.profile, /^[\w.@-]{1,64}$/, 'AWS profile'), apiKey: text(body.apiKey, KEY, 'workspace API key') } };
  if (method === 'vertex') return { vertex: { project: need(text(body.project, /^[a-z][a-z0-9-]{4,61}[a-z0-9]$/, 'project ID'), 'project ID'), region: text(body.region, /^[a-z0-9-]{2,30}$/, 'region') } };
  if (method === 'foundry') return { foundry: { resource: need(text(body.resource, /^[A-Za-z0-9-]{2,64}$/, 'resource name (the name alone, not a URL)'), 'resource name'), apiKey: text(body.apiKey, /^\S{16,4000}$/, 'Foundry API key') } };
  return {};
}

function openWindow(title: string, cmd: string, env: Record<string, string | undefined> = {}) {
  if (hasFakeAgent()) return { cmd, opened: false };
  const line = Object.entries(env).map(([k, v]) => `${k}='${v}' `).join('') + cmd;
  try {
    if (WIN) spawn('cmd.exe', ['/c', `start "${title}" cmd /k ${cmd}`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true, env: { ...process.env, ...env } }).unref();
    else if (process.platform === 'darwin') spawn('osascript', ['-e', `tell application "Terminal" to do script "${line}"`], { detached: true, stdio: 'ignore' }).unref();
    else spawn('x-terminal-emulator', ['-e', cmd], { detached: true, stdio: 'ignore', env: { ...process.env, ...env } }).unref();
    return { cmd, opened: true };
  } catch {
    return { cmd, opened: false };
  }
}

const signedCache = new Map<string, { at: number; ok: boolean; p: Promise<boolean> }>();
function signIn(key: string, check: () => Promise<boolean>) {
  const hit = signedCache.get(key), age = hit ? Date.now() - hit.at : Infinity;
  if (hit && age < (hit.ok ? 60e3 : 5e3)) return hit.p;
  const p = check().catch(() => false);
  const e = { at: Date.now(), ok: false, p };
  signedCache.set(key, e);
  p.then((v) => (e.ok = v));
  return p;
}
let ccVer: { at: number; p: Promise<string | null> } | null = null;
async function claudeCliPath() {
  return claudeCode.path || (await ccLocate());
}
function claudeCliVersion(force = false) {
  if (force) ccVer = null;
  if (ccVer && Date.now() - ccVer.at < 60e3) return ccVer.p;
  const p = (async () => {
    const file = await claudeCliPath();
    if (!file) return null;
    const r = await ccExec(file, ['--version'], envFor({ method: null, cfg: {} }));
    const line = String(r.out || '').trim().split(/\r?\n/)[0] || '';
    return r.err && !line ? null : line || null;
  })();
  ccVer = { at: Date.now(), p };
  return p;
}
const forgetSignIn = (key?: string) => {
  if (key == null) {
    signedCache.clear();
    ccVer = null;
  } else signedCache.delete(key);
};

const awake = (c: Chat) => c.agent === 'claude' && !c.quiet && c.kept && !c.asleep && !c.ended;
const answering = (c: Chat) => awake(c) && (atWork(c) || (c.queue.length && !c.held));
function switched(am = 1) {
  if (am === 1) {
    spares.clearSpares();
    spares.fill();
  }
  if (auth(am).method !== 'claude') return 0;
  let busy = 0;
  for (const c of k.chats()) if (amOf(c) === am) busy += moveOver(c);
  return busy;
}
function moveOver(c: Chat) {
  if (!awake(c)) return 0;
  if (answering(c)) return (c.napAfter = true), 1;
  if (c.inited && c.sessionId && !c.rousing) {
    c.hydrated = true;
    k.nap(c);
  }
  return 0;
}
function setShare(id: string, share: string | null, am: number) {
  const a = readAuth(), acc = (a.accounts || []).find((x) => x.id === id);
  if (!acc) throw new HttpError(id === 'default' ? 400 : 404, id === 'default' ? 'The main account is the main setup; pick an added account.' : 'no such account');
  if (share != null && share !== 'all' && share !== 'own') throw new HttpError(400, 'share: all or own');
  let busy = 0;
  const done: accts.Ready = { fixed: [], kept: [], waits: [] };
  const next = { ...acc, ...(share ? { share: share as Share } : {}) };
  if (share && accts.shareOf(acc) !== share) {
    writeAuth({ accounts: (a.accounts || []).map((x) => (x.id === id ? next : x)) });
    if (share === 'own') accts.memoryOut(next);
    else accts.memoryBack(next, done);
    for (const c of k.chats()) if (c.acct === id) busy += moveOver(c);
  }
  const r = tidy(next);
  if (r) for (const k of ['fixed', 'kept', 'waits'] as const) done[k].push(...r[k]);
  if (done.waits.length) tidyLater(id);
  return { ...authInfo(am), busy, terms: claudeTermsOn(id), done, setup: accountSetup(next) };
}
function giveTo(c: Chat, am = 1) {
  const was = accountNow(readAuth(), amOf(c)).id;
  live.set(c.id, { am });
  c.saved();
  if (c.agent === 'claude' && accountNow(readAuth(), am).id !== was) moveOver(c);
}

function wakeClaude(how: How) {
  return new Promise<string | null>((resolve) => {
    const file = claudeCode.path!, script = FAKE_CC || /\.js$/i.test(file);
    const args = ['-p', 'hi', '--model', 'haiku', '--no-session-persistence', '--output-format', 'json'];
    const p = execFile(script ? process.execPath : file, script ? [file, ...args] : args, { cwd: os.tmpdir(), env: envFor(how), timeout: 60e3, windowsHide: true }, (err, out) => {
      let r: any = null;
      try {
        r = JSON.parse(String(out || '').trim().split('\n').pop()!);
      } catch {}
      resolve(r && !r.is_error ? null : r?.result || (err?.killed ? 'Claude Code took too long.' : 'Claude Code did not answer.'));
    });
    p.stdin?.end();
  });
}
const wakes = new Map<string, Promise<{ limits: Limit[] | null; late?: boolean }>>();
const WAKE_WAIT = Number(process.env.MIND_WAKE_WAIT) || 30e3;
const windowRuns = (list: Limit[] | null) => !!list?.some((l) => l.mins === 300 && l.resets * 1000 > Date.now());
async function wakeAccount(id: string, am: number) {
  await claudeRead();
  const base = auth(am);
  if (!accountsOf(readAuth()).some((x) => x.id === id)) throw new HttpError(404, 'no such account');
  if (base.method !== 'claude' || !claudeCode.path) throw new HttpError(400, 'Only a Claude subscription sign-in has a 5-hour window.');
  if (!claudeCode.accounts[id]?.signedIn) throw new HttpError(409, 'That account is not signed in yet.');
  if (!wakes.has(id)) {
    const run = (async () => {
      const now = await limitsOf(id, 0, am);
      if (windowRuns(now)) throw new HttpError(409, "This account's 5-hour window is already running.");
      const full = now?.find((l) => l.pct >= 100 && l.resets * 1000 > Date.now());
      if (full) throw new HttpError(429, `This account's ${full.label ? full.label + ' ' : ''}${full.mins === 300 ? '5-hour' : 'weekly'} limit is full until ${new Date(full.resets * 1000).toLocaleString()}, so a hi can't start the window.`);
      const why = await wakeClaude({ method: 'claude', cfg: { ...base.cfg, account: id } });
      if (why) throw new HttpError(/limit/i.test(why) ? 429 : 502, /limit/i.test(why) ? `Claude says the limit is reached: ${why}` : why);
      const until = Date.now() + WAKE_WAIT;
      for (;;) {
        forgetLimits(id);
        const limits = await limitsOf(id, 0, am);
        if (windowRuns(limits)) return { limits };
        if (Date.now() >= until) return { limits, late: true };
        await sleep(2e3);
      }
    })();
    wakes.set(id, run);
    run.finally(() => wakes.delete(id)).catch(() => {});
  }
  return wakes.get(id);
}

export { wire, init, METHODS, FAKE_CC, claudeCode, claudeCliPath, claudeCliVersion, readAuth, saveAuth, writeAuth, onSaveAuth, accountsOf, accountNow, pinAm, amOf, accountDirs, accountEnv, tidy, tidyLater, claudeAccount, accountSetup, ccRun, readClaudeCode, claudeCodeNow, claudeRead, claudeFor, takeClaudeDedup, auth, authInfo, envFor, settingsFor, openWindow, signIn, forgetSignIn, answering, switched, setShare, giveTo, wakeAccount, limitsOf, forgetLimits, codexLimitsOf, forgetCodexLimits, termsOff };
