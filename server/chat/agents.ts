import { spawn, exec } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import * as chatlog from './chatlog.ts';
import { transcriptsDir, firstAsked, search } from './transcripts.ts';
import * as live from '../base/live.ts';
import * as points from './checkpoints.ts';
import * as tails from './tails.ts';
import * as submodel from './submodel.ts';
import * as subend from './subend.ts';
import * as agysubs from './agysubs.ts';
import * as agysteps from './agysteps.ts';
import * as workflows from './workflows.ts';
import * as subs from './subs.ts';
import * as auth from './auth.ts';
import * as spares from './spares.ts';
import * as holds from './holds.ts';
import * as images from './images.ts';
import { imageFile } from './images.ts';
import * as shrink from './shrink.ts';
import * as context from './context.ts';
import * as worktree from './worktree.ts';
import { codexAgent, CLIENT, elicitReply } from './codex.ts';
import { heldText } from './statusline.ts';
import { subagents, nameOf as subName } from '../../public/chat/subagents.ts';
import { askCard } from '../../public/base/asks.ts';
import { crystalOf } from '../../public/base/codes.ts';
import './cachewarn.ts';
import { placeOf } from '../base/gitcli.ts';
import * as accts from '../base/accounts.ts';
import type { ChatEvent } from '../../public/base/types.ts';
import { firstLine, readJson, TAIL } from '../base/util.ts';
import { WIN } from '../base/paths.ts';
import { HttpError } from '../base/http.ts';
import { dataDir } from '../base/datadir.ts';
import { killTree } from '../base/proc.ts';
import { cursorAgent, FORCE } from './cursor.ts';
import { copilotAgent } from './copilot.ts';
import { grokAgent, GROK_MODES } from './grok.ts';
import { antigravityAgent, SANDBOX, SKIP } from './agy.ts';
import type { AgentDef, Chat, Core, Ctx, Ev, How, Queued, RpcMsg } from './chat.ts';

const PROTOCOL = 1;
const ADAPTER = '@agentclientprotocol/claude-agent-acp@0.97.0';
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
  toolOf: (c, id) => toolOf(c, id),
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
for (const m of [auth, spares, holds, images, shrink, context, worktree]) m.wire(kit);
const agyAuth = antigravityAgent(kit);
const codex = codexAgent(kit);
const AGENTS: Record<string, AgentDef> = {
  claude: {
    name: 'Claude Agent', word: 'Claude', program: 'claude', cmd: 'npx', args: ['-y', ADAPTER], adapter: ADAPTER,
    probe: 'npx --version', hint: 'Claude Agent needs Node.js (with npx) on this PC: nodejs.org.',
    protocol: 'acp', rewind: 'cut', compact: true, asking: ['default'], plans: ['exit-plan-default'],
    store: { search: (root, words) => search(transcriptsDir(root), words), title: (root, id) => firstAsked(path.join(transcriptsDir(root), id + '.jsonl')), root: true, dir: transcriptsDir },
    how: (am) => auth.auth(am),
    meta: (c) => claudeMeta(c),
    spareKey: (how) => (how?.method ? spares.keyOf(how) : null),
    see: (c, raw) => claudeSee(c, raw),
    own: (c, u) => holds.claudeOwn(c, u),
    watch: (c, u, id) => claudeWatch(c, u, id),
  },
  codex: codex.def,
  antigravity: { ...agyAuth.def, meta: (c) => agyMeta(c), see: (c, raw, put) => agySee(c, raw, put), own: (c, u) => !!holds.agyOwn(c, u), mcp: (c) => agyMcp(c) },
  cursor: cursorAgent(kit),
  copilot: copilotAgent(kit),
  grok: grokAgent(kit),
};
const AGENT_IDS = Object.keys(AGENTS);
const agentOf = (id: string): AgentDef | undefined => AGENTS[id];
points.init({ agentOf: (id) => ({ rewind: AGENTS[id]?.rewind || 'cut', word: AGENTS[id]?.word || 'Claude' }) });
const sessionMeta = (c: Chat) => AGENTS[c.agent].meta?.(c);
function claudeMeta(c: Chat) {
  const options = { thinking: { type: 'adaptive', display: 'summarized' }, ...(c.wt && !c.wt.gone ? { projectConfigRoot: c.wt.root } : {}), ...c.meta?.claudeCode?.options };
  options.additionalDirectories = [...new Set([...(c.meta?.claudeCode?.options?.additionalDirectories || []), dataDir(home(c))])];
  if (c.memory) options.settings = { ...c.memory, ...c.meta?.claudeCode?.options?.settings };
  return { ...c.meta, claudeCode: { ...c.meta?.claudeCode, options, emitRawSDKMessages: [{ type: 'assistant' }] } };
}
const agyMeta = (c: Chat) => ({ ...c.meta, antigravity: { ...c.meta?.antigravity, systemPrompt: { ...c.meta?.antigravity?.systemPrompt, append: agysteps.agySystemAppend(c, shellOf(c)) } } });
const home = (c: Chat) => c.wt?.root || c.cwd;
if (process.env.MIND_FAKE_AGENT) Object.assign(AGENTS.claude, { cmd: 'node', args: [process.env.MIND_FAKE_AGENT], adapter: null, probe: 'node --version' });
if (process.env.MIND_FAKE_CODEX) Object.assign(AGENTS.codex, { cmd: process.execPath, args: [process.env.MIND_FAKE_CODEX], probe: 'node --version' });
if (process.env.MIND_FAKE_CURSOR) Object.defineProperties(AGENTS.cursor, { cmd: { value: process.execPath }, args: { value: [process.env.MIND_FAKE_CURSOR, 'acp'] }, probe: { value: 'node --version' } });
if (process.env.MIND_FAKE_COPILOT) Object.defineProperties(AGENTS.copilot, { cmd: { value: process.execPath }, args: { value: [process.env.MIND_FAKE_COPILOT, '--acp'] }, probe: { value: 'node --version' } });
if (process.env.MIND_FAKE_GROK) Object.defineProperties(AGENTS.grok, { cmd: { value: process.execPath }, args: { value: [process.env.MIND_FAKE_GROK, 'agent', '--no-leader', 'stdio'] }, probe: { value: 'node --version' } });
if (process.env.MIND_FAKE_ANTIGRAVITY) Object.assign(AGENTS.antigravity, { cmd: process.execPath, args: [process.env.MIND_FAKE_ANTIGRAVITY, 'acp'], probe: 'node --version' });

