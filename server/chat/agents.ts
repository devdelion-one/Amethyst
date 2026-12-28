import { spawn, exec } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import * as chatlog from './chatlog.ts';
import * as live from '../base/live.ts';
import { quoteCommand } from '../base/proc.ts';
import * as points from './checkpoints.ts';
import * as tails from './tails.ts';
import * as submodel from './submodel.ts';
import * as subend from './subend.ts';
import * as agysubs from './agysubs.ts';
import * as agysteps from './agysteps.ts';
import * as workflows from './workflows.ts';
import * as auth from './auth.ts';
import * as spares from './spares.ts';
import * as holds from './holds.ts';
import * as behind from './behind.ts';
import * as quota from './quota.ts';
import * as images from './images.ts';
import { imageFile } from './images.ts';
import * as shrink from './shrink.ts';
import * as context from './context.ts';
import * as worktree from './worktree.ts';
import * as reports from './report.ts';
import { delegatedText } from './mentions.ts';
import { claudeAgent, claudeFix } from './claude.ts';
import { codexAgent, CLIENT, elicitReply } from './codex.ts';
import { heldText } from './statusline.ts';
import './cachewarn.ts';
import { alias, shellFor } from './shell.ts';
import * as accts from '../base/accounts.ts';
import type { AgentUpdate, ChatConfig } from '../../public/base/types.ts';
import { appVersion, firstLine, logErr, readJson, TAIL } from '../base/util.ts';
import { applyFakeAgents } from './host.ts';
import { caseKey, WIN } from '../base/paths.ts';
import { HttpError } from '../base/http.ts';
import { dataDir } from '../base/datadir.ts';
import { killTree } from '../base/proc.ts';
import { cursorAgent, FORCE } from './cursor.ts';
import { copilotAgent } from './copilot.ts';
import { grokAgent, GROK_MODES } from './grok.ts';
import { antigravityAgent, SANDBOX, SKIP } from './agy.ts';
import { cancelNano, handleNanoOption, NANO_ASPECT, NANO_MODEL, runNanoTurn, withNanoOptions } from './nanobanana.ts';
import type { AgentDef, Chat, Core, Ctx, Ev, How, Now, Queued, RpcMsg } from './chat.ts';

const PROTOCOL = 1;
const kit: Core = {
  auth: () => auth.readAuth(),
  saveAuth: (a) => auth.saveAuth(a),
  dropSpares: (agent) => spares.dropSpares(agent),
  signIn: (key, check) => auth.signIn(key, check),
  forgetSignIn: (key) => auth.forgetSignIn(key),
  rpc: (c, method, params) => rpc(c, method, params),
  send: (c, msg) => send(c, msg),
  emit: (c, ev, o) => emit(c, ev, o),
  setNow: (c) => setNow(c),
  mcpFor: (c) => mcpFor(c),
  toolOf: (c, id) => reports.toolOf(c, id),
  home: (c) => home(c),
  nap: (c) => nap(c),
  wake: (c) => wake(c),
  chats: () => chats.values(),
  agentOf: (id) => AGENTS[id],
  names: () => NAMES,
  stop: (c, why) => stop(c, why),
  newChat: (more) => newChat(more),
  boot: (c, a, how) => boot(c, a, how),
  installed: (a) => installed(a),
  updateOut: (c, u) => updateOut(c, u),
  setOption: (c, config) => setOption(c, config),
  prompt: (c, msg) => prompt(c, msg),
  whyOf: (e) => whyOf(e),
  sessionMeta: (c) => sessionMeta(c),
  setAsBefore: (c, s, was) => setAsBefore(c, s, was),
  optionsOf: (c, list) => optionsOf(c, list),
  compactCodex: (c) => codex.compact(c),
};
for (const m of [auth, spares, holds, quota, images, shrink, context, worktree, reports]) m.wire(kit);
const agyAuth = antigravityAgent(kit);
const codex = codexAgent(kit);
const AGENTS: Record<string, AgentDef> = {
  claude: claudeAgent(kit),
  codex: codex.def,
  antigravity: { ...agyAuth.def, meta: (c) => agyMeta(c), see: (c, raw, put) => agySee(c, raw, put), own: (c, u) => !!holds.agyOwn(c, u), mcp: (c) => agyMcp(c) },
  cursor: cursorAgent(kit),
  copilot: copilotAgent(kit),
  grok: grokAgent(kit),
};
const AGENT_IDS = Object.keys(AGENTS);
const agentOf = (id: string): AgentDef | undefined => AGENTS[id];
const sessionMeta = (c: Chat) => AGENTS[c.agent].meta?.(c);
const agyMeta = (c: Chat) => ({ ...c.meta, antigravity: { systemPrompt: { append: agysteps.agySystemAppend(c, shellFor(c)) } } });
const home = (c: Chat) => c.wt?.root || c.cwd;
applyFakeAgents(AGENTS);

const chats = new Map<string, Chat>();
const KEEP = 2 * 60e3;
type SeenEv = Ev | { type: 'cancel' };
type Seen = (c: Chat, ev: SeenEv) => void;
type Mark = (c: Chat, u: AgentUpdate) => AgentUpdate;
const seen: Seen[] = [];
const marks: Mark[] = [];
const onEvent = (fn: Seen) => void seen.push(fn);
const onUpdate = (fn: Mark) => void marks.push(fn);
const tellSeen = (c: Chat, ev: SeenEv) => seen.forEach((fn) => fn(c, ev));
function withShell(c: Chat, env: NodeJS.ProcessEnv) {
  const s = c.quiet && !spares.isSpare(c) ? null : shellFor(c);
  if (!s) return env;
  const out = { ...env, ...s.env };
  if (s.bin) {
    const key = Object.keys(out).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
    out[key] = s.bin + path.delimiter + (out[key] || '');
  }
  return out;
}
async function mcpFor(c: Chat) {
  const a = AGENTS[c.agent];
  return c.helper || !a.mcp ? [] : a.mcp(c);
}
async function agyMcp(c: Chat) {
  try {
    return agysteps.mcpServers(shellFor(c), await c.init);
  } catch {
    return [];
  }
}
const HISTORY = 10000;

const tooOld = (e: any) => /unknown option/i.test(e.data?.details || '');
const whyOf = (e: any) => (tooOld(e) ? 'Claude Code needs an update: run "claude update" in a terminal, then start a new chat.' : (e.code === -32603 && e.data?.details) || e.message);

type Init = Parameters<typeof auth.init>[0] & { checkpoints?: string };
function init({ checkpoints, ...rest }: Init) {
  auth.init(rest);
  for (const e of chatlog.init(rest.dataDir)) sleeper(e);
  points.init({ ...(checkpoints ? { home: () => checkpoints } : {}), agentOf: (id) => ({ rewind: AGENTS[id]?.rewind || 'cut', word: AGENTS[id]?.word || 'Claude' }) });
  setTimeout(() => points.tidy(new Set(chats.keys())), 5000).unref?.();
  live.setSeen((id?: string) => {
    const c = chats.get(id!);
    if (c?.kept) chatlog.add(id!, null, () => entryNow(c));
  });
}

const probes = new Map<string, { at: number; p: Promise<string | null>; ok: boolean }>();
function installed(a: AgentDef) {
  const hit = probes.get(a.probe);
  if (hit && (hit.ok || Date.now() - hit.at < 60e3)) return hit.p;
  const p = new Promise<string | null>((res) => exec(a.probe, { timeout: 15e3, windowsHide: true }, (err, out) => res(err ? null : String(out).trim().split('\n')[0])));
  const e = { at: Date.now(), p, ok: false };
  probes.set(a.probe, e);
  p.then((v) => (e.ok = !!v));
  return p;
}

let npmCache: Promise<string | null> | null = null, entryBad = false;
const cacheDir = () =>
  (npmCache ||= new Promise<string | null>((res) =>
    exec('npm config get cache', { timeout: 15e3, windowsHide: true }, (err, out) => {
      const dir = err ? '' : String(out).trim();
      if (!dir) npmCache = null;
      res(dir || null);
    }),
  ));
