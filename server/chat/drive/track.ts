import fs from 'fs';
import path from 'path';
import * as live from '../../base/live.ts';
import { within } from '../../base/paths.ts';
import { network } from '../../base/open.ts';
import * as agents from '../agents.ts';
import { nowJob, promptJob, unqueueJob } from '../routes.ts';
import { HttpError } from '../../base/http.ts';
import { logErr } from '../../base/util.ts';
import { ago, byUser, cfg, chatOf, codeOf, mayAnswer, quote } from './caller.ts';
import { askOut, optionsLine, permissionLike, setOption } from './answer.ts';
import { asksIn, heldQids, heldText } from './modes.ts';
import type { Live } from '../../base/live.ts';
import type { Chat } from '../agents.ts';
import type { Caller } from './caller.ts';
import { CHAT_IMAGES, isImage, mimeOf } from '../../base/mime.ts';

type State = 'queued' | 'working' | 'asks' | 'done' | 'ended';
type Tool = 'chat' | 'agent';
interface Sent {
  qid: string;
  by: string;
  worker: string;
  at: number;
  tell: boolean;
  tool: Tool;
  state: State;
  reason?: string;
  seen: boolean;
  told: boolean;
  askTold?: string;
  notice?: string;
}
type Told = { s: Sent; ask: string | null };
interface Waiter {
  by: string;
  ids: string[];
  qid: string | null;
  asks: boolean;
  may: boolean;
  done: (r: Result) => void;
}
type Result = { status: string; text: string; [k: string]: unknown };

const MAX_TURN = 50;
const TELL_AFTER = 1500;
const MAX_SENT = 2000;

const isGone = (e: unknown) => {
  const st = (e as HttpError)?.status;
  return st === 404 || st === 410;
};
const isEnded = (id: string, endedId?: string) => {
  if (endedId && id === endedId) return true;
  const a = live.get(id) as Live | undefined;
  return !a || a.status === 'ended';
};

const sent = new Map<string, Sent>();
const current = new Map<string, string>();
export const started = new Map<string, string>();
const turnSends = new Map<string, number>();
let nameless: number[] = [];
const wantWt = new Set<string>();
const reported = new Map<string, string>();
const waiters = new Set<Waiter>();
const tells = new Map<string, ReturnType<typeof setTimeout>>();
const notices = new Map<string, { by: string; told: Told[] }>();

export function seeEvent(c: Chat, ev: any) {
  const t = ev.type;
  if (t === 'you') {
    const last = c.behind?.resting ? sent.get(current.get(c.id) || '') : null;
    if (last && last.qid !== ev.qid) Object.assign(last, { state: 'done', reason: 'end_turn' }), changed(last);
    drop(ev.qid);
    turnSends.delete(c.id);
    if (ev.qid) current.set(c.id, ev.qid);
    const s = sent.get(ev.qid);
    if (s) s.state = 'working';
  } else if (t === 'ask') {
    const s = sent.get(current.get(c.id) || '');
    if (s && s.state === 'working') (s.state = 'asks'), changed(s);
  } else if (t === 'answered') {
    const s = sent.get(current.get(c.id) || '');
    if (s && s.state === 'asks' && !c.asks.size) s.state = 'working';
  } else if (t === 'turn' && ev.behind) return;
  else if (t === 'turn' || t === 'rest') {
    const s = sent.get(current.get(c.id) || '');
    current.delete(c.id);
    if (s) Object.assign(s, { state: 'done', reason: ev.stopReason || 'end_turn' }), changed(s);
  } else if (t === 'unqueued') {
    for (const q of ev.qids || []) drop(q);
    for (const q of ev.qids || []) {
      const s = sent.get(q);
      if (s && s.state === 'queued') Object.assign(s, { state: 'done', reason: 'unsent' }), changed(s);
    }
  } else if (t === 'end') {
    current.delete(c.id);
    turnSends.delete(c.id);
    wantWt.delete(c.id);
    const tmr = tells.get(c.id);
    if (tmr) {
      clearTimeout(tmr);
      tells.delete(c.id);
    }
    for (const s of sent.values()) if (s.worker === c.id && s.state !== 'done' && s.state !== 'ended') heldQids.delete(s.qid), Object.assign(s, { state: 'ended', reason: ev.why || 'ended' }), changed(s);
  } else return;
  poke();
  recheck();
  if (t === 'end') pruneEnded(c.id);
}

