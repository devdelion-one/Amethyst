import os from 'os';
import path from 'path';
import * as auth from './auth.ts';
import * as images from './images.ts';
import * as live from '../base/live.ts';
import { HttpError } from '../base/http.ts';
import { logErr, readJson } from '../base/util.ts';
import type { Chat, Core, Ev, Limit, Queued } from './chat.ts';

type Read = (c: Chat, acct: string | null) => Promise<Limit[] | null>;
type Message = { text: string; images: { path: string }[] };
type Post = (id: string, message: Message | null) => Promise<unknown>;
type Draft = { on?: unknown; text?: unknown; images?: unknown; mark?: unknown };
export interface Quota {
  resets: number;
  on: boolean;
  who: string;
  acct: string | null;
  next: number;
  text: string;
  images: { path: string }[];
  mark: string;
  typed: number;
  sending?: boolean;
}

const TICK = 5e3, TYPING = 5e3, RETRY = 60e3, TEXT_MAX = 100000;
const checking = new Set<string>();
const armedAll = new Set<number>();
let k: Core, read: Record<string, Read> = {}, post: Post;
const wire = (kit: Core) => void (k = kit);
function init(o: { read: Record<string, Read>; post: Post }) {
  ({ read, post } = o);
  setInterval(tick, TICK).unref();
}

const now = (id: string) => [...k.chats()].find((c) => c.id === id && !c.ended) || null;
function who(c: Chat) {
  if (c.agent === 'claude') return `claude|${auth.readAuth().method || ''}|${auth.accountNow(auth.readAuth(), auth.amOf(c)).id}`;
  if (c.agent !== 'codex') return `${c.agent}|${k.agentOf(c.agent).keyNow?.() || ''}`;
  const codexEnv = k.agentOf('codex').env?.();
  const dir = codexEnv?.CODEX_HOME || process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  return `codex|${k.agentOf('codex').keyNow?.() || ''}|${readJson(path.join(dir, 'auth.json'), null)?.tokens?.account_id || ''}`;
}
function moved(c: Chat) {
  if (c.agent === 'claude') return !!c.acct && c.acct !== auth.accountNow(auth.readAuth(), auth.amOf(c)).id;
  const keyNow = k.agentOf(c.agent).keyNow;
  return !!keyNow && c.key != null && c.key !== keyNow();
}

const words = (s: string): string[] => s.toLowerCase().match(/[a-z]{3,}/g) || [];
const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
function covers(c: Chat, label: string) {
  if (!label) return true;
  const model = (c.agent === 'codex' && c.codexModel) || live.get(c.id)?.model || '';
  return c.agent === 'antigravity' ? words(model).some((w) => words(label).includes(w)) : flat(model).includes(flat(label));
}
const bare = (s: string) => flat(s.replace(/\([^)]*\)/g, ''));
function agyModel(c: Chat): string {
  const o = k.setNow(c).configs?.find((x) => x.category === 'model');
  return o?.options?.flatMap((x: any) => x.options || x).find((x: any) => x.value === o.currentValue)?.name || (live.get(c.id)?.model || '').split(' · ')[0];
}
function listedFor(c: Chat, list: Limit[]) {
  if (c.agent !== 'antigravity') return null;
  const model = agyModel(c);
  for (const key of [flat, bare]) {
    const mine = key(model), found = mine ? list.filter((l) => l.models?.some((m) => key(m) === mine)) : [];
    if (found.length) return found;
  }
  return null;
}
const fullOf = (c: Chat, list: Limit[]) => (listedFor(c, list) || list.filter((l) => covers(c, l.label))).filter((l) => l.pct >= 100);
const lastReset = (list: Limit[]) => Math.max(0, ...list.map((l) => l.resets * 1000));
async function readNow(c: Chat, acct: string | null) {
  try {
    return await read[c.agent](c, acct);
  } catch (e) {
    logErr(`quota.read(${c.agent}:${c.id})`, e);
    return null;
  }
}

const stateNow = (c: Chat) => ({ type: 'quota' as const, resets: c.quota?.resets || 0, on: !!c.quota?.on, sent: c.quotaSent || '' });
function changed(c: Chat) {
  c.saved();
  k.emit(c, stateNow(c), { pass: true });
}
function clear(c: Chat) {
  if (!c.quota) return;
  c.quota = null;
  changed(c);
}

function hit(c: Chat) {
  if (!read[c.agent] || !c.kept || c.quiet || c.ended) return;
  c.held = true;
  if (moved(c)) return;
  seek(c, c.quotaAt || 0, c.acct || null, who(c)).catch((e) => logErr(`quota.hit(${c.id})`, e));
}
async function seek({ id }: Chat, said: number, acct: string | null, mine: string) {
  const list = await readNow(now(id)!, acct), c = now(id);
  if (!c?.held || who(c) !== mine) return;
  const resets = Math.max(said, lastReset(fullOf(c, list || [])));
  if (resets <= Date.now()) return clear(c);
  const auto = isArmedAll(auth.amOf(c));
  c.quota = c.quota ? { ...c.quota, resets, next: resets, on: c.quota.on || auto } : { resets, on: auto, who: mine, acct, next: resets, text: '', images: [], mark: '', typed: 0 };
  changed(c);
}
function began(c: Chat) {
  c.held = false;
  c.quotaAt = 0;
  if (c.quota?.sending) {
    c.quotaSent = c.quota.mark;
    armedAll.delete(auth.amOf(c));
  }
  clear(c);
}