async function entryOf(a: AgentDef) {
  if (!a.adapter || entryBad) return null;
  const dir = await cacheDir();
  if (!dir) return null;
  const at = a.adapter.lastIndexOf('@'), name = a.adapter.slice(0, at);
  const pkg = path.join(dir, '_npx', crypto.createHash('sha512').update(a.adapter).digest('hex').slice(0, 16), 'node_modules', ...name.split('/'));
  try {
    const p = readJson(path.join(pkg, 'package.json'), null);
    const bin = typeof p.bin === 'string' ? p.bin : Object.values(p.bin || {})[0];
    const entry = bin && path.join(pkg, bin);
    return p.version === a.adapter.slice(at + 1) && fs.existsSync(entry) ? entry : null;
  } catch {
    return null;
  }
}
function warmUp() {
  for (const a of Object.values(AGENTS)) installed(a);
  auth.readClaudeCode();
  if (AGENTS.claude.adapter) cacheDir();
}
const NPM_PKG: Record<string, string> = {
  claude: '@anthropic-ai/claude-code',
  codex: '@openai/codex',
  copilot: '@github/copilot',
  grok: '@xai-official/grok',
};
function parseCliVersion(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const line = String(raw).trim().split(/\r?\n/)[0]?.trim() || '';
  if (!line) return null;
  const dateBuild = /\b(\d{4}\.\d{2}\.\d{2}(?:-[0-9a-f]+)?)\b/i.exec(line);
  if (dateBuild) return dateBuild[1];
  const semver = /\bv?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/.exec(line);
  if (semver) return semver[1];
  return line;
}
function newerVersion(cur: string | null | undefined, latest: string | null | undefined): boolean {
  if (!cur || !latest) return false;
  const a = cur.split('-')[0].split('.').map(Number);
  const b = latest.split('-')[0].split('.').map(Number);
  if (a.length < 2 || b.length < 2 || a.some(Number.isNaN) || b.some(Number.isNaN)) return false;
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const x = a[i] || 0, y = b[i] || 0;
    if (y > x) return true;
    if (y < x) return false;
  }
  return false;
}
async function cliVersionOf(id: string, a: AgentDef, force = false): Promise<string | null> {
  if (id === 'claude') return parseCliVersion(await auth.claudeCliVersion(force));
  return parseCliVersion(await installed(a));
}
const latestCache = new Map<string, { at: number; p: Promise<string | null> }>();
function latestCliVersion(id: string, force = false): Promise<string | null> {
  const pkg = NPM_PKG[id];
  if (!pkg) return Promise.resolve(null);
  const hit = latestCache.get(id);
  if (!force && hit && Date.now() - hit.at < 600e3) return hit.p;
  const p = (async () => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5e3);
    try {
      const r = await fetch(`https://registry.npmjs.org/${pkg}/latest`, { signal: ctrl.signal });
      if (!r.ok) return null;
      const d = (await r.json()) as { version?: string };
      return parseCliVersion(d?.version);
    } catch {
      return null;
    } finally {
      clearTimeout(t);
    }
  })();
  latestCache.set(id, { at: Date.now(), p });
  return p;
}
async function updateAgentCli(id: string): Promise<{ ok: boolean; version: string | null; latest: string | null; updateAvailable: boolean; output: string; error?: string }> {
  const a = AGENTS[id];
  if (!a) throw new HttpError(404, 'unknown agent');
  let cmd = '';
  if (id === 'claude') {
    const bin = await auth.claudeCliPath();
    if (!bin) return { ok: false, version: null, latest: await latestCliVersion(id), updateAvailable: false, output: '', error: 'Claude CLI is not installed.' };
    cmd = `${quoteCommand(bin)} update`;
  } else if (id === 'copilot' || id === 'cursor' || id === 'antigravity') {
    cmd = `${quoteCommand(a.cmd)} update`;
  } else if (id === 'codex') {
    cmd = 'npm install -g @openai/codex@latest';
  } else if (id === 'grok') {
    cmd = 'npm install -g @xai-official/grok@latest';
  } else {
    return { ok: false, version: await cliVersionOf(id, a), latest: null, updateAvailable: false, output: '', error: 'No automatic update command for this agent.' };
  }
  const run = await new Promise<{ ok: boolean; out: string; err: string }>((res) =>
    exec(cmd, { timeout: 120e3, windowsHide: true }, (err, stdout, stderr) => res({ ok: !err, out: String(stdout || '').trim(), err: String(stderr || err?.message || '').trim() })),
  );
  recheck();
  auth.forgetSignIn();
  const [version, latest] = await Promise.all([cliVersionOf(id, a, true), latestCliVersion(id, true)]);
  return { ok: run.ok, version, latest, updateAvailable: newerVersion(version, latest), output: run.out || run.err, ...(run.ok ? {} : { error: run.err || 'Update failed.' }) };
}
const AGENT_INSTALL: Record<string, { cmd: string; run: string; guide: string }> = {
  claude: {
    cmd: WIN ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash',
    run: WIN ? 'powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://claude.ai/install.ps1 | iex"' : 'curl -fsSL https://claude.ai/install.sh | bash',
    guide: 'https://docs.anthropic.com/en/docs/claude-code/setup',
  },
  codex: {
    cmd: 'npm install -g @openai/codex',
    run: 'npm install -g @openai/codex',
    guide: 'https://developers.openai.com/codex/cli',
  },
  antigravity: {
    cmd: '',
    run: '',
    guide: 'https://antigravity.google/docs/cli',
  },
  cursor: {
    cmd: WIN ? "irm 'https://cursor.com/install?win32=true' | iex" : 'curl https://cursor.com/install -fsS | bash',
    run: WIN ? `powershell -NoProfile -ExecutionPolicy Bypass -Command "irm 'https://cursor.com/install?win32=true' | iex"` : 'curl https://cursor.com/install -fsS | bash',
    guide: 'https://cursor.com/docs/cli/installation',
  },
  copilot: {
    cmd: WIN ? 'winget install GitHub.Copilot' : 'brew install copilot-cli',
    run: WIN ? 'winget install --id GitHub.Copilot --accept-source-agreements --accept-package-agreements' : 'brew install copilot-cli',
    guide: 'https://docs.github.com/copilot/how-tos/copilot-cli',
  },
  grok: {
    cmd: WIN ? 'irm https://x.ai/cli/install.ps1 | iex' : 'curl -fsSL https://x.ai/cli/install.sh | bash',
    run: WIN ? 'powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://x.ai/cli/install.ps1 | iex"' : 'curl -fsSL https://x.ai/cli/install.sh | bash',
    guide: 'https://docs.x.ai/build/overview',
  },
};
function agentInstallInfo(id: string): { installCmd: string | null; installGuide: string } {
  const info = AGENT_INSTALL[id];
  return { installCmd: info?.cmd || null, installGuide: info?.guide || '' };
}
async function refreshWinPath() {
  if (!WIN) return;
  const readKey = (k: string) =>
    new Promise<string>((res) =>
      exec(`reg query "${k}" /v Path`, { timeout: 5e3, windowsHide: true }, (err, out) => {
        if (err) return res('');
        const m = /Path\s+REG_(?:EXPAND_)?SZ\s+(.+)/i.exec(String(out));
        res(m ? m[1].trim() : '');
      }),
    );
  const [sys, usr] = await Promise.all([readKey('HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment'), readKey('HKCU\\Environment')]);
  const key = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  const cur = (process.env[key] || '').split(path.delimiter).filter(Boolean);
  const seen = new Set(cur.map((p) => p.toLowerCase()));
  for (const part of `${usr}${path.delimiter}${sys}`.split(path.delimiter).map((s) => s.trim()).filter(Boolean)) {
    const exp = part.replace(/%([^%]+)%/g, (_, v) => process.env[v] || `%${v}%`);
    if (!seen.has(exp.toLowerCase())) {
      cur.push(exp);
      seen.add(exp.toLowerCase());
    }
  }
  process.env[key] = cur.join(path.delimiter);
}
async function installAgentCli(id: string): Promise<{ ok: boolean; version: string | null; cliVersion: string | null; output: string; error?: string; guide: string }> {
  const a = AGENTS[id];
  if (!a) throw new HttpError(404, 'unknown agent');
  const info = AGENT_INSTALL[id];
  if (!info?.run) {
    return { ok: false, version: await installed(a), cliVersion: await cliVersionOf(id, a), output: '', error: 'Use the official install guide for this agent.', guide: info?.guide || '' };
  }
  const run = await new Promise<{ ok: boolean; out: string; err: string }>((res) =>
    exec(info.run, { timeout: 180e3, windowsHide: true }, (err, stdout, stderr) => res({ ok: !err, out: String(stdout || '').trim(), err: String(stderr || err?.message || '').trim() })),
  );
  await refreshWinPath();
  recheck();
  auth.forgetSignIn();
  const [version, cliVersion] = await Promise.all([installed(a), cliVersionOf(id, a, true)]);
  const ok = run.ok && !!(version || cliVersion);
  return {
    ok,
    version,
    cliVersion,
    output: run.out || run.err,
    guide: info.guide,
    ...(ok ? {} : { error: run.err || (run.ok ? 'Installed, but CLI was not found on PATH yet. Try Look Again or restart Amethyst.' : 'Install failed.') }),
  };
}
const recheck = () => {
  Object.values(AGENTS).forEach((a) => probes.delete(a.probe));
  latestCache.clear();
};