export function pruneEnded(endedId?: string) {
  for (const [qid, s] of sent) {
    if (s.state !== 'done' && s.state !== 'ended') continue;
    const workerGone = isEnded(s.worker, endedId);
    if (!workerGone) continue;
    if (s.by === 'cli' ? s.seen : isEnded(s.by, endedId)) sent.delete(qid);
  }
  if (sent.size > MAX_SENT) {
    for (const [qid, s] of sent) {
      if (sent.size <= MAX_SENT) break;
      if (s.state === 'done' || s.state === 'ended') sent.delete(qid);
    }
  }
  for (const k of reported.keys()) {
    const sep = k.indexOf(':');
    const by = k.slice(0, sep), worker = k.slice(sep + 1);
    if (isEnded(worker, endedId) && (by === 'cli' || isEnded(by, endedId))) reported.delete(k);
  }
  for (const [chatId, by] of started) {
    if (!isEnded(chatId, endedId)) continue;
    if (by === 'cli' ? !live.get(chatId) : isEnded(by, endedId)) started.delete(chatId);
  }
}

export const trackSizes = () => ({ sent: sent.size, reported: reported.size, started: started.size });


const waitingFor = (by: string, worker: string) => [...waiters].some((w) => w.by === by && w.ids.includes(worker));

function changed(s: Sent) {
  if (s.by === 'cli' || !s.tell || s.seen || waitingFor(s.by, s.worker) || (s.tool === 'agent' && s.state === 'asks')) return;
  if (s.state === 'asks' ? s.askTold === askNow(s.worker) : s.told) return;
  clearTimeout(tells.get(s.by));
  tells.set(s.by, setTimeout(() => tellNow(s.by), TELL_AFTER));
}

const askNow = (id: string) => String((live.get(id) as Live | undefined)?.ask?.id ?? '');

function lineOf(s: Sent) {
  const a = live.get(s.worker) as Live | undefined, code = codeOf(s.worker), took = ago(s.at), read = s.tool === 'agent' ? `amethyst agent wait ${code}` : `amethyst chat read ${code}`;
  if (s.state === 'asks') {
    const k = a?.ask;
    return `${code} asks${k ? `: ${quote(k.form?.message || `${k.q} ${k.what}`, 160)}` : ''}. See it with amethyst chat asks ${code}; answer with amethyst chat answer${cfg.settings().asks ? '' : " (permission asks are the user's)"}.`;
  }
  if (s.state === 'ended') return `${code} ended (${s.reason || 'closed'}) before it answered.`;
  if (s.reason === 'cancelled') return `${code} was stopped (${took}).`;
  if (s.reason === 'refused') return `${code} didn't take your message: the user didn't allow it.`;
  if (s.reason === 'unsent') return `${code} didn't take your message: it was taken back from its queue.`;
  if (s.reason === 'error') return `${code} failed (${took}): ${s.tool === 'agent' ? `${read} gives what it said` : `read what it said with ${read}`}.`;
  return `${code} finished (${took}): ${s.tool === 'agent' ? `${read} gives its answer` : `read it with ${read}`}.`;
}

