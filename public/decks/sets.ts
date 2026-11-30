import { ask } from '../base/dialog.ts';
import { colorTray } from '../base/controls.ts';
import { api, atWs, levelKey, S } from '../base/model.ts';
import { isOff, setOff } from '../base/prefs.ts';
import { agents, endAgent } from '../base/stream.ts';
import { freeSet, owner, place } from '../base/place.ts';
import { AM, amElse, amKey, showErr, store, uid } from '../base/util.ts';
import { notify } from '../base/notify.ts';
import { openAway, shareCells } from '../base/windows.ts';
import { col } from '../base/theme.ts';
import { titleOf } from '../base/agentlook.ts';
import type { Agent } from '../base/stream.ts';

export type SetEntry = { id: string; label?: string; color?: string; mark?: string; [k: string]: unknown };
type LBox = [number, number, number, number, unknown?, unknown?];
export type SetLayout = { id: string; color?: string; on?: boolean; boxes?: LBox[] };
export const keyOf = (kind: string, set: string | null = '') => `deck:${kind}:${levelKey()}${amKey}${set ? ':' + set : ''}`;

export const many: (kind?: string) => boolean = () => !atWs();
const setsKey = (kind: string) => `deck:sets:${kind}:${levelKey()}${amKey}`;
export function sets(kind: string) {
  const s = many(kind) ? store.get(setsKey(kind), {}) : {};
  const list: SetEntry[] = Array.isArray(s.list) && s.list.length ? s.list : [{ id: '' }];
  return { list, on: list.some((x) => x.id === s.on) ? s.on : list[0].id };
}
export const setOn = (kind: string) => sets(kind).on;
const saveSets = (kind: string, list: SetEntry[], on: string) => store.set(setsKey(kind), { list, on });
export function showSet(kind: string, id: string) {
  const s = sets(kind);
  if (s.list.some((x) => x.id === id)) saveSets(kind, s.list, id);
}
export function addSet(kind: string, show = true) {
  const s = sets(kind), id = uid(), color = slotted() ? nextColor(kind) : '';
  saveSets(kind, [...s.list, { id, ...(color && { color }) }], show ? id : s.on);
  return id;
}
export function putInSet(kind: string, id: string, set: string) {
  const s = store.get(keyOf(kind, set), {});
  let n = Number.isInteger(s.n) && s.n >= 1 ? s.n : 4;
  const cells = Array.from({ length: n }, (_, i) => (typeof s.cells?.[i] === 'string' ? s.cells[i] : null)), at = cells.indexOf(null);
  if (at >= 0) cells[at] = id;
  else cells[n++] = id;
  store.set(keyOf(kind, set), { ...s, n, cells });
  claim(kind, id, set);
  shareDeck();
}
export function moveSet(kind: string, id: string, to: number) {
  const s = sets(kind), i = s.list.findIndex((x) => x.id === id);
  if (i < 0 || to === i || to < 0 || to >= s.list.length) return;
  s.list.splice(to, 0, ...s.list.splice(i, 1));
  saveSets(kind, s.list, s.on);
}
export function renameSet(kind: string, id: string, name: string) {
  const s = sets(kind), label = name.trim();
  saveSets(kind, s.list.map((x) => (x.id === id ? { ...x, label } : x)), s.on);
  return label;
}
export function markSet(kind: string, id: string, patch: Record<string, unknown>) {
  const s = sets(kind);
  saveSets(kind, s.list.map((x) => {
    if (x.id !== id) return x;
    const y: SetEntry = { ...x };
    for (const [k, v] of Object.entries(patch)) v ? (y[k] = v) : delete y[k];
    return y;
  }), s.on);
}
const setOrder = () => ['', ...colorTray().slice(0, 7).map((c) => c.hex)];
export const setColors = (kind: string) => ({ order: setOrder(), same: false, one: colorTray()[0]?.hex || '', ...store.get('setColors', {})[kind] });
export const setSetColors = (kind: string, patch: Record<string, unknown>) => store.set('setColors', { ...store.get('setColors', {}), [kind]: { ...store.get('setColors', {})[kind], ...patch } });
export const resetSetColors = (kind: string) => store.set('setColors', { ...store.get('setColors', {}), [kind]: undefined });
export const setColorsChanged = (kind: string) => setColors(kind).same || setColors(kind).order.join() !== setOrder().join();
const slotted = () => !atWs();
export function orderHex(i: number, kind: string): string {
  const { order, same, one } = setColors(kind), n = order.length - 1;
  return same ? one : i && n > 0 ? order[((i - 1) % n) + 1] : order[0];
}
export function nextColor(kind: string) {
  const { order, same, one } = setColors(kind), n = order.length - 1;
  if (same) return one as string;
  if (n < 1) return order[0] as string;
  const turn = store.get('switch:slots:turn', {}), t = Number.isInteger(turn[kind]) ? turn[kind] : 0;
  store.set('switch:slots:turn', { ...turn, [kind]: t + 1 });
  return order[(t % n) + 1] as string;
}
export const setTurn = (kind: string, t: number) => store.set('switch:slots:turn', { ...store.get('switch:slots:turn', {}), [kind]: t });
export function setColor(i: number, kind: string, own = '') {
  if (own) return col(own);
  if (slotted()) return '';
  const c = orderHex(i, kind);
  return c ? col(c) : i ? 'var(--text-dim)' : '';
}
export function dropSet(kind: string, id: string) {
  const s = sets(kind), i = s.list.findIndex((x) => x.id === id);
  if (i < 0) return null;
  const saved = store.get(keyOf(kind, id), {});
  const back = { entry: s.list[i], at: i, n: saved.n };
  for (const a of [...agents.all.values()].filter(mineOf(kind, id))) {
    if (openAway(a.id)) continue;
    endAgent(a.id, { kind: 'term' });
  }
  store.del(keyOf(kind, id));
  if (i === 0) return back;
  const list = s.list.filter((x) => x.id !== id);
  saveSets(kind, list, s.on === id ? (list[i] || list[i - 1]).id : s.on);
  freeSet(kind, id);
  shareDeck();
  return back;
}
export const setAgents = (kind: string, id: string) => [...agents.all.values()].filter((a) => mineOf(kind, id)(a) && !openAway(a.id));
export const setAway = (kind: string, id: string) => [...agents.all.values()].filter((a) => mineOf(kind, id)(a) && !!openAway(a.id)).map((a) => openAway(a.id));
function takeOut(kind: string, from: string, ids: string[]) {
  const mine = mineOf(kind, from), moved = ids.filter((x) => agents.all.has(x) && mine(agents.all.get(x)!));
  const s = store.get(keyOf(kind, from), {});
  if (Array.isArray(s.cells)) store.set(keyOf(kind, from), { ...s, cells: s.cells.map((c: string | null) => (c && moved.includes(c) ? null : c)) });
  return moved;
}
export function moveSetChats(kind: string, from: string, to: string, ids: string[]) {
  const moved = takeOut(kind, from, ids);
  for (const x of moved) claim(kind, x, to);
  shareDeck();
  return moved;
}
export function toOrch(ids: string[]) {
  for (const x of ids) place(x, { in: 'orch' });
  if (!ids.length || !isOff('modesHidden', 'orch')) return;
  setOff('modesHidden', 'orch', false);
  notify(`Orchestration is back in the rail: your ${ids.length === 1 ? 'chat is' : 'chats are'} there.`, { ms: 6000 });
}
function setFrom(kind: string, list: SetEntry[], id: string) {
  if (!many(kind)) return '';
  const w = owner(id), o = w?.in === kind ? w.set : undefined;
  return list.some((x) => x.id === o) ? o : list.some((x) => x.id === '') ? '' : list[0].id;
}
export function setOf(kind: string, id: string) {
  return setFrom(kind, sets(kind).list, id);
}
export function claim(kind: string, id: string, set: string | null) {
  if (many(kind)) place(id, { in: kind, set });
}
type InTab = ((a: Agent) => unknown) | null;
function infoFrom(kind: string, id: string, here: Agent[], inTab: InTab) {
  const s = store.get(keyOf(kind, id), {}), n = Number.isInteger(s.n) && s.n >= 1 ? s.n : 4;
  const ids = new Set(here.map((a) => a.id)), held = new Set(s.cells?.slice(0, n)), all = here.filter((a) => !inTab?.(a) || held.has(a.id));
  const count = (st: string) => all.filter((a) => a.status === st).length;
  return { n, filled: Array.from({ length: n }, (_, i) => !!s.cells?.[i] && ids.has(s.cells[i])), chats: all.length, running: all.filter((a) => a.status !== 'ended').length, asks: count('asks'), done: count('done'), working: count('working'), doneIds: all.filter((a) => a.status === 'done').map((a) => a.id) };
}
export function setInfo(kind: string, id: string, inTab: InTab = null) {
  const { list } = sets(kind), mine = mineOf(kind);
  return infoFrom(kind, id, [...agents.all.values()].filter((a) => mine(a) && setFrom(kind, list, a.id) === id), inTab);
}
export function setInfos(kind: string, inTab: InTab = null) {
  const { list } = sets(kind), mine = mineOf(kind), by = new Map<string, Agent[]>(list.map((x) => [x.id, []]));
  for (const a of agents.all.values()) if (mine(a)) by.get(setFrom(kind, list, a.id))?.push(a);
  return new Map(list.map((x) => [x.id, infoFrom(kind, x.id, by.get(x.id)!, inTab)]));
}