const stateOf = (ev: Ev) => (ev.type === 'status' ? (ev.state === 'ready' ? 'ready' : null) : ev.type === 'worktree' ? 'worktree' : ev.type === 'shrinkMode' ? 'shrinkMode' : ev.type === 'update' && /^(available_commands|current_mode|config_option)_update$|^artifacts$/.test(ev.update?.sessionUpdate) ? ev.update.sessionUpdate : null);
function fanOut(c: Chat, ev: Ev) {
  for (const out of [...c.clients]) {
    try {
      out(ev);
    } catch (e) {
      logErr(`agents.emit(${c.agent}:${c.id})`, e);
    }
  }
}
function emit(c: Chat, ev: Ev, { pass = false } = {}) {
  if (ev.type === 'update' && ev.update?.sessionUpdate === 'agent_message_chunk' && !ev.update.messageId) {
    const prev = c.events.at(-1);
    const id = prev?.type === 'update' && prev.update?.sessionUpdate === 'agent_message_chunk' && prev.update.messageId ? prev.update.messageId : `m-${++c.nextId}`;
    ev.update = { ...ev.update, messageId: id };
  }
  if (ev.type === 'update' && marks.length) ev.update = marks.reduce((u, fn) => fn(c, u), ev.update);
  if (pass) {
    ev.at = Date.now();
    fanOut(c, ev);
    return;
  }
  if (!c.quiet) reports.report(c, ev);
  points.see(c, ev);
  ev.at = Date.now();
  if (c.kept) chatlog.add(c.id, ev, ev.type === 'update' && /_chunk$/.test(ev.update?.sessionUpdate) ? null : () => entryNow(c));
  const last = c.events.at(-1);
  if (chatlog.isText(ev) && chatlog.joins(last, ev)) c.events[c.events.length - 1] = { ...last, update: { ...last.update, content: { ...last.update.content, text: last.update.content.text + ev.update.content.text } } };
  else c.events.push(ev);
  const kind = stateOf(ev);
  if (kind) {
    c.state.delete(kind);
    c.state.set(kind, ev);
  }
  if (c.events.length > HISTORY) c.events.splice(0, c.events.length - HISTORY);
  fanOut(c, ev);
  if (ev.type === 'you' && c.agent === 'antigravity') agysteps.clearFeedback(c, (update) => !c.ended && emit(c, { type: 'update', update }));
  if (!c.quiet) tellSeen(c, ev);
}

function send(c: Chat, msg: RpcMsg) {
  if (c.proc?.stdin.writable) c.proc.stdin.write(JSON.stringify(AGENTS[c.agent].protocol === 'codex' ? msg : { jsonrpc: '2.0', ...msg }) + '\n');
}
function rpc(c: Chat, method: string, params: any) {
  const id = ++c.nextId;
  send(c, { id, method, params });
  return new Promise<any>((resolve, reject) => c.waiting.set(id, { resolve, reject, method }));
}

const emitSub = (c: Chat, update: any) => emit(c, { type: 'update', update });
function addAsk(c: Chat, ask: string, ev: any, onAnswer: (optionId: string | null, content?: any) => void) {
  c.asks.set(ask, { ...ev, onAnswer });
  emit(c, { ...ev, type: 'ask', ask });
}
function dropAsk(c: Chat, ask: string) {
  if (!c.asks.delete(ask)) return;
  emit(c, { type: 'answered', ask, optionId: null });
}

function updateOut(c: Chat, u: any) {
  if (c.peek && /^agent_(message|thought)_chunk$/.test(u?.sessionUpdate)) {
    if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') c.peek.said += u.content.text;
    return;
  }
  const k = c.shrinking && u?.sessionUpdate;
  if (k === 'compaction_update') {
    if (u.status === 'failed') c.shrinking!.failed = String(u.error || 'the compaction failed');
  } else if (k === 'usage_update') {
    if (c.shrinking!.after === undefined && typeof u.used === 'number') c.shrinking!.after = u.used;
  } else if (k === 'agent_message_chunk' || k === 'agent_thought_chunk') {
    if (k === 'agent_message_chunk' && u.content?.type === 'text') c.shrinking!.said += u.content.text;
    return;
  }
  const rl = u?.sessionUpdate === 'usage_update' && u._meta?.['_claude/rateLimit'];
  if (rl && c.acct) rl.account = c.acct;
  if (rl?.status === 'rejected' && rl.resetsAt) c.quotaAt = rl.resetsAt < 1e12 ? rl.resetsAt * 1000 : rl.resetsAt;
  const ends = holds.ownSeen(c, u);
  const a = AGENTS[c.agent];
  emit(c, { type: 'update', update: u?.configOptions ? { ...u, configOptions: optionsOf(c, u.configOptions) } : a.modeUpdate && u?.sessionUpdate === 'current_mode_update' ? a.modeUpdate(c, u) : u });
  const out = liveOut(c, u);
  if (ends) holds.ownEnd(c);
  return out;
}

function pickAllowOption(options: unknown) {
  const opts: any[] = Array.isArray(options) ? options : [];
  return (
    opts.find((o) => o?.kind === 'allow_once') ||
    opts.find((o) => o?.kind === 'allow_always') ||
    opts.find((o) => /^(?:allow|yes|accept|approve)\b/i.test(String(o?.name || '').trim())) ||
    opts.find((o) => o?.optionId && !/^reject/i.test(String(o?.kind || '')) && !/^(?:deny|reject|cancel|no)\b/i.test(String(o?.name || '').trim())) ||
    null
  );
}

function bypassOption(c: Chat, a: AgentDef, params: any) {
  if (c.helper || !a.bypass.includes(c.mode() || '')) return null;
  return pickAllowOption(params?.options);
}

function approvePendingAsks(c: Chat) {
  const a = AGENTS[c.agent];
  if (!a || c.helper || !a.bypass.includes(c.mode() || '')) return;
  for (const [askId, req] of [...c.asks.entries()]) {
    if (req?.onAnswer || req?.form || req?.questions || req?.cursor === 'question') continue;
    if (req?.cursor === 'plan') {
      answer(c, askId, 'accepted');
      continue;
    }
    if (req?.codexPermissions) {
      answer(c, askId, 'turn');
      continue;
    }
    if (req?.codex || (req?.codexElicit && req?.toolCall?.kind !== 'fetch')) {
      answer(c, askId, 'accept');
      continue;
    }
    const yes = pickAllowOption(req?.options);
    if (yes) answer(c, askId, yes.optionId);
  }
}

function onMessage(c: Chat, m: RpcMsg) {
  const a = AGENTS[c.agent];
  if (a.protocol === 'codex') return codex.message(c, m);
  if (m.id != null && !m.method) {
    const w = c.waiting.get(m.id);
    if (!w) return;
    c.waiting.delete(m.id);
    return m.error ? w.reject(Object.assign(new Error(m.error.message || 'agent error'), { code: m.error.code, data: m.error.data })) : w.resolve(m.result);
  }
  if (/claude\/sdkMessage$/.test(m.method || '')) {
    const u = m.params?.message?.context_usage;
    if (u && c.peek) c.peek.got = u;
    if (a.raw?.(c, m.params?.message)) rested(c);
    return;
  }
  if (m.method === 'session/update') {
    if (c.replaying && !stateOf({ type: 'update', update: m.params?.update })) return;
    const put = (update: any) => !c.ended && emit(c, { type: 'update', update });
    for (const u of a.see ? a.see(c, m.params?.update, put) : [chatlog.slim(m.params?.update)]) updateOut(c, u);
    return;
  }
  if (a.request?.(c, m)) return;
  if (m.method === 'session/request_permission') {
    const yes = bypassOption(c, a, m.params);
    if (yes) return send(c, { id: m.id, result: { outcome: { outcome: 'selected', optionId: yes.optionId } } });
    c.asks.set(m.id, m.params);
    return emit(c, { type: 'ask', ask: m.id, toolCall: m.params?.toolCall, options: m.params?.options || [] });
  }
  if (m.method === 'elicitation/create' && m.params?.mode === 'form') {
    const { message, requestedSchema: schema, toolCallId } = m.params;
    c.asks.set(m.id, { form: true });
    return emit(c, { type: 'ask', ask: m.id, form: { message, schema }, toolCall: { toolCallId, title: message }, options: [] });
  }
  if (m.id != null) send(c, { id: m.id, error: { code: -32601, message: `${m.method} is not offered by this client` } });
}

function closePoints(c: Chat) {
  if (!c.behind?.open) return;
  c.behind.open = false;
  points.busy(c, false);
  return points.end(c);
}
function rested(c: Chat) {
  if (c.ended || c.own || behind.atWork(c)) return;
  closePoints(c);
  if (c.behind?.resting) {
    c.behind.resting = false;
    emit(c, { type: 'rest' });
  }
  if (!c.queue.length) shrink.napMarked(c, nap);
}

function agySee(c: Chat, raw: any, put: (update: any) => unknown) {
  const u = chatlog.slim(agysteps.fix(raw));
  return holds.agyQuotaHeld(c, u) ? [] : [agysteps.see(c, agysubs.map(c, u, put), put)];
}
function liveOut(c: Chat, u: any) {
  const id = u?.toolCallId, m = u?._meta;
  if (!id || !m || !/^tool_call/.test(u.sessionUpdate)) return;
  const parent = m.sub?.parent || null;
  AGENTS[c.agent].watch?.(c, u, id);
  if (m.terminal_info && !m.terminal_output && !tails.has(c, id)) tails.watch(c, id, (data: string) => emit(c, tails.liveEv(id, parent, { data }), { pass: true }));
  if (m.terminal_output && !tails.named(c, id, m.terminal_output.data)) tails.end(c, id);
  if (m.terminal_exit && tails.isBg(c, id)) setTimeout(() => {
    const r = tails.end(c, id);
    if (r && !c.ended) emit(c, tails.liveEv(id, parent, { data: r.data, exit: r.exit, done: true }));
  }, 800);
  if ((u.status === 'completed' || u.status === 'failed') && !tails.isBg(c, id)) tails.end(c, id);
}