function tellNow(by: string) {
  tells.delete(by);
  const to = live.get(by);
  if (!to || to.status === 'ended') return;
  const due = [...sent.values()].filter((s) => s.by === by && s.tell && !s.seen && !waitingFor(by, s.worker) && (s.state === 'asks' ? s.askTold !== askNow(s.worker) : (s.state === 'done' || s.state === 'ended') && !s.told));
  if (!due.length) return;
  const prev = due.map((s) => ({ s, told: s.told, askTold: s.askTold }));
  for (const s of due) {
    if (s.state === 'asks') s.askTold = askNow(s.worker);
    else s.told = true;
  }
  const told = due.map((s) => ({ s, ask: s.state === 'asks' ? s.askTold! : null }));
  promptJob({ id: by, prompt: due.map(lineOf).join('\n'), from: 'amethyst' })
    .then((r) => {
      if (!r?.queued) return;
      notices.set(r.qid, { by, told });
      for (const s of due) s.notice = r.qid;
      recheck();
    })
    .catch((e) => {
      for (const p of prev) {
        p.s.told = p.told;
        if (p.askTold === undefined) delete p.s.askTold;
        else p.s.askTold = p.askTold;
      }
      if (!isGone(e)) logErr(`track.tell(${by})`, e);
    });
}

function drop(qid: string) {
  const n = qid ? notices.get(qid) : undefined;
  if (!n) return;
  notices.delete(qid);
  for (const { s } of n.told) if (s.notice === qid) delete s.notice;
}

const stale = ({ s, ask }: Told) => s.seen || (ask != null && (s.state !== 'asks' || askNow(s.worker) !== ask));

function recheck() {
  for (const [qid, n] of [...notices]) {
    if (!n.told.some(stale)) continue;
    drop(qid);
    if (!agents.chatFor(n.by, false)?.queue.some((m) => m.qid === qid)) continue;
    unqueueJob(n.by, qid).catch((e) => {
      if (!isGone(e)) logErr(`track.unqueue(${n.by})`, e);
    });
    for (const t of n.told) {
      if (stale(t)) continue;
      if (t.ask != null) delete t.s.askTold;
      else t.s.told = false;
      changed(t.s);
    }
  }
}

function readyOf(w: Waiter, id: string) {
  const a = live.get(id) as Live | undefined;
  const mine = [...sent.values()].filter((s) => s.by === w.by && s.worker === id && !s.seen && (!s.told || s.qid === w.qid) && (!w.qid || s.qid === w.qid));
  const seenAsk = reported.get(`${w.by}:${id}`);
  const asks = w.asks && a?.status === 'asks' && a.ask && String(a.ask.id) !== seenAsk;
  if (mine.length || w.qid) {
    const s = mine.find((x) => x.state === 'done' || x.state === 'ended');
    if (s) return { s, a };
    if (mine.some((x) => x.state === 'asks') && asks) return { asks: true, a };
    if (!mine.length) return { gone: true, a };
    return null;
  }
  if (!a) return { a };
  if (asks) return { asks: true, a };
  if (a.status === 'working' || a.status === 'starting') return null;
  return { a };
}

function result(w: Waiter, id: string, r: NonNullable<ReturnType<typeof readyOf>>) {
  const code = codeOf(id), a = r.a, base = { chat: code, id, title: a?.title || '' };
  if ('s' in r && r.s) {
    r.s.seen = true;
    recheck();
    const status = r.s.state === 'ended' ? 'ended' : r.s.reason === 'cancelled' ? 'stopped' : r.s.reason === 'error' ? 'failed' : r.s.reason === 'unsent' ? 'unsent' : r.s.reason === 'refused' ? 'refused' : 'done';
    return { ...base, status, qid: r.s.qid, took: ago(r.s.at), text: lineOf(r.s) };
  }
  if ('asks' in r && a?.ask) {
    reported.set(`${w.by}:${id}`, String(a.ask.id));
    const c = agents.chatFor(id, false);
    return { ...base, status: 'asks', ask: askOut(c, a.ask), text: `${code} asks: ${quote(a.ask.form?.message || `${a.ask.q} ${a.ask.what}`, 300)}\nOptions: ${optionsLine(a.ask)}\nAnswer with amethyst chat answer ${code} <option>${permissionLike(c, a.ask) && !w.may ? " (this one is a permission ask: the user must answer it)" : ''}.` };
  }
  if ('gone' in r) return { ...base, status: a?.status || 'ended', text: `${code}: there is no message of yours to wait for${w.qid ? ` with qid ${w.qid}` : ''}; it is ${a?.status || 'ended'}.` };
  const st = a?.status || 'ended';
  markRead(w.by, id, null, true);
  return { ...base, status: st, text: `${code} is ${st === 'done' ? 'done' : st}${a ? ` (since ${ago(a.at)})` : ''}.` };
}