const chats = new Map<string, Chat>();
const KEEP = 2 * 60e3;
type Seen = (c: Chat, ev: Ev) => void;
type Mark = (c: Chat, u: any) => any;
const seen: Seen[] = [];
const marks: Mark[] = [];
let shellOf: (c: Chat) => { env: Record<string, string>; bin: string; cli?: { command: string; script: string; env: Record<string, string> } } | null = () => null;
let aliasOf: (from: string, to: string) => void = () => {};
const onEvent = (fn: Seen) => void seen.push(fn);
const onUpdate = (fn: Mark) => void marks.push(fn);
const tellSeen = (c: Chat, ev: Ev) => seen.forEach((fn) => fn(c, ev));
const setShell = (fn: typeof shellOf) => void (shellOf = fn);
const setAlias = (fn: typeof aliasOf) => void (aliasOf = fn);
function withShell(c: Chat, env: NodeJS.ProcessEnv) {
  const s = c.quiet && !spares.isSpare(c) ? null : shellOf(c);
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
    return agysteps.mcpServers(shellOf(c), await c.init);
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
  points.init({ ...(checkpoints ? { home: () => checkpoints } : {}), placeOf, nameOf: (id: string) => live.get(id)?.title || null });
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
const recheck = () => Object.values(AGENTS).forEach((a) => probes.delete(a.probe));

const { lastLine } = live;
function modelOf(configs: any[]) {
  const pick = (cat: string) => {
    const c = (configs || []).find((o) => o.category === cat && o.type === 'select');
    const name = c?.options?.flatMap((o: any) => o.options || o).find((o: any) => o.value === c.currentValue)?.name;
    return name && (cat === 'model' || c.currentValue !== 'default') ? name.replace(/\s*\([^)]*\)/g, '') : '';
  };
  return [pick('model'), pick('thought_level')].filter(Boolean).join(' · ');
}
function report(c: Chat, ev: Ev) {
  const t = ev.type;
  const configs = t === 'status' ? ev.configOptions : ev.update?.sessionUpdate === 'config_option_update' ? ev.update.configOptions : null;
  if (configs) live.set(c.id, { model: modelOf(configs) });
  if (t === 'status') return live.set(c.id, ev.state === 'ready' ? { status: c.busy || c.own ? 'working' : 'idle', line: lastLine(c.said) || 'ready' } : { line: firstLine(ev.text) });
  if (t === 'you') {
    c.said = '';
    unring(c);
    if (!c.named) c.auto = firstLine(ev.text, 80);
    return live.set(c.id, { status: 'working', line: firstLine(ev.text), ...(c.named || c.mine ? {} : { title: c.auto }) });
  }
  if (t === 'update') {
    const u = ev.update || {}, kind = u.sessionUpdate, text = u.content?.type === 'text' ? u.content.text : '';
    if (kind === 'agent_message_chunk' && text) {
      c.said = (c.said + text).slice(-TAIL);
      return live.set(c.id, { line: lastLine(c.said) });
    }
    if (/^tool_call/.test(kind) && (c.subs ||= subagents()).feed(u)) return live.set(c.id, { subs: subsNow(c.subs) });
    if (kind === 'tool_call' && u.title) return live.set(c.id, { line: firstLine(u.title) });
    if (kind === 'compaction_update' && u.status === 'in_progress') return live.set(c.id, { line: 'compacting the chat…' });
    if (kind === 'user_message_chunk' && text && !c.named && !c.auto && !live.get(c.id)?.title) {
      c.auto = firstLine(text, 80);
      return c.mine ? undefined : live.set(c.id, { title: c.auto });
    }
    if (kind === 'session_info_update' && u.title && !c.named) {
      c.named = true;
      c.auto = firstLine(u.title, 80);
      return c.mine ? undefined : live.set(c.id, { title: c.auto });
    }
    return;
  }
  if (t === 'ask') {
    (c.cards ||= new Map()).set(ev.ask, askCard(ev, toolOf(c, ev.toolCall?.toolCallId)));
    live.set(c.id, { status: 'asks', line: firstLine(ev.toolCall?.title) || 'asks to go on', ask: firstCard(c) });
    return ring(c, 'asks', live.get(c.id).line);
  }
  if (t === 'answered') {
    c.cards?.delete(ev.ask);
    if (!c.asks.size) unring(c);
    return live.set(c.id, c.asks.size ? { ask: firstCard(c) } : { status: c.busy || c.own ? 'working' : 'idle', ask: null });
  }
  if (t === 'own') {
    c.said = '';
    unring(c);
    return live.set(c.id, { status: 'working', line: ev.line || 'working on its own' });
  }
  if (t === 'turn') {
    const r = ev.stopReason;
    const wait = r === 'end_turn' && !ev.own ? AGENTS[c.agent].waiting?.(c) || '' : '';
    if (wait) return live.set(c.id, { status: 'working', line: wait });
    if (r === 'cancelled') return live.set(c.id, { status: 'idle', line: 'stopped' });
    if (c.asks.size) {
      live.set(c.id, { status: 'asks', line: firstLine(c.asks.values().next().value?.toolCall?.title) || 'asks to go on', ask: firstCard(c) });
      return ring(c, 'asks', live.get(c.id).line);
    }
    const line = r === 'end_turn' ? lastLine(c.said) || 'finished' : r === 'error' ? firstLine(ev.text) || 'something went wrong' : r === 'refusal' ? 'declined to go on' : r.replace(/_/g, ' ');
    live.set(c.id, { status: 'done', line });
    if (r === 'error' || !c.queue.length) ring(c, r === 'error' ? 'error' : 'done', line);
    return;
  }
  if (t === 'shrink') return live.set(c.id, ev.state === 'start' ? { status: 'working', line: `summarizing the chat on ${ev.from || 'the old model'}…` } : { status: 'idle', line: ev.state === 'done' ? `summarized the chat on ${ev.from}, now on ${ev.to}` : ev.state === 'failed' ? `couldn't summarize the chat on ${ev.from}, so ${ev.to} got the whole chat` : `stopped summarizing, so ${ev.to} got the whole chat` });
  if (t === 'end') {
    c.subs?.stopAll();
    c.cards?.clear();
    live.set(c.id, { status: 'ended', line: firstLine(ev.why), ask: null, ...(c.subs ? { subs: subsNow(c.subs) } : {}) });
  }
}
const firstCard = (c: Chat) => c.cards?.values().next().value || null;
const parentPort = () => (process as unknown as { parentPort?: { postMessage(m: unknown): void } }).parentPort;
function ring(c: Chat, why: 'done' | 'error' | 'asks', line: string) {
  const a = live.get(c.id);
  if (!a?.report) return;
  const k = why === 'asks' ? firstCard(c) : null;
  live.set(c.id, { rang: { at: Date.now(), why } });
  const ask = k ? { q: k.form ? String(k.form.message || '') : [k.q, k.what].filter(Boolean).join(' '), options: k.form ? [] : (k.options || []).map((o: { name: string }) => o.name) } : null;
  const text = why === 'done' ? tailOf(String(c.said || '')) : '';
  parentPort()?.postMessage({ report: { id: c.id, code: crystalOf(c.id).code, title: a.title || '', line, text, why, am: a.am || 1, pid: a.pid || '', ask } });
}
function unring(c: Chat) {
  if (live.get(c.id)?.rang) parentPort()?.postMessage({ unring: c.id });
}
function tailOf(said: string, n = 700) {
  const parts = said.trim().split(/\n\s*\n/);
  let out = parts.pop() || '';
  while (parts.length && out.length + parts.at(-1)!.length < n) out = parts.pop() + '\n\n' + out;
  return out.length > n ? '…' + out.slice(-n) : out;
}
function toolOf(c: Chat, id: string) {
  if (!id) return null;
  let tool = null as Record<string, any> | null;
  for (const ev of c.events) {
    const u = ev.type === 'update' && ev.update;
    if (u && /^tool_call/.test(u.sessionUpdate) && u.toolCallId === id) tool = { ...tool, ...Object.fromEntries(Object.entries(u).filter(([, v]) => v != null)) };
  }
  return tool;
}
const subsNow = (m: ReturnType<typeof subagents>) => [...m.all.values()].slice(-20).map((s) => ({ id: s.id, name: subName(s), type: s.type, status: s.status, now: s.steps.at(-1)?.title || '', start: s.start, end: s.end, ...(s.status === 'failed' ? { why: String(s.result || '').replace(/\s+/g, ' ').trim().slice(0, 1000) } : {}) }));

