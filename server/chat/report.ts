import * as live from '../base/live.ts';
import { parentPort } from '../base/port.ts';
import { isText, updateOf } from './chatlog.ts';
import { atWork } from './behind.ts';
import { plural } from '../../public/base/words.ts';
import { firstLine, TAIL } from '../base/util.ts';
import { subagents, nameOf as subName } from '../../public/chat/subagents.ts';
import { askCard } from '../../public/base/asks.ts';
import { crystalOf } from '../../public/base/codes.ts';
import type { Chat, Core, Ev } from './chat.ts';
import type { ChatConfig } from '../../public/base/types.ts';

let k: Core;
export const wire = (kit: Core) => void (k = kit);
const { lastLine } = live;
function modelOf(configs: ChatConfig[]) {
  const pick = (cat: string) => {
    const c = (configs || []).find((o) => o.category === cat && o.type === 'select');
    const name = c?.options?.flatMap((o: any) => o.options || o).find((o: any) => o.value === c.currentValue)?.name;
    return name && (cat === 'model' || c.currentValue !== 'default') ? name.replace(/\s*\([^)]*\)/g, '') : '';
  };
  return [pick('model'), pick('thought_level')].filter(Boolean).join(' · ');
}
export function report(c: Chat, ev: Ev) {
  const t = ev.type;
  const u = updateOf(ev), configs = t === 'status' ? ev.configOptions : u?.sessionUpdate === 'config_option_update' ? u.configOptions : null;
  if (configs) live.set(c.id, { model: modelOf(configs) });
  if (t === 'status') return live.set(c.id, ev.state === 'ready' ? { status: atWork(c) || c.own ? 'working' : 'idle', line: lastLine(c.said) || 'ready' } : { line: firstLine(ev.text) });
  if (t === 'you') {
    c.said = '';
    unring(c);
    if (!c.named) c.auto = firstLine(ev.text, 80);
    return live.set(c.id, { status: 'working', line: firstLine(ev.text), ...(c.named || c.mine ? {} : { title: c.auto }) });
  }
  if (t === 'update') {
    if (!u) return;
    const kind = u.sessionUpdate, text = isText(ev) ? ev.update.content.text : '';
    if (kind === 'agent_message_chunk' && text) {
      c.said = (c.said + text).slice(-TAIL);
      return live.set(c.id, { line: lastLine(c.said) });
    }
    if ((u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') && (c.subs ||= subagents()).feed(u)) return live.set(c.id, { subs: subsNow(c.subs) });
    if (u.sessionUpdate === 'tool_call' && u.title) return live.set(c.id, { line: firstLine(u.title) });
    if (kind === 'compaction_update' && u.status === 'in_progress') return live.set(c.id, { line: 'compacting the chat…' });
    if (kind === 'user_message_chunk' && text && !c.named && !c.auto && !live.get(c.id)?.title) {
      c.auto = firstLine(text, 80);
      return c.mine ? undefined : live.set(c.id, { title: c.auto });
    }
    if (u.sessionUpdate === 'session_info_update' && u.title && !c.named) {
      c.named = true;
      c.auto = firstLine(u.title, 80);
      return c.mine ? undefined : live.set(c.id, { title: c.auto });
    }
    return;
  }
  if (t === 'ask') {
    (c.cards ||= new Map()).set(ev.ask, askCard(ev, toolOf(c, ev.toolCall?.toolCallId)));
    live.set(c.id, { status: 'asks', line: firstLine(ev.toolCall?.title) || 'asks to go on', ask: firstCard(c) });
    return ring(c, 'asks', live.get(c.id)!.line);
  }
  if (t === 'answered') {
    c.cards?.delete(ev.ask);
    if (!c.asks.size) unring(c);
    return live.set(c.id, c.asks.size ? { ask: firstCard(c) } : { status: atWork(c) || c.own ? 'working' : 'idle', ask: null });
  }
  if (t === 'own') {
    c.said = '';
    unring(c);
    return live.set(c.id, { status: 'working', line: ev.line || 'working on its own' });
  }
  if (t === 'turn') {
    const r = ev.stopReason;
    const wait = r === 'end_turn' && !ev.own ? k.agentOf(c.agent).waiting?.(c) || '' : '';
    if (wait) return live.set(c.id, { status: 'working', line: wait });
    if (r === 'cancelled') return live.set(c.id, { status: 'idle', line: 'stopped' });
    if (c.asks.size) {
      live.set(c.id, { status: 'asks', line: firstLine(c.asks.values().next().value?.toolCall?.title) || 'asks to go on', ask: firstCard(c) });
      return ring(c, 'asks', live.get(c.id)!.line);
    }
    if (ev.behind) return live.set(c.id, { status: 'working', line: `${plural(ev.behind, 'agent')} running` });
    const line = r === 'end_turn' ? lastLine(c.said) || 'finished' : r === 'error' ? firstLine(ev.text) || 'something went wrong' : r === 'refusal' ? 'declined to go on' : r.replace(/_/g, ' ');
    live.set(c.id, { status: 'done', line });
    if (r === 'error' || !c.queue.length) ring(c, r === 'error' ? 'error' : 'done', line);
    return;
  }
  if (t === 'rest') {
    if (live.get(c.id)?.status !== 'working') return;
    const line = lastLine(c.said) || 'finished';
    live.set(c.id, { status: 'done', line });
    return ring(c, 'done', line);
  }
  if (t === 'shrink') return live.set(c.id, ev.state === 'start' ? { status: 'working', line: `summarizing the chat on ${ev.from || 'the old model'}…` } : { status: 'idle', line: ev.state === 'done' ? `summarized the chat on ${ev.from}, now on ${ev.to}` : ev.state === 'failed' ? `couldn't summarize the chat on ${ev.from}, so ${ev.to} got the whole chat` : `stopped summarizing, so ${ev.to} got the whole chat` });
  if (t === 'end') {
    c.subs?.stopAll();
    c.cards?.clear();
    live.set(c.id, { status: 'ended', line: firstLine(ev.why), ask: null, ...(c.subs ? { subs: subsNow(c.subs) } : {}) });
  }
}
const firstCard = (c: Chat) => c.cards?.values().next().value || null;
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
export function toolOf(c: Chat, id: string) {
  if (!id) return null;
  let tool = null as Record<string, any> | null;
  for (const ev of c.events) {
    const u = updateOf(ev);
    if (u && /^tool_call/.test(u.sessionUpdate) && u.toolCallId === id) tool = { ...tool, ...Object.fromEntries(Object.entries(u).filter(([, v]) => v != null)) };
  }
  return tool;
}
const subsNow = (m: ReturnType<typeof subagents>) => [...m.all.values()].slice(-20).map((s) => ({ id: s.id, name: subName(s), type: s.type, status: s.status, now: s.steps.at(-1)?.title || '', start: s.start, end: s.end, ...(s.status === 'failed' ? { why: String(s.result || '').replace(/\s+/g, ' ').trim().slice(0, 1000) } : {}) }));