function poke() {
  for (const w of [...waiters]) {
    for (const id of w.ids) {
      const r = readyOf(w, id);
      if (r) {
        waiters.delete(w);
        w.done(result(w, id, r));
        break;
      }
    }
  }
}

type AttachGuard = { roots?: string[] };

export async function attachOf(list: unknown, base: string, guard?: AttachGuard) {
  const images: { name: string; mimeType: string; data: string }[] = [], refs: string[] = [];
  const entries = (Array.isArray(list) ? list : list ? [list] : []).map(String);
  if (!entries.length) return { images, refs };
  if (network(base)) throw new HttpError(400, 'network paths are not attached');
  const resolved = entries.map((p) => {
    if (network(p)) throw new HttpError(400, 'network paths are not attached');
    const abs = path.resolve(base, p);
    if (network(abs)) throw new HttpError(400, 'network paths are not attached');
    return abs;
  });
  const rawRoots = guard?.roots ? guard.roots.filter(Boolean).map((r) => path.resolve(r)) : null;
  const roots = rawRoots ? await Promise.all(rawRoots.map((r) => fs.promises.realpath(r).catch(() => r))) : null;
  for (const abs of resolved) {
    let file = abs;
    if (roots) {
      const real = await fs.promises.realpath(abs).catch(() => null);
      if (!real) {
        if (!roots.some((r) => within(abs, r)) && !rawRoots!.some((r) => within(abs, r))) {
          throw new HttpError(400, 'only files inside the project can be attached');
        }
        throw new HttpError(404, `not a file: ${abs}`);
      }
      if (!roots.some((r) => within(real, r))) throw new HttpError(400, 'only files inside the project can be attached');
      file = real;
    }
    const st = await fs.promises.stat(file).catch(() => null);
    if (!st?.isFile()) throw new HttpError(404, `not a file: ${abs}`);
    const mime = isImage(file, CHAT_IMAGES) && mimeOf(file);
    if (mime) images.push({ name: path.basename(file), mimeType: mime, data: (await fs.promises.readFile(file)).toString('base64') });
    else refs.push('@' + (/\s/.test(abs) ? `"${abs}"` : abs));
  }
  return { images, refs };
}

type Start = { who: Caller; agent: string; root: string; pid: string; R: unknown; am: number; q?: URLSearchParams; by?: string | null; worktree?: boolean; model?: unknown; mode?: unknown; effort?: unknown; under?: string };

export async function startChat(o: Start) {
  const agent = o.agent || 'claude';
  const caller = !o.mode && !o.under && o.who && mayAnswer(o.who) ? agents.chatFor(o.who.id, false) : null;
  const inherited = caller && agents.agentOf(caller.agent)?.bypass.includes(caller.mode() || '') ? agents.agentOf(agent)?.bypass[0] : undefined;
  const mode = o.mode ?? inherited;
  const r = await agents.openChat({ agent, ...(o.under ? { under: o.under } : {}), ...(mode ? { mode: String(mode) } : {}) }, o.root, o.pid, o.am);
  if (o.by) started.set(r.id, o.by);
  if (o.worktree === true) wantWt.add(r.id);
  const c = agents.chatFor(r.id);
  const notes: string[] = [];
  const want = [['model', o.model], ['effort', o.effort], ['mode', mode && c?.mode() !== String(mode) ? mode : undefined]] as const;
  if (c?.woken && want.some(([, v]) => v)) await c.woken.catch(() => {});
  for (const [k, v] of want) {
    if (!v || !c) continue;
    try {
      notes.push((await setOption(c, k, String(v), o.who)).text);
    } catch (e) {
      notes.push(`${k} not set: ${(e as Error).message}`);
    }
  }
  return { id: r.id as string, name: r.name as string, notes };
}