export function mineOf(kind: string, set?: string | null) {
  const pid = atWs() ? '' : S.pid;
  return (a: Agent) => a.kind === kind && !amElse(a) && !['orch', 'qagent'].includes(owner(a.id)?.in) && (a.pid || '') === pid && (set == null || setOf(kind, a.id) === set);
}
export async function takeHere(a: Agent) {
  const there = amElse(a);
  if (!there) return true;
  const yes = await ask({ title: `This chat is open in Amethyst ${there}`, text: `Open “${titleOf(a)}” here? It leaves Amethyst ${there} and keeps running, on this Amethyst's Claude account.`, choices: [{ label: 'open here', value: 'here' }] });
  if (yes !== 'here') return false;
  try {
    await api('PUT', '/api/agent/owner', { id: a.id }, a.pid ?? S.pid);
  } catch (e) {
    return showErr(e), false;
  }
  a.am = AM;
  return true;
}
export const listed = (mine: (a: Agent) => boolean, held: { has(id: string): boolean }, inTab: ((a: Agent) => unknown) | null) => (a: Agent) => mine(a) && (held.has(a.id) || !inTab?.(a));
export function shareDeck() {
  shareCells(sets('term').list.flatMap(({ id }) => (store.get(keyOf('term', id), {}).cells || []).filter(Boolean)));
}