const stateOf = (ev: Ev) => (ev.type === 'status' ? (ev.state === 'ready' ? 'ready' : null) : ev.type === 'worktree' ? 'worktree' : ev.type === 'shrinkMode' ? 'shrinkMode' : /^(available_commands|current_mode|config_option)_update$|^artifacts$/.test(ev.update?.sessionUpdate) ? ev.update.sessionUpdate : null);
function emit(c: Chat, sent: ChatEvent, { pass = false } = {}) {
  const ev: Ev = sent;
  if (ev.type === 'update' && marks.length) ev.update = marks.reduce((u, fn) => fn(c, u), ev.update);
  if (pass) {
    ev.at = Date.now();
    for (const out of c.clients) out(ev);
    return;
  }
  if (!c.quiet) report(c, ev);
  points.see(c, ev);
  ev.at = Date.now();
  if (c.kept) chatlog.add(c.id, ev, /_chunk$/.test(ev.update?.sessionUpdate) ? null : () => entryNow(c));
  const last = c.events.at(-1)!;
  if (chatlog.joins(last, ev)) c.events[c.events.length - 1] = { ...last, update: { ...last.update, content: { ...last.update.content, text: last.update.content.text + ev.update.content.text } } };
  else c.events.push(ev);
  const kind = stateOf(ev);
  if (kind) {
    c.state.delete(kind);
    c.state.set(kind, ev);
  }
  if (c.events.length > HISTORY) c.events.splice(0, c.events.length - HISTORY);
  for (const out of c.clients) out(ev);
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
  const ends = holds.ownSeen(c, u);
  const a = AGENTS[c.agent];
  emit(c, { type: 'update', update: a.options && u?.configOptions ? { ...u, configOptions: a.options(c, u.configOptions) } : a.modeUpdate && u?.sessionUpdate === 'current_mode_update' ? a.modeUpdate(c, u) : u });
  const out = liveOut(c, u);
  if (ends) holds.ownEnd(c);
  return out;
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
    return;
  }
  if (m.method === 'session/update') {
    if (c.replaying && !stateOf({ update: m.params?.update })) return;
    const put = (update: any) => !c.ended && emit(c, { type: 'update', update });
    for (const u of a.see ? a.see(c, m.params?.update, put) : [chatlog.slim(m.params?.update)]) updateOut(c, u);
    return;
  }
  if (a.request?.(c, m)) return;
  if (m.method === 'session/request_permission') {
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

const CC_BG = /^Command running in background with ID:/;
const CC_ENTERED = /worktree at [“"']([^”"']+)[”"']/i;
const ccWorktrees = new WeakMap<Chat, Map<string, { entered: boolean; path: string }>>();
const ccText = (u: any) => (Array.isArray(u.content) ? u.content : []).map((x: any) => (x?.content?.type === 'text' ? x.content.text : '')).join('\n');
function claudeMarks(c: Chat, u: any) {
  if (!u?.toolCallId || !/^tool_call/.test(u.sessionUpdate || '')) return u;
  const m = u._meta || {}, name = m.claudeCode?.toolName;
  let out = u;
  if (typeof m.terminal_output?.data === 'string' && CC_BG.test(m.terminal_output.data)) out = { ...out, _meta: { ...out._meta, liveOutput: { ...m.liveOutput, bg: true } } };
  if (!ccWorktrees.has(c)) ccWorktrees.set(c, new Map());
  const calls = ccWorktrees.get(c)!;
  if ((name === 'EnterWorktree' || name === 'ExitWorktree') && !calls.has(u.toolCallId)) calls.set(u.toolCallId, { entered: name === 'EnterWorktree', path: '' });
  const w = calls.get(u.toolCallId);
  if (!w) return out;
  if (w.entered && typeof u.rawInput?.path === 'string' && u.rawInput.path) w.path = u.rawInput.path;
  const where = w.entered ? (u.status === 'completed' && CC_ENTERED.exec(ccText(u))?.[1]) || w.path : '';
  return { ...out, _meta: { ...out._meta, worktree: { entered: w.entered, path: where } } };
}
const claudeFix = (c: Chat, u: any) => claudeMarks(c, subs.claudeSub(u));
function claudeSee(c: Chat, raw: any) {
  const u = claudeFix(c, chatlog.slim(raw));
  return holds.limitHeld(c, u) ? [] : [u];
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
function claudeWatch(c: Chat, u: any, id: string) {
  const m = u._meta;
  if (m.claudeCode?.toolName === 'Agent' && u.status === 'completed' && subs.claudeSub(u)._meta?.sub?.bg) subend.watch(c, id, (us) => !c.ended && us.forEach((update) => emit(c, { type: 'update', update })));
  if (m.claudeCode?.toolName === 'Agent' && u.status !== 'completed' && u.status !== 'failed') submodel.watch(c, id, (ranOn: string) => !c.ended && emit(c, { type: 'update', update: subs.claudeRan(id, ranOn) }));
  if (m.claudeCode?.toolName === 'Workflow') workflows.see(c, u, (us) => us.forEach((update) => emit(c, { type: 'update', update })));
}

function stop(c: Chat, why: string) {
  if (c.ended) return;
  c.ended = true;
  tails.stopAll(c);
  submodel.stopAll(c);
  subend.stopAll(c).forEach((update) => emit(c, { type: 'update', update }));
  agysubs.stopAll(c);
  agysteps.stopAll(c);
  holds.ownQuiet(c);
  workflows.stopAll(c).forEach((update) => emit(c, { type: 'update', update }));
  for (const w of c.waiting.values()) w.reject(new Error('the agent stopped'));
  c.waiting.clear();
  emit(c, { type: 'end', why });
  c.clients.clear();
  killTree(c.proc);
  setTimeout(() => {
    chats.delete(c.id);
    if (c.kept) chatlog.forget(c.id);
  }, KEEP);
}

async function boot(c: Chat, a: AgentDef, how: How | null) {
  const entry = await entryOf(a);
  const env = withShell(c, a.env ? a.env() : how ? auth.envFor(how) : { ...process.env });
  c.key = a.keyNow?.();
  a.boot?.(c);
  const acc = c.agent === 'claude' && how?.method === 'claude' ? auth.accountNow(how.cfg) : null;
  c.acct = acc?.id || null;
  c.memory = acc ? accts.memorySetting(acc, home(c)) : null;
  try { fs.mkdirSync(dataDir(home(c)), { recursive: true }); } catch {}
  const args = [...a.args, ...(a.flags?.(c) || [])];
  if (c.ended) throw new HttpError(409, 'the agent stopped');
  if (entry) c.proc = spawn(process.versions.electron ? 'node' : process.execPath, [entry], { cwd: home(c), env, windowsHide: true, stdio: 'pipe' });
  else if (WIN) {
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
      try {
        onMessage(c, JSON.parse(l));
      } catch {}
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
      : { protocolVersion: PROTOCOL, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, elicitation: { form: {} }, session: { compaction: {}, notices: {} }, _meta: { terminal_output: true } }, clientInfo: { name: 'amethyst', title: 'Amethyst', version: '0.1' } },
  );
  c.init.then(() => (c.inited = true), () => {});
}

async function start(c: Chat, a: AgentDef, how: How | null, resume: string | null | undefined) {
  emit(c, { type: 'status', state: 'starting', text: resume ? 'opening the chat…' : `starting ${a.name}…` });
  try {
    await (c.booting ||= boot(c, a, how));
    const init = await c.init;
    if (a.protocol === 'codex') return await codex.open(c, a, resume);
    await a.authenticate?.(c, init);
    const caps = init?.agentCapabilities || {};
    c.canList = !!caps.sessionCapabilities?.list;
    c.canSteer = !!init?._meta?.steering?.supported;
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
    if (was) s = await setAsBefore(c, s, was);
    live.set(c.id, { session: c.sessionId });
    const configOptions = (a.options ? a.options(c, s?.configOptions) : s?.configOptions) || null;
    const can = { list: !!c.canList, load: !!caps.loadSession, steer: !!c.canSteer, fork: a.rewind === 'cut', rewind: a.rewind !== 'none', search: !!a.store };
    emit(c, { type: 'status', state: 'ready', text: 'ready', program: c.agent, agent: init?.agentInfo || null, modes: (a.modes ? a.modes(c, s?.modes) : s?.modes) || null, configOptions, can, auth: await (a.info ? a.info() : auth.authInfo(auth.amOf(c))), ahead: !!c.ahead });
  } catch (e: any) {
    if (c.rousing) throw e;
    const signIn = signedOut(c, e);
    if (signIn) auth.forgetSignIn(c.agent);
    emit(c, { type: 'status', state: 'error', text: signIn ? 'Not signed in yet.' : whyOf(e), signIn, update: tooOld(e) });
    stop(c, 'could not start');
  }
}
const newChat = (more: Partial<Chat>) => ({ id: Math.random().toString(36).slice(2, 12), nextId: 0, waiting: new Map(), asks: new Map(), events: [], state: new Map(), clients: new Set(), stderr: '', busy: false, queue: [], said: '', named: false, images: new Set(), points: [], saved() { if (this.kept) chatlog.add(this.id, null, () => entryNow(this)); }, mode() { return modeNow(this as Chat); }, ...more }) as Chat;
const signedOut = (c: Chat, e: any) => e.code === -32000 || !!AGENTS[c.agent].signInError?.test(e.message);
function modeNow(c: Chat) {
  const own = AGENTS[c.agent].mode?.(c);
  if (own !== undefined) return own;
  const st = (k: string) => c.state.get(k) as any, cfg = (list: any) => list?.find?.((o: any) => o.id === 'mode')?.currentValue;
  const m = st('current_mode_update')?.update?.currentModeId ?? cfg(st('config_option_update')?.update?.configOptions) ?? st('ready')?.modes?.currentModeId ?? cfg(st('ready')?.configOptions);
  return m ? String(m) : null;
}

function entryNow(c: Chat) {
  const a = live.get(c.id) || {};
  return { id: c.id, session: c.sessionId || null, agent: c.agent, program: a.program, cwd: c.cwd, pid: a.pid, title: a.title, named: c.named, ...(c.mine ? { mine: c.mine } : {}), ...(c.auto ? { auto: c.auto } : {}), model: a.model, line: a.line, status: a.status, at: a.at, started: a.started, am: a.am, spoke: !!c.spoke, images: [...c.images], ...(AGENTS[c.agent]?.protocol === 'codex' ? { codex: { model: c.codexModel, effort: c.codexEffort, mode: c.codexMode } } : {}), ...(c.agySkip ? { agySkip: true } : {}), ...(c.agySandbox ? { agySandbox: true } : {}), ...(c.cursorForce ? { cursorForce: true } : {}), ...(c.copilotModel || c.copilotEffort ? { copilot: { model: c.copilotModel || '', effort: c.copilotEffort || '' } } : {}), ...(c.grokMode ? { grokMode: c.grokMode } : {}), ...(c.sessions && Object.keys(c.sessions).length ? { sessions: c.sessions } : {}), ...(c.carry ? { carry: c.carry } : {}), ...(c.wt ? { wt: c.wt } : {}), ...(c.points?.length ? { points: c.points, lastAi: c.lastAi || null } : {}), ...(c.review && Object.keys(c.review.files).length ? { review: c.review } : {}), ...(a.report ? { report: true } : {}), ...(a.cacheOff ? { cacheOff: true } : {}), ...(a.note ? { note: a.note } : {}) };
}
function sleeper(e: any) {
  if (!AGENTS[e.agent]) return;
  const { model, effort, mode } = e.codex || {};
  chats.set(e.id, newChat({ id: e.id, agent: e.agent, cwd: e.cwd, sessionId: e.session, named: !!e.named, mine: typeof e.mine === 'string' && e.mine ? e.mine : undefined, auto: typeof e.auto === 'string' ? e.auto : e.mine ? undefined : e.title || undefined, spoke: !!e.spoke, images: new Set(e.images || []), asleep: true, kept: true, codexModel: model, codexEffort: effort, codexMode: mode, agySkip: !!e.agySkip, agySandbox: !!e.agySandbox, cursorForce: !!e.cursorForce, copilotModel: e.copilot?.model || undefined, copilotEffort: e.copilot?.effort || undefined, grokMode: typeof e.grokMode === 'string' && GROK_MODES.has(e.grokMode) ? e.grokMode : undefined, sessions: e.sessions && typeof e.sessions === 'object' ? e.sessions : undefined, carry: e.carry?.from ? e.carry : null, wt: e.wt?.root ? e.wt : null, points: Array.isArray(e.points) ? e.points : [], lastAi: e.lastAi || null, review: e.review?.files ? e.review : null }));
  live.set(e.id, { kind: 'chat', program: e.program, cwd: e.wt?.root || e.cwd, pid: e.pid, ...(e.wt?.path && !e.wt.gone ? { wt: e.wt.path, ...(e.wt.branch ? { wtBranch: e.wt.branch } : {}) } : {}), title: e.title || '', model: e.model || '', line: e.line || '', session: e.session, status: e.status === 'done' ? 'done' : 'idle', started: e.started || e.at, am: e.am, ...(e.report ? { report: true } : {}), ...(e.cacheOff ? { cacheOff: true } : {}), ...(e.note ? { note: String(e.note) } : {}) });
  live.get(e.id).at = e.at || Date.now();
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
  for (const ev of events) if (ev.type === 'update' && ev.update) ev.update = claudeFix(c, ev.update);
  const left = [...workflows.leftover(events), ...subend.leftover(c, events)];
  events.push(...left);
  c.events = events.slice(-HISTORY);
  if (changed || left.length || c.events.length < events.length) chatlog.write(c.id, [...[...c.state.values()].filter((ev) => !c.events.includes(ev)), ...c.events]);
}
function setNow(c: Chat) {
  const evs = [...c.state.values()], last = (f: (e: Ev) => any) => evs.map(f).filter(Boolean).pop();
  return { configs: last((e) => e.configOptions || e.update?.configOptions), mode: last((e) => e.modes?.currentModeId || e.update?.currentModeId) };
}
async function setAsBefore(c: Chat, s: any, was: ReturnType<typeof setNow>) {
  const own = AGENTS[c.agent].asBefore;
  if (own) return own(c, s, was);
  for (const o of was.configs || []) {
    const now = s?.configOptions?.find((x: any) => x.id === o.id);
    if (!now || now.currentValue === o.currentValue || o.currentValue === SKIP || o.currentValue === SANDBOX || ((c.agySkip || c.agySandbox) && o.id === 'mode')) continue;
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
  const spare = spares.any() && !c.agySkip && !c.agySandbox && !(c.agent === 'copilot' && c.copilotEffort) ? spares.take(c.agent, AGENTS[c.agent].how?.(auth.amOf(c)) || null) : null;
  if (spare) {
    const wasId = spare.id;
    const { id, cwd, sessionId, events, state, clients, images, named, mine, auto, spoke, wt, sessions, carry, review, points: marks, lastAi, copilotModel, copilotEffort, grokMode, agySteps } = c;
    aliasOf(wasId, id);
    Object.assign(spare, { id, cwd, sessionId, events, state, clients, images, named, mine, auto, spoke, wt, sessions, carry, review, points: marks, lastAi, copilotModel, copilotEffort, grokMode, agySteps, kept: true, hydrated: true });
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
    spares.want(c.agent);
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
  Object.assign(c, { proc: null, booting: null, init: null, inited: false, asleep: true });
  for (const w of c.waiting.values()) w.reject(new Error('the agent stopped'));
  c.waiting.clear();
  killTree(p);
  tails.stopAll(c);
  submodel.stopAll(c);
  subend.stopAll(c).forEach((update) => emit(c, { type: 'update', update }));
  agysubs.stopAll(c);
  agysteps.stopAll(c);
  holds.ownQuiet(c);
  workflows.stopAll(c).forEach((update) => emit(c, { type: 'update', update }));
  live.set(c.id, { status: live.get(c.id)?.status === 'done' ? 'done' : 'idle' });
}

async function openChat({ id, agent, resume, from, under, shrink }: any, root: string, pid: string | undefined, am = 1) {
  if (!root) throw new HttpError(400, 'AI agents work inside a project');
  auth.pinAm(am);
  const { a, how } = await canStart(agent, am);
  const parent = typeof under === 'string' && under ? chats.get(under) : null;
  if (under && !parent) throw new HttpError(404, 'the chat to start it under has ended');
  const wantId = typeof id === 'string' && /^[a-z0-9]{6,24}$/i.test(id) && !chats.has(id) ? id : null;
  const c = (parent ? null : spares.take(agent, how)) || newChat({ ...(wantId ? { id: wantId } : {}), agent });
  if (wantId && c.id !== wantId) {
    aliasOf(c.id, wantId);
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
  spares.want(agent);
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
  if (!p.toLowerCase().startsWith(path.resolve(c.cwd).toLowerCase() + path.sep) || !fs.existsSync(p)) return null;
  const sel = typeof ctx.sel === 'string' && ctx.sel.trim() ? ctx.sel.slice(0, 50000) : '';
  return { path: ctx.path.replace(/\\/g, '/'), abs: p, sel, lines: sel ? sel.split('\n').length : 0 };
}
const NAMES = Object.fromEntries(Object.entries(AGENTS).map(([k, a]) => [k, a.name]));
function eventsBefore(events: Ev[], key: string | null) {
  if (!key) return [];
  const last = events.findLastIndex((e) => e.update?.messageId === key);
  if (last < 0) return [];
  const next = events.findIndex((e, i) => i > last && e.type === 'you');
  const kept = (e: Ev) => e.type === 'you' || e.type === 'turn' || e.type === 'switch' || (e.type === 'update' && !stateOf(e) && e.update?.sessionUpdate !== 'usage_update');
  return events.slice(0, next < 0 ? events.length : next).filter(kept).map((e) => ({ ...e }));
}
function blocksOf(c: Chat, { text, images, ctx }: Queued, carried?: string | null) {
  const link = (rel: string, at = c.cwd) => ({ type: 'resource_link', uri: pathToFileURL(path.join(at, rel)).href, name: rel });
  const out: any[] = text ? [{ type: 'text', text: text.replace(/^\/clear(?=\s|$)/, ' $&') }] : [];
  if (carried) out[text.startsWith('/') ? 'push' : 'unshift']({ type: 'text', text: carried });
  for (const im of images) out.push({ type: 'image', data: im.data, mimeType: im.mimeType }, { type: 'resource_link', uri: pathToFileURL(imageFile(home(c), im.path)).href, name: im.path });
  if (ctx) out.push(ctx.sel ? { type: 'resource', resource: { uri: pathToFileURL(ctx.abs).href, mimeType: 'text/plain', text: ctx.sel } } : link(ctx.path));
  return out;
}

async function prompt(c: Chat, msg: Queued) {
  c.busy = true;
  holds.ownQuiet(c);
  const spoke = c.spoke;
  c.spoke = true;
  const carry = c.carry, carried = carry ? images.handoffOf(c, c.agent, { from: carry.from, since: carry.since, write: true }) : null;
  emit(c, { type: 'you', text: msg.text, qid: msg.qid, images: msg.images.map((i) => ({ path: i.path })), ctx: msg.ctx && { path: msg.ctx.path, lines: msg.ctx.lines }, ...(msg.from ? { from: msg.from } : {}), ...(carried ? { handoff: { from: carried.from, to: c.agent, since: carried.since, turns: carried.turns } } : {}) });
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
    c.sending = null;
    if (c.stopped) {
      emit(c, { type: 'unsent', qid: msg.qid, text: msg.text, images: msg.images.map((i) => ({ path: i.path })) });
      emit(c, { type: 'turn', stopReason: 'cancelled' });
    }
    else if (AGENTS[c.agent].protocol === 'codex') await codex.turn(c, msg, carried);
    else {
      points.busy(c, true);
      c.words = msg.text.replace(/\s+/g, ' ').trim().slice(0, 160) || null;
      await points.begin(c);
      c.copilotTurn = {};
      const sent = rpc(c, 'session/prompt', { sessionId: c.sessionId, prompt: blocksOf(c, msg, carried?.text) });
      if (carried) {
        c.carry = null;
        c.saved();
      }
      const r = await sent;
      AGENTS[c.agent].used?.(c, r);
      heldText(c.copilotTurn).forEach((x) => updateOut(c, x));
      points.busy(c, false);
      await points.end(c);
      emit(c, holds.heldTurn(c, { type: 'turn', stopReason: r?.stopReason || 'end_turn' }));
    }
  } catch (e: any) {
    failed = true;
    const signIn = signedOut(c, e);
    if (signIn && carry && !c.carry) c.carry = carry;
    heldText(c.copilotTurn).forEach((x) => updateOut(c, x));
    emit(c, { type: 'turn', stopReason: 'error', text: signIn ? 'Signed out: sign in again to go on.' : c.limitHit || whyOf(e), signIn });
    c.limitHit = '';
  } finally {
    c.busy = false;
    c.sending = null;
    c.stopped = false;
    points.busy(c, false);
    points.end(c);
  }
  if (failed) unqueue(c, null, true);
  if (!c.ended && !c.queue.length) holds.afterTurn(c);
  const next = !c.ended && c.queue.shift();
  if (next) prompt(c, next).catch(() => {});
  else if (c.napAfter && !c.ended) {
    c.napAfter = false;
    c.hydrated = true;
    nap(c);
  }
}
async function sendNow(c: Chat, qid: string) {
  const msg = c.queue.find((m) => m.qid === qid);
  if (!msg) return;
  if (!c.canSteer) throw new HttpError(400, 'This agent cannot take a message while it answers.');
  c.queue = c.queue.filter((m) => m !== msg);
  try {
    await points.cut(c);
    const r = await rpc(c, '_session/steering', { sessionId: c.sessionId, prompt: blocksOf(c, msg), _meta: { steering: { idleBehavior: 'promptRequired' } } });
    if (r?.outcome === 'injected') emit(c, { type: 'you', text: msg.text, qid: msg.qid, images: msg.images.map((i) => ({ path: i.path })), ctx: msg.ctx && { path: msg.ctx.path, lines: msg.ctx.lines }, ...(msg.from ? { from: msg.from } : {}) });
    else if (c.busy) c.queue.unshift(msg);
    else prompt(c, msg).catch(() => {});
  } catch (e: any) {
    c.queue.unshift(msg);
    throw e;
  }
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
    request.onAnswer(optionId, content);
    emit(c, { type: 'answered', ask, optionId: optionId || (content ? 'answered' : null) });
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
    const answers = request.questions.map((q: any) => ({ questionId: q.id, selectedOptionIds: [content?.[q.id]].flat().filter((v) => v != null).map(String) }));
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
const optionsOf = (c: Chat, list: any[]) => {
  const a = AGENTS[c.agent];
  return a.options ? a.options(c, list) : list;
};
async function setOption(c: Chat, config: any) {
  const own = AGENTS[c.agent].setOption?.(c, config);
  if (own) return own;
  const r = await rpc(c, 'session/set_config_option', { sessionId: c.sessionId, configId: config.id, value: config.value });
  if (r?.configOptions) emit(c, { type: 'update', update: { sessionUpdate: 'config_option_update', configOptions: optionsOf(c, r.configOptions) } });
}

function cancel(c: Chat) {
  if (!c.sessionId) return;
  unqueue(c, null, true);
  if (c.sending) return void (c.stopped = true);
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
export { init, ADAPTER, AGENTS, AGENT_IDS, agentOf, agyAuth, chats, NAMES, renameChat, follow, stopAll, leave, slimOld, warmUp, installed, recheck, onEvent, onUpdate, emit, emitSub, addAsk, dropAsk, setShell, setAlias, sessionMeta, chatFor, hydrate, wake, canStart, newChat, start, stop, nap, rpc, send, cancel, unqueue, sendNow, answer, prompt, setOption, setNow, updateOut, whyOf, mcpFor, contextOf, openChat, closeChat };