function set(c: Chat, { on, text, images: pics, mark }: Draft) {
  const q = c.quota;
  if (!q && on === true) throw new HttpError(409, 'Your quota is already back: send the message now.');
  if (!q) return { on: false };
  const flipped = typeof on === 'boolean' && on !== q.on;
  if (flipped) q.on = on as boolean;
  if (q.on && typeof text === 'string') {
    q.text = text.trim().slice(0, TEXT_MAX);
    q.images = (Array.isArray(pics) ? pics : []).filter((p) => typeof p?.path === 'string').map((p) => ({ path: p.path }));
    q.mark = typeof mark === 'string' ? mark.slice(0, 40) : '';
    if (!flipped) q.typed = Date.now();
  }
  if (!q.on) Object.assign(q, { text: '', images: [], mark: '' });
  if (flipped) changed(c);
  else c.saved();
  return { on: q.on };
}
const isArmedAll = (am = 1) => armedAll.has(am);
function armAll(on: boolean, am = 1) {
  if (!on) {
    allOff(am);
    return { on: false };
  }
  armedAll.add(am);
  if (k) for (const c of k.chats()) if (!c.ended && c.quota && !c.quota.on && auth.amOf(c) === am) set(c, { on: true });
  return { on: true };
}
function allOff(am: number) {
  armedAll.delete(am);
  if (!k) return;
  for (const c of k.chats()) if (c.quota?.on && auth.amOf(c) === am) set(c, { on: false });
}

const ready = (c: Chat, q: Quota) => c.quota === q && q.on && !q.sending && !c.busy && !c.asks.size && !c.homing && !c.rousing && !c.shrinking && Date.now() >= Math.max(q.next, q.typed + TYPING);
function tick() {
  for (const c of k.chats()) {
    const q = c.quota;
    if (!q || c.ended || checking.has(c.id)) continue;
    if (q.who !== who(c) || (!q.on && Date.now() >= q.resets)) clear(c);
    else if (ready(c, q)) {
      checking.add(c.id);
      check(c, q).catch((e) => logErr(`quota.check(${c.id})`, e)).finally(() => checking.delete(c.id));
    }
  }
}
async function check(was: Chat, q: Quota) {
  const list = await readNow(was, q.acct), c = now(was.id);
  if (!c || !ready(c, q)) return;
  if (q.who !== who(c)) return clear(c);
  const full = list && fullOf(c, list);
  if (!full || full.length) {
    const later = lastReset(full || []);
    if (later > Date.now()) q.resets = q.next = later;
    else q.next = Date.now() + RETRY;
    return changed(c);
  }
  q.sending = true;
  try {
    await post(c.id, q.text || q.images.length ? { text: q.text, images: q.images } : c.queue.length ? null : { text: 'Continue', images: [] });
    armedAll.delete(auth.amOf(c));
  } catch (e) {
    const at = now(c.id);
    if (!at || at.quota !== q) return;
    q.sending = false;
    set(at, { on: false });
    k.emit(at, { type: 'update', update: { sessionUpdate: 'notice', severity: 'error', title: `Your quota is back, but your message couldn't be sent: ${k.whyOf(e)}` } });
  }
}

const pathsOf = (m: Queued) => m.images.map((i) => ({ path: i.path }));
const kept = (c: Chat) => ({
  ...(c.quota ? { quota: { ...c.quota, sending: undefined } } : {}),
  ...(c.quotaSent ? { quotaSent: c.quotaSent } : {}),
  ...(c.held && c.queue.length ? { queue: c.queue.map((m) => ({ ...m, images: pathsOf(m) })) } : {}),
});
function restore(c: Chat, e: any) {
  if (e.quota?.resets && typeof e.quota.who === 'string') c.quota = { ...e.quota, images: e.quota.images || [] };
  if (typeof e.quotaSent === 'string') c.quotaSent = e.quotaSent;
  for (const m of Array.isArray(e.queue) ? e.queue : []) {
    try {
      c.queue.push({ ...m, images: images.saveImages(c, m.images) });
    } catch (err) {
      logErr(`quota.restore(${c.id})`, err);
    }
  }
  c.held = !!c.quota || !!c.queue.length;
}
const queuedEvents = (c: Chat): Ev[] => c.queue.map((m) => ({ type: 'queued', qid: m.qid, text: m.text, images: pathsOf(m), ...(m.from ? { from: m.from } : {}), at: Date.now() }));

export { wire, init, hit, began, set, clear, allOff, armAll, isArmedAll, tick, stateNow, kept, restore, queuedEvents };