function stopWatchers(c: Chat) {
  tails.stopAll(c);
  submodel.stopAll(c);
  subend.stopAll(c).forEach((update) => emit(c, { type: 'update', update }));
  agysubs.stopAll(c);
  agysteps.stopAll(c);
  holds.ownQuiet(c);
  workflows.stopAll(c).forEach((update) => emit(c, { type: 'update', update }));
}
function stop(c: Chat, why: string) {
  closePoints(c);
  if (c.ended) return;
  c.ended = true;
  stopWatchers(c);
  for (const w of c.waiting.values()) w.reject(new Error('the agent stopped'));
  c.waiting.clear();
  emit(c, { type: 'end', why });
  c.clients.clear();
  killTree(c.proc);
  setTimeout(() => {
    if (chats.get(c.id) === c) chats.delete(c.id);
  }, KEEP).unref?.();
}

async function boot(c: Chat, a: AgentDef, how: How | null) {
  const entry = await entryOf(a);
  const env = withShell(c, a.env ? a.env() : how ? auth.envFor(how) : { ...process.env });
  c.key = a.keyNow?.();
  a.boot?.(c);
  const acc = c.agent === 'claude' && how?.method === 'claude' ? auth.accountNow(how.cfg) : null;
  c.acct = acc?.id || null;
  c.memory = acc ? accts.memorySetting(acc, home(c)) : null;
  try {
    fs.mkdirSync(dataDir(home(c)), { recursive: true });
  } catch (e) {
    logErr(`agents.mkdir(${c.agent}:${c.id})`, e);
  }
  const args = [...a.args, ...(a.flags?.(c) || [])];
  if (c.ended) throw new HttpError(409, 'the agent stopped');
  if (entry) c.proc = spawn(process.versions.electron ? 'node' : process.execPath, [entry], { cwd: home(c), env, windowsHide: true, stdio: 'pipe' });
  else if (WIN && !/\.exe$/i.test(a.cmd)) {
    const line = [a.cmd, ...args].map((s) => (/\s/.test(s) ? `"${s}"` : s)).join(' ');
    c.proc = spawn(line, { cwd: home(c), env, shell: true, windowsHide: true, stdio: 'pipe' });
  } else c.proc = spawn(a.cmd, args, { cwd: home(c), env, windowsHide: true, stdio: 'pipe' });
  const proc = c.proc;
  let buf = '';
  c.proc.stdout.setEncoding('utf8');
  c.proc.stdout.on('data', (d) => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) >= 0; ) {
      const l = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!l) continue;
      let msg: RpcMsg;
      try {
        msg = JSON.parse(l);
      } catch (e) {
        logErr(`agents.parse(${c.agent}:${c.id})`, `${e instanceof Error ? e.message : String(e)} line=${l.slice(0, 200)}`);
        continue;
      }
      try {
        onMessage(c, msg);
      } catch (e) {
        logErr(`agents.onMessage(${c.agent}:${c.id})`, e);
      }
    }
  });
  c.proc.stderr.setEncoding('utf8');
  c.proc.stderr.on('data', (d) => (c.stderr = (c.stderr + d).slice(-TAIL)));
  c.proc.stdin.on('error', () => {});
  const gone = (why: string) => {
    if (c.proc !== proc) return;
    if (entry && !c.inited && !c.ended) entryBad = true;
    if (c.rousing) nap(c);
    else stop(c, why);
  };
  c.proc.on('error', (e) => gone(e.message));
  c.proc.on('exit', () => c.acct && auth.tidyLater(c.acct));
  c.proc.on('exit', (code) => gone(code ? `the agent exited (${code})${c.stderr ? ': ' + c.stderr.trim().split('\n').pop() : ''}` : 'the agent exited'));
  c.init = rpc(
    c,
    'initialize',
    a.protocol === 'codex'
      ? CLIENT
      : { protocolVersion: PROTOCOL, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, elicitation: { form: {} }, session: { compaction: {}, notices: {} }, _meta: { terminal_output: true } }, clientInfo: { name: 'amethyst', title: 'Amethyst', version: appVersion() } },
  );
  c.init.then(() => (c.inited = true), () => {});
}

async function start(c: Chat, a: AgentDef, how: How | null, resume: string | null | undefined) {
  if (!c.rewinding) emit(c, { type: 'status', state: 'starting', text: resume ? 'opening the chat…' : `starting ${a.name}…` });
  try {
    await (c.booting ||= boot(c, a, how));
    const init = await c.init;
    if (a.protocol === 'codex') return await codex.open(c, a, resume);
    await a.authenticate?.(c, init);
    const caps = init?.agentCapabilities || {};
    c.canList = !!caps.sessionCapabilities?.list;
    c.canSteer = a.steer === 'prompt' || !!init?._meta?.steering?.supported;
    const was = c.rousing && setNow(c);
    let s;
    if (resume) {
      c.sessionId = resume;
      c.replaying = !!c.rousing;
      s = await rpc(c, 'session/load', { sessionId: resume, cwd: c.cwd, mcpServers: await mcpFor(c), _meta: sessionMeta(c) }).finally(() => (c.replaying = false));
    } else {
      s = await rpc(c, 'session/new', { cwd: c.cwd, mcpServers: await mcpFor(c), _meta: sessionMeta(c) });
      c.sessionId = s.sessionId;
    }
    a.opened?.(c, s, true);
    const wantMode = !was ? c.wantMode : undefined;
    c.wantMode = undefined;
    if (was) s = await setAsBefore(c, s, was);
    else if (wantMode) s = await applyWantMode(c, a, s, wantMode);
    live.set(c.id, { session: c.sessionId });
    const configOptions = s?.configOptions ? optionsOf(c, s.configOptions) : undefined;
    const can = { list: !!c.canList, load: !!caps.loadSession, steer: !!c.canSteer, fork: a.rewind === 'cut', rewind: a.rewind !== 'none', search: !!a.store };
    emit(c, { type: 'status', state: 'ready', text: 'ready', program: c.agent, agent: init?.agentInfo || null, modes: (a.modes ? a.modes(c, s?.modes) : s?.modes) || null, configOptions, can, auth: await (a.info ? a.info() : auth.authInfo(auth.amOf(c))), ahead: !!c.ahead });
  } catch (e: any) {
    if (c.rousing) throw e;
    const signIn = signedOut(c, e);
    if (signIn) {
      auth.forgetSignIn(c.agent);
      if (c.agent === 'codex') auth.forgetSignIn(`codex:${codex.accountNow().id}`);
    }
    emit(c, { type: 'status', state: 'error', text: signIn ? 'Not signed in yet.' : whyOf(e), signIn, update: tooOld(e) });
    stop(c, 'could not start');
  }
}
const newChat = (more: Partial<Chat>) => ({ id: Math.random().toString(36).slice(2, 12), nextId: 0, waiting: new Map(), asks: new Map(), events: [], state: new Map(), clients: new Set(), stderr: '', busy: false, queue: [], said: '', named: false, images: new Set(), points: [], saved() { if (this.kept) chatlog.add(this.id, null, () => entryNow(this)); }, mode() { return modeNow(this as Chat); }, ...more }) as Chat;
const signedOut = (c: Chat, e: any) => e.code === -32000 || !!AGENTS[c.agent].signInError?.test(e.message);
function modeNow(c: Chat) {
  const own = AGENTS[c.agent].mode?.(c);
  if (own !== undefined) return own;
  const cfg = (list?: ChatConfig[]) => list?.find?.((o) => o.id === 'mode')?.currentValue;
  const set = chatlog.updateOf(c.state.get('current_mode_update')), put = chatlog.updateOf(c.state.get('config_option_update')), ready = chatlog.readyOf(c);
  const m = (set?.sessionUpdate === 'current_mode_update' ? set.currentModeId : null) ?? cfg(put?.sessionUpdate === 'config_option_update' ? put.configOptions : undefined) ?? ready?.modes?.currentModeId ?? cfg(ready?.configOptions);
  return m ? String(m) : null;
}

