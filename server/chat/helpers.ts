import fs from 'fs';
import os from 'os';
import path from 'path';
import { WRITERS } from '../../public/base/writers.ts';
import { HttpError } from '../base/http.ts';
import * as auth from './auth.ts';
import { readyOf } from './chatlog.ts';
import { CLAUDE_LIMIT } from './holds.ts';
import { heldText } from './statusline.ts';
import { recordAgyUsage } from './agy.ts';
import { agentOf, answer, canStart, installed, newChat, rpc, setNow, setOption, start, stop, updateOut, whyOf } from './agents.ts';
import type { AgentDef, Chat, ChatMeta, Ev, How } from './chat.ts';

const HELPER_TIME = 5 * 60e3, LIST_TIME = 120e3, LIST_KEEP = 10 * 60e3;
const ONLY_WRITES: Record<string, string> = { cursor: 'ask', antigravity: 'plan' };
const COPILOT_ERROR = /^Error: Execution failed:\s*/;
const NO_TOOLS = { tools: [], persistSession: false, settingSources: [], strictMcpConfig: true, mcpServers: {}, promptSuggestions: false, maxTurns: 1 };
function helperDef(agent: unknown): AgentDef {
  if (typeof agent !== 'string' || !WRITERS.includes(agent)) throw new HttpError(400, 'That agent cannot be the writing helper.');
  return agentOf(agent)!;
}
const HELPER_DIR = 'amethyst-helper-';
let swept = false;
function sweepHelpers() {
  if (swept) return;
  swept = true;
  for (const n of fs.readdirSync(os.tmpdir()).filter((x) => x.startsWith(HELPER_DIR))) {
    const at = path.join(os.tmpdir(), n);
    try {
      if (Date.now() - fs.statSync(at).mtimeMs > 3600e3) fs.rmdirSync(at);
    } catch {}
  }
}
const modelOption = (c: Chat) => setNow(c).configs?.find((o) => o.category === 'model' || o.id === 'model');
const modelChoices = (o: ReturnType<typeof modelOption>): any[] => (o?.options || []).flatMap((x: any) => x.options || [x]);
async function holdToWriting(c: Chat) {
  const mode = ONLY_WRITES[c.agent];
  if (mode) {
    if (!readyOf(c)?.modes?.availableModes?.some((m) => m.id === mode)) throw new Error(`it has no ${mode} mode to keep it from changing files.`);
    await rpc(c, 'session/set_mode', { sessionId: c.sessionId, modeId: mode });
  }
  if (c.agent === 'copilot') await agentOf('copilot')!.setMode!(c, 'default', null);
}
async function pickModel(c: Chat, a: AgentDef, agent: string, model: string) {
  const o = modelOption(c);
  if (agent === 'copilot' && !o) return setOption(c, { id: 'model', value: model });
  if (!o || !modelChoices(o).some((x) => x.value === model)) throw new HttpError(409, `${a.name} does not have the model ${model} any more. Right-click ✦ to pick another.`);
  if (o.currentValue !== model) await setOption(c, { id: o.id, value: model });
}
async function aside<T>(agent: string, { meta, timeout, what }: { meta?: ChatMeta; timeout: number; what: string }, run: (c: Chat, a: AgentDef, ended: Promise<never>) => Promise<T>): Promise<T> {
  const a = helperDef(agent);
  let how: How | null = null;
  if (agent === 'claude') {
    how = auth.auth();
    if (!how.method) throw new HttpError(401, 'Choose how Claude Agent signs in first (in a Claude Agent tab).');
    if (!(await installed(a))) throw new HttpError(424, a.hint);
  } else await canStart(agent, 1);
  sweepHelpers();
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), HELPER_DIR));
  const c = newChat({ id: 'ask-' + Math.random().toString(36).slice(2, 10), quiet: true, helper: true, ...(agent === 'claude' ? {} : { agent }), ...(meta ? { meta } : {}), cwd: dir });
  const ended = new Promise<never>((_, no) =>
    c.clients.add((ev) => {
      if (ev.type === 'ask') queueMicrotask(() => c.asks.has(ev.ask) && answer(c, ev.ask, agent === 'codex' && c.asks.get(ev.ask)?.codex ? 'decline' : null));
      if (ev.type === 'end') no(new Error(ev.why));
    }));
  ended.catch(() => {});
  let late = false;
  const timer = setTimeout(() => ((late = true), stop(c, 'took too long')), timeout);
  try {
    await start(c, a, how, null);
    if (!c.sessionId || c.ended) {
      const e = c.events.findLast((x): x is Extract<Ev, { type: 'status' }> => x.type === 'status' && x.state === 'error');
      throw Object.assign(new Error(e?.text || c.events.findLast((x) => x.type === 'end')?.why || 'it could not start.'), { code: e?.signIn ? -32000 : 0 });
    }
    return await run(c, a, ended);
  } catch (e: any) {
    if (e instanceof HttpError) throw e;
    if (late) throw new HttpError(502, `${a.name} took too long. Try again.`);
    if (e.code === -32000 || (agent === 'codex' && /\bauth|login|signed out/i.test(e.message))) throw new HttpError(401, `${a.name} is not signed in. Sign in in a ${a.name} tab, then try again.`);
    throw new HttpError(502, `${a.name} could not ${what}: ${whyOf(e)}`);
  } finally {
    clearTimeout(timer);
    stop(c, 'answered');
    fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => {});
  }
}
async function helperTurn(c: Chat, agent: string, text: string, ended: Promise<never>) {
  if (agent !== 'codex') {
    const r = await Promise.race([rpc(c, 'session/prompt', { sessionId: c.sessionId, prompt: [{ type: 'text', text }] }), ended]);
    if (agent === 'antigravity') recordAgyUsage(r?.usage);
    return r?.stopReason;
  }
  const done = new Promise<any>((resolve) => (c.turnDone = resolve));
  const r = await Promise.race([rpc(c, 'turn/start', { threadId: c.sessionId, input: [{ type: 'text', text }], ...(c.codexModel ? { model: c.codexModel } : {}), ...(c.codexEffort ? { effort: c.codexEffort } : {}) }), ended]);
  const turn = r?.turn?.status && r.turn.status !== 'inProgress' ? r.turn : await Promise.race([done, ended]);
  if (turn?.status === 'failed') throw new Error(turn.error?.message || 'the turn failed.');
  return turn?.status;
}
type AskOpts = { system?: string; agent?: unknown; model?: unknown; clean?: (said: string) => string };
async function ask(text: string, { system, agent: from, model: picked, clean = (s) => s.trim() }: AskOpts = {}): Promise<string> {
  const agent = from == null || from === '' ? 'claude' : String(from);
  const free = agent === 'claude' && picked == null, model = free ? 'haiku' : picked == null ? '' : String(picked).slice(0, 200);
  const once = (use: string) => {
    const meta = agent === 'claude' ? { ...(system ? { systemPrompt: system } : {}), claudeCode: { options: { ...NO_TOOLS, ...(free && use ? { model: use } : {}) } } } : undefined;
    return aside(agent, { meta, timeout: HELPER_TIME, what: 'write it' }, async (c, a, ended) => {
      let said = '';
      c.clients.add((ev) => {
        const u = ev.type === 'update' ? ev.update : null;
        if (u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') said += u.content.text;
      });
      await holdToWriting(c);
      if (use && !free) await pickModel(c, a, agent, use);
      if (agent === 'antigravity') c.busy = true;
      c.copilotTurn = {};
      const stopped = await helperTurn(c, agent, agent === 'claude' || !system ? text : `${system}\n\n${text}`, ended);
      heldText(c.copilotTurn).forEach((x) => updateOut(c, x));
      if (stopped === 'refusal') throw new HttpError(502, `${a.name} declined to answer.`);
      const whole = said.trim();
      const held = c.agyQuota || c.limitHit || (agent === 'claude' && CLAUDE_LIMIT.test(whole) ? whole : '') || (agent === 'copilot' && COPILOT_ERROR.test(whole) ? whole.replace(COPILOT_ERROR, '') : '');
      if (held) throw new HttpError(502, `${a.name} could not write it: ${held}`);
      const out = clean(said);
      if (!out) throw new HttpError(502, `${a.name} did not write anything. Try again.`);
      return out;
    });
  };
  if (!free) return once(model);
  return once(model).catch((e) => {
    if (!(e instanceof HttpError) || e.status !== 502 || !/model/i.test(e.message)) throw e;
    return once('');
  });
}

type ModelList = { models: { id: string; name: string; about?: string }[]; typed: boolean };
const modelLists = new Map<string, { at: number; p: Promise<ModelList> }>();
function helperModels(agent: string): Promise<ModelList> {
  const hit = modelLists.get(agent);
  if (hit && Date.now() - hit.at < LIST_KEEP) return hit.p;
  const p = aside(agent, { meta: agent === 'claude' ? { claudeCode: { options: NO_TOOLS } } : undefined, timeout: LIST_TIME, what: 'list its models' }, async (c) => {
    const o = modelOption(c);
    const models = modelChoices(o).filter((x) => x.value && !/^default(\[\])?$/.test(x.value)).map((x) => ({ id: String(x.value), name: String(x.name || x.value), ...(x.description ? { about: String(x.description) } : {}) }));
    return { models, typed: agent === 'copilot' && !o };
  });
  const e = { at: Date.now(), p };
  modelLists.set(agent, e);
  p.catch(() => modelLists.get(agent) === e && modelLists.delete(agent));
  return p;
}

auth.onSaveAuth(() => modelLists.clear());
const forgetModels = () => modelLists.clear();

export { ask, helperDef, helperModels, forgetModels };
