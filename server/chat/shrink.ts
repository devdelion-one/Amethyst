import { count } from './behind.ts';
import { firstLine } from '../base/util.ts';
import { updateOf } from './chatlog.ts';
import { heldText } from './statusline.ts';
import { saveWhole } from './images.ts';
import type { ChatEvent } from '../../public/base/types.ts';
import type { Chat, Core, Ev, Shrunk } from './chat.ts';

export type Use = { used: number; base: number };

const SHRINK_MIN = 50000;
const SHRINK_WARM = 3600e3;

export function chatUse(events: Ev[]): Use | null {
  let used: number | null = null, base: number | null = null;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.type === 'switch') break;
    const u = updateOf(e);
    if (u?.sessionUpdate === 'usage_update' && typeof u.used === 'number') {
      used ??= u.used;
      base = u.used;
    }
  }
  return used == null || base == null ? null : { used, base };
}

function lastStart(events: Ev[]): number {
  let ended: number | null = null;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.type === 'switch') break;
    if (e.type === 'turn') {
      if (ended != null) break;
      ended = e.at || 0;
    } else if (e.type === 'you' && ended != null) return e.at || ended;
  }
  return ended || 0;
}

export function shrinkSkip(events: Ev[], now = Date.now(), use: Use | null = chatUse(events)): 'short' | 'cold' | null {
  if (!use || use.used - use.base < SHRINK_MIN) return 'short';
  const last = lastStart(events);
  if (!last || now - last > SHRINK_WARM) return 'cold';
  return null;
}

let k: Core;
export const wire = (kit: Core) => void (k = kit);
export function shrinkOn(c: Chat) {
  const ev = c.state.get('shrinkMode');
  return ev?.type === 'shrinkMode' && !!ev.on;
}
export const isModel = (c: Chat, config: any) => typeof config?.id === 'string' && (config.id === 'model' || k.setNow(c).configs?.find((o) => o.id === config.id)?.category === 'model');
const modelNow = (c: Chat, config: any) => k.setNow(c).configs?.find((o) => o.id === config.id)?.currentValue ?? k.agentOf(c.agent).model?.(c);
const modelName = (c: Chat, config: any, value: unknown) => String(k.setNow(c).configs?.find((o) => o.id === config.id)?.options?.find((o: any) => o.value === value)?.name || value || 'the old model');
export const useOf = (c: Chat) => (k.agentOf(c.agent).protocol === 'codex' ? c.codexUse || null : chatUse(c.events));
export function canCompactNow(c: Chat) {
  const a = k.agentOf(c.agent);
  if (!a.compact || !c.sessionId || c.busy || c.queue.length || c.homing) return false;
  const u = updateOf(c.state.get('available_commands_update'));
  if (a.protocol !== 'codex' && !(u?.sessionUpdate === 'available_commands_update' && u.availableCommands?.some((x) => x.name === 'compact'))) return false;
  return !shrinkSkip(c.events, Date.now(), useOf(c));
}
export function shrinks(c: Chat, config: any) {
  return shrinkOn(c) && modelNow(c, config) !== config.value && canCompactNow(c);
}
async function compactAcp(c: Chat, saved: { at: string } | null): Promise<Shrunk> {
  c.copilotTurn = {};
  const ask = saved ? `/compact Keep file paths, numbers, decisions and errors word for word. The full chat before this summary is saved at ${saved.at}: read it when you need a detail.` : '/compact';
  const r = await k.rpc(c, 'session/prompt', { sessionId: c.sessionId, prompt: [{ type: 'text', text: ask }] });
  heldText(c.copilotTurn).forEach((x) => k.updateOut(c, x));
  if (r?.stopReason === 'cancelled') return { state: 'stopped', text: '' };
  if (c.shrinking!.failed) return { state: 'failed', text: c.shrinking!.failed };
  if (/^error\b/i.test(c.shrinking!.said.trim())) return { state: 'failed', text: firstLine(c.shrinking!.said.trim()) };
  return { state: 'done', text: '' };
}
export async function summarize(c: Chat, from: string, to: string, target: any) {
  c.busy = true;
  const before = useOf(c)?.used;
  c.shrinking = { failed: '', said: '', to: target };
  k.emit(c, { type: 'shrink', state: 'start', from, to });
  const saved = saveWhole(c);
  let got: Shrunk;
  try {
    got = k.agentOf(c.agent).protocol === 'codex' ? await k.compactCodex(c) : await compactAcp(c, saved);
  } catch (e: any) {
    got = { state: 'failed', text: k.whyOf(e) };
  }
  const left = c.shrinking;
  c.shrinking = null;
  const after = left?.after, smaller = got.state === 'done' && after != null && before != null && after < before;
  const end = (name: string): ChatEvent => ({ type: 'shrink', state: got.state, from, to: name, ...(before != null ? { before } : {}), ...(smaller ? { after } : {}), ...(saved ? { file: saved.file } : {}), ...(got.text ? { text: got.text } : {}) });
  return { ...got, next: left ? left.to : target, end };
}
export function napMarked(c: Chat, nap: (c: Chat) => void) {
  if (!c.napAfter || c.ended || count(c)) return;
  c.napAfter = false;
  c.hydrated = true;
  nap(c);
}
export async function shrinkThen(c: Chat, config: any) {
  const r = await summarize(c, modelName(c, config, modelNow(c, config)), modelName(c, config, config.value), config);
  const toName = modelName(c, r.next, r.next.value);
  try {
    if (!c.ended) await k.setOption(c, r.next);
  } finally {
    c.busy = false;
    c.stopped = false;
    if (!c.ended) k.emit(c, r.end(toName));
    const next = !c.ended && c.queue.shift();
    if (next) k.prompt(c, next).catch(() => {});
    else napMarked(c, k.nap);
  }
  return { shrink: r.state, ...(r.text ? { why: r.text } : {}) };
}