function entryNow(c: Chat) {
  const a: Partial<live.Live> = live.get(c.id) || {};
  return { id: c.id, session: c.sessionId || null, agent: c.agent, program: a.program, cwd: c.cwd, pid: a.pid, title: a.title, named: c.named, ...(c.mine ? { mine: c.mine } : {}), ...(c.auto ? { auto: c.auto } : {}), model: a.model, line: a.line, status: a.status, at: a.at, started: a.started, am: a.am, spoke: !!c.spoke, images: [...c.images], ...(AGENTS[c.agent]?.protocol === 'codex' ? { codex: { model: c.codexModel, effort: c.codexEffort, mode: c.codexMode, ...(c.codexBase ? { base: c.codexBase } : {}) } } : {}), ...(c.agySkip ? { agySkip: true } : {}), ...(c.agySandbox ? { agySandbox: true } : {}), ...(c.nanoMode ? { nanoMode: true } : {}), ...(c.nanoAspect ? { nanoAspect: c.nanoAspect } : {}), ...(c.cursorForce ? { cursorForce: true } : {}), ...(c.copilotModel || c.copilotEffort ? { copilot: { model: c.copilotModel || '', effort: c.copilotEffort || '' } } : {}), ...(c.grokMode ? { grokMode: c.grokMode } : {}), ...(c.sessions && Object.keys(c.sessions).length ? { sessions: c.sessions } : {}), ...(c.carry ? { carry: c.carry } : {}), ...(c.wt ? { wt: c.wt } : {}), ...(c.points?.length ? { points: c.points, lastAi: c.lastAi || null } : {}), ...(c.review && Object.keys(c.review.files).length ? { review: c.review } : {}), ...(a.report ? { report: true } : {}), ...(a.cacheOff ? { cacheOff: true } : {}), ...(a.note ? { note: a.note } : {}), ...quota.kept(c) };
}
function sleeper(e: any) {
  if (!AGENTS[e.agent]) return;
  const { model, effort, mode, base } = e.codex || {};
  chats.set(e.id, newChat({ id: e.id, agent: e.agent, cwd: e.cwd, sessionId: e.session, named: !!e.named, mine: typeof e.mine === 'string' && e.mine ? e.mine : undefined, auto: typeof e.auto === 'string' ? e.auto : e.mine ? undefined : e.title || undefined, spoke: !!e.spoke, images: new Set(e.images || []), asleep: true, kept: true, codexModel: model, codexEffort: effort, codexMode: mode, codexBase: base && typeof base === 'object' ? base : undefined, agySkip: !!e.agySkip, agySandbox: !!e.agySandbox, nanoMode: !!e.nanoMode, nanoAspect: typeof e.nanoAspect === 'string' ? e.nanoAspect : undefined, cursorForce: !!e.cursorForce, copilotModel: e.copilot?.model || undefined, copilotEffort: e.copilot?.effort || undefined, grokMode: typeof e.grokMode === 'string' && GROK_MODES.has(e.grokMode) ? e.grokMode : undefined, sessions: e.sessions && typeof e.sessions === 'object' ? e.sessions : undefined, carry: e.carry?.from ? e.carry : null, wt: e.wt?.root ? e.wt : null, points: Array.isArray(e.points) ? e.points : [], lastAi: e.lastAi || null, review: e.review?.files ? e.review : null }));
  live.set(e.id, { kind: 'chat', program: e.program, cwd: e.wt?.root || e.cwd, pid: e.pid, ...(e.wt?.path && !e.wt.gone ? { wt: e.wt.path, ...(e.wt.branch ? { wtBranch: e.wt.branch } : {}) } : {}), title: e.title || '', model: e.model || '', line: e.line || '', session: e.session, status: e.status === 'done' ? 'done' : 'idle', started: e.started || e.at, am: e.am, ...(e.report ? { report: true } : {}), ...(e.cacheOff ? { cacheOff: true } : {}), ...(e.note ? { note: String(e.note) } : {}) });
  live.get(e.id)!.at = e.at || Date.now();
  quota.restore(chats.get(e.id)!, e);
}
function hydrate(c: Chat) {
  if (c.hydrated) return;
  c.hydrated = true;
  const { events, changed } = chatlog.tidy(chatlog.read(c.id));
  for (const ev of events) {
    const kind = stateOf(ev);
    if (kind) {
      c.state.delete(kind);
      c.state.set(kind, ev);
    }
  }
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.type === 'update' && ev.update) {
      ev.update = claudeFix(c, ev.update);
      if (ev.update.sessionUpdate === 'agent_message_chunk' && !ev.update.messageId) {
        const prev = chatlog.updateOf(events[i - 1]);
        ev.update = { ...ev.update, messageId: prev?.sessionUpdate === 'agent_message_chunk' && prev.messageId ? prev.messageId : `m-${i}` };
      }
    }
  }
  const left = [...workflows.leftover(events), ...subend.leftover(c, events)];
  left.push(...quota.queuedEvents(c));
  events.push(...left);
  c.events = events.slice(-HISTORY);
  if (changed || left.length || c.events.length < events.length) chatlog.write(c.id, [...[...c.state.values()].filter((ev) => !c.events.includes(ev)), ...c.events]);
}
function setNow(c: Chat): Now {
  const now: Now = {};
  for (const e of c.state.values()) {
    const u = chatlog.updateOf(e);
    if (e.type === 'status') {
      now.configs = e.configOptions || now.configs;
      now.mode = e.modes?.currentModeId || now.mode;
    } else if (u?.sessionUpdate === 'config_option_update') now.configs = u.configOptions || now.configs;
    else if (u?.sessionUpdate === 'current_mode_update') now.mode = u.currentModeId || now.mode;
  }
  return now;
}
async function applyWantMode(c: Chat, a: AgentDef, s: any, wantMode: string) {
  if (a.mode?.(c) === wantMode) return s;
  if (a.asBefore) return a.asBefore(c, s, { configs: [{ id: 'mode', currentValue: wantMode } as any] });
  const cfg = s?.configOptions?.find((x: any) => x.id === 'mode');
  const choices: any[] = (cfg?.options || []).flatMap((x: any) => x?.options || [x]);
  if (cfg && choices.some((x) => (x?.value ?? x?.id) === wantMode)) return setAsBefore(c, s, { configs: [{ id: 'mode', currentValue: wantMode } as any] });
  if (s?.modes?.availableModes?.some((x: any) => x?.id === wantMode)) return setAsBefore(c, s, { mode: wantMode });
  return s;
}
async function setAsBefore(c: Chat, s: any, was: Now) {
  const own = AGENTS[c.agent].asBefore;
  if (own) return own(c, s, was);
  for (const o of was.configs || []) {
    const now = s?.configOptions?.find((x: any) => x.id === o.id);
    if (!now || now.currentValue === o.currentValue || o.currentValue === SKIP || o.currentValue === SANDBOX || o.currentValue === NANO_MODEL || o.id === NANO_ASPECT || ((c.agySkip || c.agySandbox) && o.id === 'mode')) continue;
    if (o.currentValue === FORCE || (c.cursorForce && o.id === 'mode')) continue;
    const r = await rpc(c, 'session/set_config_option', { sessionId: c.sessionId, configId: o.id, value: o.currentValue }).catch(() => null);
    if (r?.configOptions) s = { ...s, configOptions: r.configOptions };
  }
  if (was.mode && was.mode !== FORCE && s?.modes && s.modes.currentModeId !== was.mode) {
    const r = await rpc(c, 'session/set_mode', { sessionId: c.sessionId, modeId: was.mode }).catch(() => null);
    if (r) s = { ...s, modes: { ...s.modes, currentModeId: was.mode } };
  }
  return s;
}
function wake(c: Chat) {
  if (!c.asleep) return c;
  hydrate(c);
  const wakeMode = AGENTS[c.agent].mode?.(c) || '';
  const spare = spares.any() && !(c.agent === 'copilot' && c.copilotEffort) ? spares.take(c.agent, AGENTS[c.agent].how?.(auth.amOf(c)) || null, wakeMode) : null;
  if (spare) {
    const wasId = spare.id;
    const {
      id, cwd, sessionId, events, state, clients, asks, cards, subs, images, named, mine, auto, spoke,
      wt, wantWt, meta, sessions, carry, review, points: marks, plan, lastAi, forked, ctxSeen,
      copilotAll, copilotModel, copilotEffort, grokMode, agySkip, agySandbox, agySteps, agyQuota, said, rewinding,
      pointsOff, cursorForce, claudeBaseCost, codexModel, codexEffort, codexMode, codexBase, codexUse,
      nanoMode, nanoAspect, queue, held, quota: limit, quotaSent, quotaAt, limitHit, napAfter, helper,
    } = c;
    alias(wasId, id);
    Object.assign(spare, {
      id, cwd, sessionId, events, state, clients, asks, cards, subs, images, named, mine, auto, spoke,
      wt, wantWt, meta, sessions, carry, review, points: marks, plan, lastAi, forked, ctxSeen,
      copilotAll, copilotModel, copilotEffort, grokMode, agySkip, agySandbox, agySteps, agyQuota, said, rewinding,
      pointsOff, cursorForce, claudeBaseCost, codexModel, codexEffort, codexMode, codexBase, codexUse,
      nanoMode, nanoAspect, queue, held, quota: limit, quotaSent, quotaAt, limitHit, napAfter, helper, kept: true, hydrated: true,
    });
    chats.set(id, spare);
    c = spare;
  }
  c.asleep = false;
  const chat = c;
  chat.woken = rouse(chat).finally(() => (chat.woken = null));
  chat.woken.catch(() => {});
  return chat;
}
async function canStart(agent: string, am: number) {
  const a = AGENTS[agent];
  if (!a) throw new HttpError(400, 'no such agent');
  if (agent === 'claude' && !auth.claudeCode.at) await auth.readClaudeCode();
  const how = a.how?.(am) || null;
  if (how && !how.method) throw new HttpError(401, 'Choose how to sign in first.');
  if (!(await installed(a))) throw new HttpError(424, a.hint);
  if (a.signedIn && !(await a.signedIn())) throw new HttpError(401, `Sign in to ${a.word} first.`);
  return { a, how };
}
async function rouse(c: Chat) {
  c.rousing = true;
  try {
    const { a, how } = await canStart(c.agent, auth.amOf(c));
    if (c.wt && !c.wt.gone && !fs.existsSync(c.cwd)) {
      c.cwd = c.wt.root;
      c.wt = { ...c.wt, gone: true };
      live.set(c.id, { wt: null, wtBranch: null });
      emit(c, { type: 'worktree', wt: c.wt });
    }
    spares.want(c.agent, AGENTS[c.agent].mode?.(c) || '');
    await start(c, a, how, c.spoke ? c.sessionId : null);
  } catch (e: any) {
    nap(c);
    throw e;
  } finally {
    c.rousing = false;
  }
}
function nap(c: Chat) {
  const p = c.proc;
  closePoints(c);
  c.behind = null;
  Object.assign(c, { proc: null, booting: null, init: null, inited: false, asleep: true });
  for (const w of c.waiting.values()) w.reject(new Error('the agent stopped'));
  c.waiting.clear();
  killTree(p);
  stopWatchers(c);
  live.set(c.id, { status: live.get(c.id)?.status === 'done' ? 'done' : 'idle' });
}