type Picture = { name: string; mimeType: string; data: string } | { path: string };
type Send = { who: Caller; a: Live; text: string; attach?: unknown; images?: Picture[]; base: string; root?: string; worktree?: boolean; now?: boolean; tell?: boolean; by: string; tool?: Tool; free?: Free };
type Free = { name: string; pick: (free: boolean) => Promise<unknown>; refused: () => void };

export async function sendTo(o: Send) {
  const { who, a } = o, code = codeOf(a.id);
  if (who && a.id === who.id) throw new HttpError(400, "a chat can't send to itself");
  if (!o.text && !o.attach && !o.images?.length) throw new HttpError(400, 'nothing to send: give the text');
  if (!mayAnswer(who)) heldText(o.text);
  if (who) {
    const n = (turnSends.get(who.id) || 0) + 1;
    if (n > MAX_TURN) throw new HttpError(429, `that is ${MAX_TURN} messages in this turn, the most one turn sends: end the turn (or ask the user) before sending more`);
    turnSends.set(who.id, n);
  } else if (!byUser(who)) {
    const now = Date.now();
    nameless = nameless.filter((at) => now - at < 60_000);
    if (nameless.length >= MAX_TURN) throw new HttpError(429, `that is ${MAX_TURN} messages in a minute from outside a chat, the most allowed: wait a minute before sending more`);
    nameless.push(now);
  }
  if (a.status === 'ended') throw new HttpError(410, `${code} has ended`);
  const roots = byUser(who) ? undefined : [o.root || who?.root || '', who ? (live.get(who.id) as Live | undefined)?.wt || '' : ''].filter(Boolean);
  const { images, refs } = await attachOf(o.attach, o.base, roots ? { roots } : undefined);
  const prompt = [o.text, ...refs].filter(Boolean).join(' ');
  const all = [...images, ...(o.images || [])], worktree = o.worktree === true || wantWt.has(a.id);
  wantWt.delete(a.id);
  if (o.free || (!mayAnswer(who) && !(await asksNow(a.id)))) return hold(o, a, prompt, all, worktree);
  return deliver(o, a, prompt, all, worktree);
}

async function asksNow(id: string) {
  const c = agents.chatFor(id, false);
  if (!c) return true;
  if (!c.mode() && c.woken) await c.woken.catch(() => {});
  return asksIn(c.agent, c.mode());
}

type Pics = unknown[];

async function deliver(o: Send, a: Live, prompt: string, images: Pics, worktree: boolean, qid?: string) {
  const code = codeOf(a.id);
  const r = await promptJob({ id: a.id, prompt, images, worktree, ...(o.by ? { from: o.by } : {}), ...(qid ? { qid } : {}) });
  const st: State = current.get(a.id) === r.qid ? 'working' : 'queued';
  const s = sent.get(r.qid);
  if (s) s.state = s.state === 'queued' ? st : s.state;
  else sent.set(r.qid, { qid: r.qid, by: o.by || 'cli', worker: a.id, at: Date.now(), tell: o.tell !== false, tool: o.tool || 'chat', state: st, seen: false, told: false });
  const free = r.queued && !agents.chatFor(a.id, false)?.busy;
  if (o.now === true && r.queued && !free) await nowJob(a.id, r.qid).catch((e) => logErr(`track.now(${a.id})`, e));
  const how = free ? `queued: ${code} is out of quota, it takes it when its quota is back` : r.queued && current.get(a.id) !== r.qid ? `queued: ${code} is busy, it takes it when its turn ends` : `${code} works on it now`;
  return { qid: r.qid as string, queued: !!r.queued, held: false, how };
}

