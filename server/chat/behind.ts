import path from 'path';
import * as subend from './subend.ts';
import { subagentsDir } from './transcripts.ts';
import { HttpError } from '../base/http.ts';
import { readJson } from '../base/util.ts';
import type { AgentUpdate, ChatEvent } from '../../public/base/types.ts';
import type { Chat } from './chat.ts';

export interface Behind {
  live: Set<string>;
  calls: Map<string, string>;
  free: (() => void) | null;
  timer: ReturnType<typeof setTimeout> | null;
  steered: boolean;
  resting: boolean;
  open: boolean;
}
type Put = (update: AgentUpdate) => void;
type Turn = Extract<ChatEvent, { type: 'turn' }>;

const SETTLE = 150, STEERED = 1500;
const MAIN_OUTPUT = /^(agent_message_chunk|agent_thought_chunk|tool_call|tool_call_update|plan)$/;
export const RAW = ['background_tasks_changed', 'task_started', 'session_state_changed'].map((subtype) => ({ type: 'system', subtype }));

const of = (c: Chat): Behind => (c.behind ||= { live: new Set(), calls: new Map(), free: null, timer: null, steered: false, resting: false, open: false });
export const count = (c: Chat) => c.behind?.live.size || 0;
export const atWork = (c: Chat) => c.busy || count(c) > 0;
export function mustRest(c: Chat, busy: string, then: string) {
  if (c.busy) throw new HttpError(409, busy);
  if (count(c)) throw new HttpError(409, `Its agents are still running. Wait for them, or ask it to stop them, then ${then}.`);
}

function wait(B: Behind, ms: number | null) {
  clearTimeout(B.timer!);
  B.timer = ms == null ? null : setTimeout(() => B.free?.(), ms);
}
export function answered(c: Chat): Promise<{ stopReason: string }> {
  const B = of(c);
  wait(B, null);
  B.steered = false;
  return new Promise((ok) => (B.free = () => ok({ stopReason: 'end_turn' })));
}
export function over(c: Chat) {
  if (!c.behind) return;
  wait(c.behind, null);
  c.behind.free = null;
}
export const steered = (c: Chat) => void (c.behind && (c.behind.steered = true));

export function saw(c: Chat, u: any) {
  const B = c.behind, kind = u?.sessionUpdate || '';
  if (!B?.free) return;
  if (MAIN_OUTPUT.test(kind) && !u._meta?.claudeCode?.parentToolUseId) return wait(B, null);
  if (kind === 'usage_update' && u.cost && u._meta?.['_claude/origin']?.kind === 'human' && count(c)) wait(B, B.steered ? STEERED : SETTLE);
}
export function mark(c: Chat, ev: Turn): Turn {
  const n = ev.stopReason === 'end_turn' ? count(c) : 0;
  if (c.behind) c.behind.resting = n > 0;
  return n ? { ...ev, behind: n } : ev;
}

function started(c: Chat, m: any, put: Put) {
  if (!m.subagent_type || !m.task_id || !m.tool_use_id) return;
  const B = of(c), task = String(m.task_id);
  const kept = c.cwd && c.sessionId && /^[\w-]+$/.test(task) ? readJson(path.join(subagentsDir(c.cwd, c.sessionId), `agent-${task}.meta.json`), null)?.toolUseId : null;
  const call = B.calls.get(task) || (typeof kept === 'string' && kept) || m.tool_use_id;
  B.calls.set(task, call);
  if (call === m.tool_use_id || !c.subs?.get(call)) return;
  put({ sessionUpdate: 'tool_call_update', toolCallId: call, _meta: { sub: { agent: true, again: true, bg: true } } });
  subend.again(c, call, (us) => !c.ended && us.forEach(put));
}
export function raw(c: Chat, m: any, put: Put): boolean {
  if (m?.type !== 'system') return false;
  if (m.subtype === 'task_started') started(c, m, put);
  if (m.subtype === 'background_tasks_changed' && Array.isArray(m.tasks)) {
    const B = of(c), was = B.live;
    B.live = new Set(m.tasks.filter((t: any) => t?.subagent_type && t.task_id).map((t: any) => String(t.task_id)));
    for (const t of was) if (!B.live.has(t) && B.calls.has(t)) subend.left(c, B.calls.get(t)!);
  }
  return m.subtype === 'session_state_changed' && m.state === 'idle';
}