async function openChat({ id, agent, resume, from, under, shrink, mode }: any, root: string, pid: string | undefined, am = 1) {
  if (!root) throw new HttpError(400, 'AI agents work inside a project');
  auth.pinAm(am);
  const { a, how } = await canStart(agent, am);
  const parent = typeof under === 'string' && under ? chats.get(under) : null;
  if (under && !parent) throw new HttpError(404, 'the chat to start it under has ended');
  const wantId = typeof id === 'string' && /^[a-z0-9]{6,24}$/i.test(id) && !chats.has(id) ? id : null;
  const wantMode = typeof mode === 'string' && mode ? mode : '';
  const agySkip = agent === 'antigravity' && wantMode === SKIP, agySandbox = agent === 'antigravity' && wantMode === SANDBOX;
  const c = (parent ? null : spares.take(agent, how, wantMode)) || newChat({ ...(wantId ? { id: wantId } : {}), agent });
  if (agySkip) c.agySkip = true;
  else if (agySandbox) c.agySandbox = true;
  else if (agent === 'cursor' && wantMode === FORCE) c.cursorForce = true;
  else if (agent === 'grok' && wantMode && GROK_MODES.has(wantMode)) c.grokMode = wantMode;
  if (wantMode) c.wantMode = wantMode;
  if (wantId && c.id !== wantId) {
    alias(c.id, wantId);
    c.id = wantId;
  }
  c.cwd = root;
  const named = typeof from === 'string' ? chats.get(from) : null;
  const copy = named?.forked?.copy && !resume && named.agent === agent ? named : null;
  const was = resume || copy ? named : null;
  if (was?.wt && !was.wt.gone && was.wt.root === root && fs.existsSync(was.cwd)) {
    c.wt = was.wt;
    c.cwd = was.cwd;
  }
  if (copy) {
    const key = copy.forked!.key;
    copy.forked = undefined;
    c.events = eventsBefore(copy.events, key);
    if (c.events.some((e) => e.type === 'you')) c.carry = { from: copy.agent, since: 0 };
    chatlog.write(c.id, c.events);
    points.carry(copy, c, key);
  } else if (was && was.forked?.session === resume) points.carry(was, c, was.forked!.key);
  else if (was && was.sessionId === resume) points.carry(was, c);
  c.kept = !parent;
  c.spoke = !!resume;
  if (parent) spares.want();
  else spares.want(agent, wantMode);
  chats.set(c.id, c);
  live.set(c.id, { kind: 'chat', program: a.program, cwd: root, pid, status: 'starting', am, ...(c.wt ? { wt: c.wt.path } : {}), ...(parent ? { under: parent.id } : {}) });
  if (c.wt) emit(c, { type: 'worktree', wt: c.wt });
  if (named?.mine && named !== c) renameChat(c, named.mine);
  if (shrink === true) emit(c, { type: 'shrinkMode', on: true });
  const going = start(c, a, how, typeof resume === 'string' && resume ? resume : null);
  c.woken = going;
  going.finally(() => c.woken === going && (c.woken = null)).catch(() => {});
  return { id: c.id, name: a.name };
}
function closeChat(id: string) {
  const c = chats.get(id);
  if (c) {
    c.kept = false;
    chatlog.forget(c.id);
    stop(c, 'closed');
    images.dropImages(c);
    images.dropHandoffs(c);
  }
  live.drop(id);
}

function contextOf(c: Chat, ctx: any): Ctx | null {
  if (!ctx || typeof ctx.path !== 'string') return null;
  const p = path.resolve(c.cwd, ctx.path);
  if (!caseKey(p).startsWith(caseKey(path.resolve(c.cwd)) + path.sep) || !fs.existsSync(p)) return null;
  const sel = typeof ctx.sel === 'string' && ctx.sel.trim() ? ctx.sel.slice(0, 50000) : '';
  return { path: ctx.path.replace(/\\/g, '/'), abs: p, sel, lines: sel ? sel.split('\n').length : 0 };
}
const NAMES = Object.fromEntries(Object.entries(AGENTS).map(([k, a]) => [k, a.name]));
const codexFork = (c: Chat, key: string | null, move?: boolean) => codex.fork(c, key, move);
function eventsBefore(events: Ev[], key: string | null) {
  if (!key) return [];
  const last = events.findLastIndex((e) => chatlog.updateOf(e)?.messageId === key);
  if (last < 0) return [];
  const next = events.findIndex((e, i) => i > last && e.type === 'you');
  const kept = (e: Ev) => e.type === 'you' || e.type === 'turn' || e.type === 'switch' || (e.type === 'update' && !stateOf(e) && e.update?.sessionUpdate !== 'usage_update');
  return events.slice(0, next < 0 ? events.length : next).filter(kept).map((e) => ({ ...e }));
}
type RewindSnap = { sessionId: string | null | undefined; spoke: boolean; events: Ev[]; points: Chat['points']; lastAi: string | null | undefined; review: Chat['review']; carry: Chat['carry']; said: string };
const chatRewinds = new Map<string, { id: string; state: RewindSnap }>();
const snapChat = (c: Chat): RewindSnap => ({ sessionId: c.sessionId, spoke: !!c.spoke, events: [...c.events], points: [...(c.points || [])], lastAi: c.lastAi || null, review: c.review ? structuredClone(c.review) : null, carry: c.carry ? { ...c.carry } : null, said: c.said });
function saidOf(events: Ev[]) {
  const from = events.findLastIndex((e) => e.type === 'you');
  return events.slice(from + 1).map((e) => (e.type === 'update' && e.update?.sessionUpdate === 'agent_message_chunk' && e.update.content?.type === 'text' ? e.update.content.text : '')).join('').slice(-TAIL);
}
function writeLog(c: Chat) {
  if (!c.kept) return;
  const kept = new Set(c.events);
  chatlog.write(c.id, [...[...c.state.values()].filter((ev) => !kept.has(ev)), ...c.events]);
  c.saved();
}
async function rewindInPlace(c0: Chat, messageId: unknown) {
  behind.mustRest(c0, 'Stop the chat first, then go back.', 'go back');
  let c = wake(c0);
  await c.woken;
  const a = AGENTS[c.agent];
  if (a.rewind === 'none') throw new HttpError(400, `${a.name} cannot rewind a chat here.`);
  const key = typeof messageId === 'string' && messageId ? messageId : null;
  const cut = c.events.findLastIndex((e) => e.type === 'switch');
  if (cut >= 0 && (!key || c.events.findIndex((e) => chatlog.updateOf(e)?.messageId === key) < cut)) throw new HttpError(400, 'This message is from before the chat changed agents: go back only to messages after that.');
  if (!c.sessionId) throw new HttpError(409, 'the agent is not ready yet');
  if (key && !c.events.some((e) => chatlog.updateOf(e)?.messageId === key)) throw new HttpError(404, "That message isn't in this chat's log, so the chat can't go back to it.");
  const before = snapChat(c);
  const events = eventsBefore(c.events, key);
  if (a.rewind === 'cut' && key && a.protocol === 'codex') {
    await codex.fork(c, key);
    c.spoke = true;
  } else if (a.rewind === 'cut' && key) {
    const r = await rpc(c, 'session/fork', { sessionId: c.sessionId, cwd: c.cwd, mcpServers: await mcpFor(c), _meta: { jetbrains: { air: { fork: { version: 1, messageId: key } } } } });
    if (!r?.sessionId) throw new HttpError(502, 'the agent could not go back');
    c.sessionId = r.sessionId;
    c.spoke = true;
    c.replaying = true;
    await rpc(c, 'session/load', { sessionId: r.sessionId, cwd: c.cwd, mcpServers: await mcpFor(c), _meta: sessionMeta(c) }).finally(() => (c.replaying = false));
  } else {
    c.spoke = false;
    c.sessionId = null;
    c.rewinding = true;
    nap(c);
    c = wake(c);
    try {
      await c.woken;
    } finally {
      c.rewinding = false;
    }
  }
  c.events = events;
  c.carry = a.rewind === 'copy' && events.some((e) => e.type === 'you') ? { from: c.agent, since: 0 } : null;
  const i = (c.points || []).findIndex((p) => p.key === (key || 'start'));
  c.points = i < 0 ? [] : c.points.slice(0, i);
  c.lastAi = key;
  c.review = null;
  c.said = saidOf(events);
  live.set(c.id, { session: c.sessionId, status: 'idle', line: live.lastLine(c.said) || 'ready' });
  writeLog(c);
  const undo = crypto.randomBytes(6).toString('hex');
  chatRewinds.set(undo, { id: c.id, state: before });
  if (chatRewinds.size > 20) chatRewinds.delete(chatRewinds.keys().next().value!);
  return { sessionId: c.sessionId, copy: a.rewind === 'copy', undo };
}
async function rewindSwap(token: string) {
  const u = chatRewinds.get(token);
  if (!u) return;
  const c0 = chats.get(u.id);
  if (!c0) return;
  let c: Chat = c0;
  if (c.asleep) hydrate(c);
  const now = snapChat(c);
  const to = u.state;
  const a = AGENTS[c.agent];
  if (a.rewind === 'cut' && to.spoke && to.sessionId) {
    c = wake(c);
    await c.woken;
    if (c.sessionId !== to.sessionId && a.protocol === 'codex') await codex.back(c, to.sessionId);
    else if (c.sessionId !== to.sessionId) {
      c.sessionId = to.sessionId;
      c.spoke = true;
      c.replaying = true;
      await rpc(c, 'session/load', { sessionId: to.sessionId, cwd: c.cwd, mcpServers: await mcpFor(c), _meta: sessionMeta(c) }).finally(() => (c.replaying = false));
    }
  } else if (!to.spoke) {
    c.spoke = false;
    c.sessionId = null;
    c.rewinding = true;
    nap(c);
    c = wake(c);
    try {
      await c.woken;
    } finally {
      c.rewinding = false;
    }
  } else {
    c.sessionId = to.sessionId;
    c.spoke = to.spoke;
  }
  c.events = [...to.events];
  c.points = [...to.points];
  c.lastAi = to.lastAi || null;
  c.review = to.review ? structuredClone(to.review) : null;
  c.carry = to.carry ? { ...to.carry } : a.rewind === 'copy' && to.spoke && c.events.some((e) => e.type === 'you') ? { from: c.agent, since: 0 } : null;
  c.said = to.said;
  live.set(c.id, { session: c.sessionId, status: 'idle', line: live.lastLine(c.said) || 'ready' });
  writeLog(c);
  u.state = now;
}
function blocksOf(c: Chat, msg: Queued, carried?: string | null) {
  const { images, ctx } = msg, text = delegatedText(c, msg, home(c));
  const link = (rel: string, at = c.cwd) => ({ type: 'resource_link', uri: pathToFileURL(path.join(at, rel)).href, name: rel });
  const out: any[] = text ? [{ type: 'text', text: text.replace(/^\/clear(?=\s|$)/, ' $&') }] : [];
  if (carried) out[text.startsWith('/') ? 'push' : 'unshift']({ type: 'text', text: carried });
  for (const im of images) out.push({ type: 'image', data: im.data, mimeType: im.mimeType }, { type: 'resource_link', uri: pathToFileURL(imageFile(home(c), im.path)).href, name: im.path });
  if (ctx) out.push(ctx.sel ? { type: 'resource', resource: { uri: pathToFileURL(ctx.abs).href, mimeType: 'text/plain', text: ctx.sel } } : link(ctx.path));
  return out;
}