function hold(o: Send, a: Live, prompt: string, images: Pics, worktree: boolean) {
  const c = chatOf(a), code = codeOf(a.id), qid = Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  const sender = o.who ? codeOf(o.who.id) : 'An agent outside Amethyst';
  const s: Sent = { qid, by: o.by || 'cli', worker: a.id, at: Date.now(), tell: o.tell !== false, tool: o.tool || 'chat', state: 'queued', seen: false, told: false };
  sent.set(qid, s);
  heldQids.add(qid);
  const ask = `held-${qid}`;
  const refuse = (reason: string) => {
    heldQids.delete(qid);
    if (s.state !== 'queued') return;
    Object.assign(s, { state: 'done', reason });
    changed(s);
    poke();
    o.free?.refused();
  };
  const go = () => {
    heldQids.delete(qid);
    return deliver(o, a, prompt, images, worktree, qid).then(() => poke(), () => refuse('error'));
  };
  if (o.free) {
    const { name, pick } = o.free;
    agents.addAsk(c, ask, { user: true, toolCall: { toolCallId: ask, title: `Run in ${name}?`, rawInput: { command: prompt, description: `Run in ${name}? It can run commands and edit files without asking you.` } }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'ask', name: 'Ask each time', kind: 'reject_once' }] }, (optionId) => {
      if (optionId !== 'allow' && optionId !== 'ask') return refuse('refused');
      pick(optionId === 'allow').then(go, (e) => {
        logErr(`track.mode(${a.id})`, e);
        refuse('error');
      });
    });
    return { qid, queued: true, held: true, how: `the user is asked whether ${code} may work without asking first` };
  }
  agents.addAsk(c, ask, { toolCall: { toolCallId: ask, title: `${sender} sends you work`, rawInput: { command: prompt || '(pictures)', description: `${sender} sends you work. ${code} works without asking, so it waits for your OK.` } }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: "Don't allow", kind: 'reject_once' }] }, (optionId) => {
    if (optionId !== 'allow') return refuse('refused');
    go();
  });
  return { qid, queued: true, held: true, how: `${code} works without asking, so the user is asked to allow your message first` };
}

type Wait = { who: Caller; by: string; ids: string[]; qid?: string | null; secs: number; asks?: boolean; again: string; gone?: AbortSignal };

export function waitFor(o: Wait): Promise<Result> {
  const { by, ids } = o;
  return new Promise((done) => {
    const w: Waiter = { by, ids, qid: o.qid || null, asks: o.asks !== false, may: mayAnswer(o.who), done: () => {} };
    const giveUp = () => {
      if (!waiters.delete(w)) return;
      clearTimeout(timer);
      o.gone?.removeEventListener('abort', giveUp);
      const still = ids.map((id) => live.get(id) as Live | undefined).filter((x): x is Live => !!x && (x.status === 'working' || x.status === 'starting'));
      done({ status: 'waiting', working: still.map((x) => ({ chat: codeOf(x.id), id: x.id, since: x.at })), text: `still working: ${still.map((x) => `${codeOf(x.id)} (${ago(x.at)})`).join(', ') || 'none'}. Call ${o.again} again to keep waiting.` });
      for (const x of sent.values()) if (x.by === by && ids.includes(x.worker)) changed(x);
    };
    const timer = setTimeout(giveUp, o.secs * 1000);
    w.done = (r) => {
      clearTimeout(timer);
      o.gone?.removeEventListener('abort', giveUp);
      done(r);
    };
    if (o.gone?.aborted) return void (waiters.add(w), giveUp());
    o.gone?.addEventListener('abort', giveUp);
    for (const id of ids) {
      const r = readyOf(w, id);
      if (r) return w.done(result(w, id, r));
    }
    waiters.add(w);
  });
}

export function markRead(by: string, worker: string, qid: string | null, all: boolean) {
  for (const s of sent.values()) if (s.by === by && s.worker === worker && (s.qid === qid || (all && (s.state === 'done' || s.state === 'ended')))) s.seen = true;
  recheck();
}