const youOf = (msg: Queued) => ({ type: 'you' as const, text: msg.text, qid: msg.qid, images: msg.images.map((i) => ({ path: i.path })), ctx: msg.ctx && { path: msg.ctx.path, lines: msg.ctx.lines }, ...(msg.from ? { from: msg.from } : {}) });
function sendPrompt(c: Chat, prompt: any[]) {
  const sent = rpc(c, 'session/prompt', { sessionId: c.sessionId, prompt });
  sent.catch(() => {});
  (c.prompts ||= []).push(sent);
}
async function promptsDone(c: Chat) {
  const prompts = c.prompts!;
  for (let i = 0; ; i++) {
    try {
      const r = await prompts[i];
      AGENTS[c.agent].used?.(c, r);
      if (i < prompts.length - 1) continue;
      c.prompts = null;
      return r;
    } catch (e) {
      if (i === prompts.length - 1) {
        c.prompts = null;
        throw e;
      }
      logErr(`agents.steered(${c.agent}:${c.id})`, e);
    }
  }
}

async function beginPoints(c: Chat, msg: Queued) {
  await closePoints(c);
  if (c.sending !== msg) return;
  points.busy(c, true);
  c.words = msg.text.replace(/\s+/g, ' ').trim().slice(0, 160) || null;
  await points.begin(c);
}

async function prompt(c: Chat, msg: Queued) {
  c.busy = true;
  quota.began(c);
  holds.ownQuiet(c);
  const spoke = c.spoke;
  c.spoke = true;
  const carry = c.carry, carried = carry ? images.handoffOf(c, c.agent, { from: carry.from, since: carry.since, write: true }) : null;
  emit(c, { ...youOf(msg), ...(carried ? { handoff: { from: carried.from, to: c.agent, since: carried.since, turns: carried.turns } } : {}) });
  let failed = false;
  c.sending = msg;
  try {
    await c.woken;
    const want = c.wantWt;
    c.wantWt = null;
    if (want && !c.wt && !c.stopped) {
      const h: Promise<void> = (c.homing = worktree.intoWorktree(c, want).finally(() => c.homing === h && (c.homing = null)));
      try {
        await h;
      } catch (e) {
        emit(c, { type: 'worktree', wt: null });
        throw e;
      }
    }
    if (stale(c) && !c.ended) {
      c.hydrated = true;
      nap(c);
      c.asleep = false;
      if (!spoke) c.spoke = false;
      const w: Promise<void> = (c.woken = rouse(c).finally(() => {
        c.spoke = true;
        if (c.woken === w) c.woken = null;
      }));
      await w;
    }
    if (!c.stopped && !c.nanoMode && AGENTS[c.agent].protocol !== 'codex') await Promise.race([beginPoints(c, msg), new Promise<void>((ok) => (c.halt = ok))]);
    c.halt = null;
    c.sending = null;
    if (c.stopped) {
      codex.release(c);
      emit(c, { type: 'unsent', qid: msg.qid, text: msg.text, images: msg.images.map((i) => ({ path: i.path })) });
      emit(c, { type: 'turn', stopReason: 'cancelled' });
    }
    else if (c.nanoMode) await runNanoTurn(c, msg, kit, AGENTS.antigravity.cmd, AGENTS.antigravity.env ? AGENTS.antigravity.env() : process.env);
    else if (AGENTS[c.agent].protocol === 'codex') await codex.turn(c, msg, carried);
    else {
      c.copilotTurn = {};
      sendPrompt(c, blocksOf(c, msg, carried?.text));
      if (carried) {
        c.carry = null;
        c.saved();
      }
      const done = promptsDone(c), r = await (AGENTS[c.agent].raw ? Promise.race([done, behind.answered(c)]) : done);
      heldText(c.copilotTurn).forEach((x) => updateOut(c, x));
      if (behind.count(c) && c.behind) c.behind.open = true;
      else {
        points.busy(c, false);
        await points.end(c);
      }
      if (c.steering) await c.steering.catch(() => {});
      emit(c, holds.heldTurn(c, { type: 'turn', stopReason: r?.stopReason || 'end_turn' }));
    }
  } catch (e: any) {
    failed = true;
    const signIn = signedOut(c, e);
    if (signIn && carry && !c.carry) c.carry = carry;
    heldText(c.copilotTurn).forEach((x) => updateOut(c, x));
    emit(c, { type: 'turn', stopReason: 'error', text: signIn ? 'Signed out: sign in again to go on.' : c.limitHit || whyOf(e), signIn });
    if (c.limitHit) quota.hit(c);
    c.limitHit = '';
  } finally {
    c.busy = false;
    c.prompts = null;
    c.sending = null;
    c.halt = null;
    c.stopped = false;
    behind.over(c);
    if (!c.behind?.open) {
      points.busy(c, false);
      points.end(c);
    }
  }
  if (failed && !c.held) unqueue(c, null, true);
  if (!c.ended && !c.queue.length) holds.afterTurn(c);
  const next = !c.ended && !c.held && c.queue.shift();
  if (next) prompt(c, next).catch(() => {});
  else shrink.napMarked(c, nap);
}
async function steer(c: Chat, msg: Queued): Promise<boolean> {
  if (AGENTS[c.agent].protocol === 'codex') return codex.steer(c, msg);
  const r = await rpc(c, '_session/steering', { sessionId: c.sessionId, prompt: blocksOf(c, msg), _meta: { steering: { idleBehavior: 'promptRequired' } } });
  if (r?.outcome !== 'injected') return false;
  behind.steered(c);
  return true;
}
async function sendNow(c: Chat, qid: string): Promise<void> {
  const msg = c.queue.find((m) => m.qid === qid);
  if (!msg) return;
  if (!c.busy) {
    c.queue = c.queue.filter((m) => m !== msg);
    return void prompt(c, msg).catch(() => {});
  }
  if (!c.canSteer) throw new HttpError(400, 'This agent cannot take a message while it answers.');
  if (AGENTS[c.agent].steer === 'prompt') {
    await points.cut(c);
    if (c.ended || !c.queue.includes(msg)) return;
    if (!c.busy) return sendNow(c, qid);
    if (!c.prompts) return;
    c.queue = c.queue.filter((m) => m !== msg);
    sendPrompt(c, blocksOf(c, msg));
    return emit(c, youOf(msg));
  }
  const p = (async () => {
    await points.cut(c);
    if (c.ended || !c.queue.includes(msg)) return;
    if (!c.busy) return sendNow(c, qid);
    const stops = c.stops;
    c.queue = c.queue.filter((m) => m !== msg);
    try {
      if (await steer(c, msg)) return emit(c, youOf(msg));
      if (!c.busy && c.stops === stops) return void prompt(c, msg).catch(() => {});
      c.queue.unshift(msg);
    } catch (e: any) {
      c.queue.unshift(msg);
      if (c.stops === stops) throw e;
    }
    if (c.stops !== stops) unqueue(c, msg.qid, true);
  })();
  const q: Promise<void> = p.finally(() => c.steering === q && (c.steering = null));
  c.steering = q;
  return q;
}
function unqueue(c: Chat, qid: string | null, back = false) {
  const gone = c.queue.filter((m) => qid == null || m.qid === qid);
  if (!gone.length) return;
  c.queue = c.queue.filter((m) => !gone.includes(m));
  emit(c, { type: 'unqueued', qids: gone.map((m) => m.qid), back });
}

function answer(c: Chat, ask: any, optionId: string | null, content?: any) {
  if (!c.asks.has(ask)) throw new HttpError(404, 'that question was already answered');
  const request = c.asks.get(ask);
  c.asks.delete(ask);
  if (request?.onAnswer) {
    try {
      request.onAnswer(optionId, content);
    } finally {
      emit(c, { type: 'answered', ask, optionId: optionId || (content ? 'answered' : null) });
    }
    return;
  }
  if (request?.codexElicit) {
    send(c, { id: ask, result: elicitReply(optionId, content) });
    emit(c, { type: 'answered', ask, optionId: optionId || (content ? 'answered' : null) });
    return;
  }
  if (request?.codexPermissions) {
    const yes = optionId === 'turn' || optionId === 'session';
    send(c, { id: ask, result: { permissions: yes ? request.codexPermissions : {}, scope: optionId === 'session' ? 'session' : 'turn' } });
    emit(c, { type: 'answered', ask, optionId: optionId || null });
    return;
  }
  if (request?.form) {
    send(c, { id: ask, result: content ? { action: 'accept', content } : { action: 'cancel' } });
    emit(c, { type: 'answered', ask, optionId: content ? 'answered' : null });
    return;
  }
  if (request?.cursor === 'question') {
    const answers = (request.questions || []).map((q) => ({ questionId: q.id, selectedOptionIds: [content?.[q.id]].flat().filter((v) => v != null).map(String) }));
    send(c, { id: ask, result: { outcome: content ? { outcome: 'answered', answers } : { outcome: 'cancelled' } } });
    emit(c, { type: 'answered', ask, optionId: content ? 'answered' : null });
    return;
  }
  if (request?.cursor === 'plan') {
    send(c, { id: ask, result: { outcome: { outcome: optionId === 'accepted' || optionId === 'rejected' ? optionId : 'cancelled' } } });
    emit(c, { type: 'answered', ask, optionId: optionId || null });
    return;
  }
  if (request?.questions) {
    const answers: Record<string, { answers: unknown[] }> = {};
    for (const q of request.questions) answers[q.id] = { answers: [content?.[q.id], content?.[`${q.id}_custom`]].flat().filter((v) => v != null) };
    send(c, { id: ask, result: { answers } });
    emit(c, { type: 'answered', ask, optionId: content ? 'answered' : null });
    return;
  }
  if (request?.codex) {
    send(c, { id: ask, result: { decision: optionId || 'cancel' } });
    emit(c, { type: 'answered', ask, optionId: optionId || null });
    return;
  }
  send(c, { id: ask, result: { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } } });
  emit(c, { type: 'answered', ask, optionId: optionId || null });
}


const stale = (c: Chat) => {
  const a = AGENTS[c.agent];
  return (!!a.keyNow && c.key != null && c.key !== a.keyNow()) || !!a.stale?.(c);
};
const optionsOf = (c: Chat, list: any[]): any[] => {
  const a = AGENTS[c.agent];
  return withNanoOptions(c, a.options ? a.options(c, list) : list);
};
async function setOption(c: Chat, config: any) {
  const nano = handleNanoOption(c, config, kit);
  if (nano) return nano;
  const own = AGENTS[c.agent].setOption?.(c, config);
  if (own) return own;
  const r = await rpc(c, 'session/set_config_option', { sessionId: c.sessionId, configId: config.id, value: config.value });
  if (r?.configOptions) emit(c, { type: 'update', update: { sessionUpdate: 'config_option_update', configOptions: optionsOf(c, r.configOptions) } });
}

function cancel(c: Chat) {
  if (!c.sessionId && !c.sending) return;
  c.stops = (c.stops || 0) + 1;
  unqueue(c, null, true);
  if (c.sending) {
    c.stopped = true;
    return c.halt?.();
  }
  if (cancelNano(c)) return;
  if (AGENTS[c.agent].protocol === 'codex') codex.interrupt(c);
  else send(c, { method: 'session/cancel', params: { sessionId: c.sessionId } });
  AGENTS[c.agent].cancel?.(c);
  if (c.own && !c.busy) {
    holds.ownQuiet(c);
    emit(c, { type: 'turn', stopReason: 'cancelled', own: true });
  }
  for (const ask of [...c.asks.keys()]) answer(c, ask, null);
  tellSeen(c, { type: 'cancel' });
}

const toolEv = (ev: Ev) => ev.type === 'end' || (ev.type === 'update' && /^tool_call/.test(ev.update?.sessionUpdate || ''));
function follow(id: string, all: (ev: Ev) => unknown, { tools = false } = {}) {
  const c = chats.get(id);
  const out = tools ? (ev: Ev) => toolEv(ev) && all(ev) : all;
  if (!c) return void out({ type: 'end', why: 'that chat has ended', gone: true });
  if (c.asleep) hydrate(c);
  const kept = new Set(c.events);
  const events = [...[...c.state.values()].filter((ev) => !kept.has(ev)), ...c.events].filter((ev) => !tools || toolEv(ev));
  all({ type: 'history', events });
  if (!tools && (c.quota || c.quotaSent)) all(quota.stateNow(c));
  if (c.ended) return;
  c.clients.add(out);
  return () => c.clients.delete(out);
}

const leave = () => chatlog.leave();
const slimOld = () => chatlog.slimOld((id) => {
  const c = chats.get(id);
  return !c || !c.asleep || !!c.hydrated;
});
function stopAll() {
  chatlog.flushSync();
  const pids = [];
  for (const c of [...chats.values(), ...spares.spareChats()]) {
    if (!c.proc || c.proc.exitCode != null) continue;
    if (WIN) pids.push(c.proc.pid);
    else
      try {
        c.proc.kill('SIGTERM');
      } catch {}
  }
  return pids;
}

const NAME_MAX = 80;
function renameChat(c: Chat, title: string) {
  c.mine = firstLine(title, NAME_MAX) || undefined;
  const shown = c.mine || c.auto || '';
  live.set(c.id, { title: shown });
  c.saved();
  emit(c, { type: 'renamed', title: shown, mine: !!c.mine });
  return shown;
}
function chatFor(id: string, full = true) {
  const c = chats.get(id);
  if (full && c?.asleep) hydrate(c);
  return c;
}

export type { Chat };
export { init, AGENTS, AGENT_IDS, agentOf, agyAuth, codex as codexAuth, chats, NAMES, renameChat, follow, stopAll, leave, slimOld, warmUp, installed, parseCliVersion, newerVersion, cliVersionOf, latestCliVersion, updateAgentCli, agentInstallInfo, installAgentCli, recheck, onEvent, onUpdate, emit, emitSub, addAsk, dropAsk, approvePendingAsks, sessionMeta, chatFor, hydrate, wake, canStart, newChat, start, stop, nap, rpc, send, cancel, unqueue, sendNow, answer, prompt, setOption, setNow, updateOut, whyOf, mcpFor, contextOf, openChat, closeChat, rewindInPlace, rewindSwap, codexFork };
