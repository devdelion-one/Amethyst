import { note } from './hitch.ts';
import { api, projectOf, S } from './model.ts';
import { place, placeLive } from './place.ts';
import { AM, amElse, quietly, showErr, uid } from './util.ts';
import { addClosed } from './agentlook.ts';
import type { Where } from './place.ts';
import type { AgentInfo } from './types.ts';

type Follow = { what: Record<string, unknown>; on: (ev: any) => void; again?: () => void; failed?: (why: string) => void; low?: () => boolean; pid: string; wid: string; sent: boolean; tries: number; retry: ReturnType<typeof setTimeout> | 0 };
export type Agent = AgentInfo;

const OLD = 'The Amethyst server on this PC is older than this page. Close Amethyst and start it again.';
const RETRY_BASE = 1000, RETRY_MAX = 30000, LOW_MAX = 2;
const shared = typeof SharedWorker === 'function';
let c = uid();
const follows = new Map<string, Follow>();
let src: MessagePort | EventSource | null = null, open = false, down = false, lastRx = 0;
let reconnect: ReturnType<typeof setTimeout> | 0 = 0, downTries = 0;
let lowQueue: string[] = [], lowLive = 0, gen = 0;

function clearLow() {
  lowQueue = [];
  lowLive = 0;
}
function paused() {
  open = false;
  gen++;
  clearLow();
  for (const x of follows.values()) {
    clearTimeout(x.retry || undefined);
    x.retry = 0;
  }
}
function pumpLow() {
  const g = gen;
  while (open && lowLive < LOW_MAX && lowQueue.length) {
    const f = lowQueue.shift()!;
    const x = follows.get(f);
    if (!x) continue;
    lowLive++;
    send(f, x).finally(() => {
      if (g !== gen) return;
      lowLive = Math.max(0, lowLive - 1);
      pumpLow();
    });
  }
}
function send(f: string, x: Follow) {
  clearTimeout(x.retry || undefined);
  x.retry = 0;
  if (x.sent) x.again?.();
  x.sent = true;
  if (shared) (src as MessagePort).postMessage({ t: 'follow', f, wid: x.wid });
  return api('POST', '/api/stream', { c, f, ...x.what }, x.pid, x.wid).then(
    () => {
      x.tries = 0;
    },
    (e) => {
      if (follows.get(f) !== x) return;
      const old = /no such endpoint/i.test(e?.message);
      if (/no such stream/i.test(e?.message)) {
        x.failed?.(e?.message || String(e));
        if (!open) return;
        const stale = c;
        paused();
        if (shared && src) (src as MessagePort).postMessage({ t: 'reopen', c: stale });
        else resyncStream(true);
        return;
      }
      x.failed?.(old ? OLD : e?.message || String(e));
      if (old || !open) return;
      const ms = Math.min(RETRY_BASE * 2 ** x.tries++, RETRY_MAX);
      x.retry = setTimeout(() => {
        x.retry = 0;
        if (follows.get(f) === x && open) send(f, x);
      }, ms);
    },
  );
}
function opened(id: string) {
  c = id;
  open = true;
  down = false;
  downTries = 0;
  clearTimeout(reconnect || undefined);
  reconnect = 0;
  gen++;
  clearLow();
  for (const [f, x] of follows) {
    x.tries = 0;
    if (x.low?.()) lowQueue.push(f);
    else send(f, x);
  }
  pumpLow();
}
function got(f: string, e: unknown, size: number, t = performance.now()) {
  const x = follows.get(f);
  x?.on(e);
  if (x) note(Object.keys(x.what)[0], size, performance.now() - t);
}
function lost() {
  paused();
  down = true;
  if (!shared) src = null;
  for (const x of follows.values()) x.failed?.(OLD);
  if (!follows.size || reconnect) return;
  const ms = Math.min(RETRY_BASE * 2 ** downTries++, RETRY_MAX);
  reconnect = setTimeout(() => {
    reconnect = 0;
    if (!follows.size || open) return;
    if (shared && src) (src as MessagePort).postMessage({ t: 'join' });
    else if (!src) connect();
  }, ms);
}
function connect() {
  if (shared) {
    src = new SharedWorker('/base/streamworker.ts', { name: 'pm-stream' }).port;
    src.onmessage = ({ data: d }) => (d.t === 'e' ? got(d.f, d.e, d.n) : d.t === 'open' ? opened(d.c) : d.t === 'down' ? paused() : d.t === 'failed' && lost());
    src.postMessage({ t: 'join' });
    return;
  }
  const es = (src = new EventSource('/api/stream?c=' + c));
  es.onopen = () => {
    lastRx = Date.now();
    opened(c);
  };
  es.onmessage = (m) => {
    lastRx = Date.now();
    const t = performance.now(), { f, e } = JSON.parse(m.data);
    got(f, e, m.data.length, t);
  };
  es.addEventListener('ping', () => {
    lastRx = Date.now();
  });
  es.onerror = () => {
    paused();
    if (es.readyState === EventSource.CLOSED) lost();
  };
}

export function resyncStream(force = false) {
  if (shared || !follows.size) return;
  const es = src as EventSource | null;
  if (!force && es && es.readyState === EventSource.OPEN && Date.now() - lastRx < 20e3) return;
  paused();
  downTries = 0;
  clearTimeout(reconnect || undefined);
  reconnect = 0;
  if (es) es.close();
  src = null;
  connect();
}

if (!shared && typeof document === 'object') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') resyncStream();
  });
}

function bye() {
  if (!src) return;
  paused();
  clearTimeout(reconnect || undefined);
  reconnect = 0;
  if (shared) {
    try {
      (src as MessagePort).postMessage({ t: 'bye' });
    } catch {}
    return;
  }
  src.close();
  src = null;
}
addEventListener('pagehide', bye);
addEventListener('beforeunload', bye);
addEventListener('pageshow', (e) => {
  if (!e.persisted || !follows.size) return;
  if (shared) (src as MessagePort | null)?.postMessage({ t: 'join' });
  else if (!src) connect();
});

export function follow(what: Record<string, unknown>, on: (ev: any) => void, { again, failed, low, pid = '', wid = S.wid }: { again?: () => void; failed?: (why: string) => void; low?: () => boolean; pid?: string; wid?: string } = {}) {
  const f = uid(), x: Follow = { what, on, again, failed, low, pid, wid, sent: false, tries: 0, retry: 0 };
  follows.set(f, x);
  if (!src) connect();
  else if (open) {
    if (x.low?.()) {
      lowQueue.push(f);
      pumpLow();
    } else send(f, x);
  } else if (shared && down) {
    down = false;
    clearTimeout(reconnect || undefined);
    reconnect = 0;
    (src as MessagePort).postMessage({ t: 'join' });
  }
  const stop = () => {
    if (!follows.delete(f)) return;
    const qi = lowQueue.indexOf(f);
    if (qi >= 0) lowQueue.splice(qi, 1);
    clearTimeout(x.retry || undefined);
    x.retry = 0;
    if (!follows.size) {
      clearTimeout(reconnect || undefined);
      reconnect = 0;
    }
    if (shared) (src as MessagePort).postMessage({ t: 'stop', f });
    if (open && x.sent) quietly(api('POST', '/api/stream', { c, f, stop: true }, '', x.wid));
  };
  return Object.assign(stop, {
    boost() {
      const qi = lowQueue.indexOf(f);
      if (qi < 0) return;
      lowQueue.splice(qi, 1);
      if (open && follows.get(f) === x) send(f, x);
    },
  });
}

export const agents = { all: new Map<string, Agent>(), loaded: false, why: '' };
type Counts = { asks: number; working: number; done: number };
export function agentCounts(): Map<string, Counts> {
  const n = new Map<string, Counts>();
  for (const a of agents.all.values()) {
    const st = a.status === 'starting' ? 'working' : a.status;
    if ((st !== 'asks' && st !== 'done' && st !== 'working') || amElse(a)) continue;
    const c = n.get(a.pid) || { asks: 0, working: 0, done: 0 };
    c[st]++;
    n.set(a.pid, c);
  }
  return n;
}
const watchers = new Set<(o: { lineOnly: boolean }) => void>();
const changed = (lineOnly = false) => watchers.forEach((fn) => fn({ lineOnly }));
const lineOnly = (was: AgentInfo | undefined, now: AgentInfo) => {
  if (!was) return false;
  const keys = new Set([...Object.keys(was), ...Object.keys(now)] as (keyof AgentInfo)[]);
  keys.delete('line');
  keys.delete('at');
  return [...keys].every((k) => JSON.stringify(was[k]) === JSON.stringify(now[k]));
};
export function onAgents(fn: (o: { lineOnly: boolean }) => void) {
  watchers.add(fn);
  return () => watchers.delete(fn);
}
export const chatOfSession = (session: string): Agent | undefined => [...agents.all.values()].find((a) => a.kind === 'chat' && a.session === session && a.status !== 'ended');
export function knowAgent(a: Agent, quiet = false) {
  if (agents.all.has(a.id)) return;
  agents.all.set(a.id, a);
  if (quiet) queueMicrotask(() => changed());
  else changed();
}
export function forgetAgent(id: string) {
  if (!agents.all.delete(id)) return;
  changed();
}
export function setAgentReport(id: string, on: boolean) {
  const a = agents.all.get(id);
  if (a) a.report = on;
}
export function endAgent(id: string, { kind, stop, quiet = false, closed }: { kind: 'agent' | 'term'; stop?: (() => unknown) | null; quiet?: boolean; closed?: Agent | null }) {
  if (closed) addClosed(closed);
  if (stop) stop();
  else {
    const p = api('DELETE', `/api/${kind}?id=${encodeURIComponent(id)}`, {});
    if (quiet) quietly(p);
    else p.catch(showErr);
  }
  if (agents.all.delete(id)) queueMicrotask(() => changed());
}
export function whenAgent(id: string, ms: number): Promise<Agent | null> {
  const now = agents.all.get(id);
  if (now) return Promise.resolve(now);
  return new Promise((done) => {
    const end = (a: Agent | null) => (off(), clearTimeout(t), done(a));
    const off = onAgents(() => {
      const a = agents.all.get(id);
      if (a) end(a);
    });
    const t = setTimeout(() => end(null), ms);
  });
}
type Programs = { at: number; p: Promise<any>; v?: any; latest?: boolean };
let programs: Programs | null = null;
export function agentPrograms({ fresh = false, again = false, latest = false }: { fresh?: boolean; again?: boolean; latest?: boolean } = {}): Programs {
  if (!fresh && !again && (!latest || programs?.latest) && programs && Date.now() - programs.at < 15e3) return programs;
  const qs = [again && 'again=1', latest && 'latest=1'].filter(Boolean).join('&');
  const e: Programs = { at: Date.now(), p: api('GET', '/api/agents' + (qs ? '?' + qs : '')), v: programs?.v, latest };
  programs = e;
  e.p.then((v) => (e.v = v), () => programs === e && (programs = null));
  return e;
}
export function started({ id, kind, program, pid, title = '' }: { id: string; kind: string; program?: string; pid: string; title?: string }, where?: Where | null, quiet = false) {
  if (where) place(id, where);
  knowAgent({ id, kind, program, title, status: 'starting', line: '', at: Date.now(), pid, project: projectOf(pid)?.name || '', am: AM }, quiet);
}

let stopList: (() => void) | null = null, listOf: string | null = null;
placeLive(() => (listOf ? { wid: listOf, has: agents.loaded ? (id) => agents.all.has(id) : null } : null));
export function watchAgents(wid: string | null) {
  if (wid === listOf) return;
  stopList?.();
  stopList = null;
  listOf = wid;
  agents.all.clear();
  agents.loaded = false;
  agents.why = '';
  if (wid)
    stopList = follow(
      { agents: true },
      (ev) => {
        let only = false;
        if (ev.type === 'all') {
          agents.all.clear();
          for (const a of ev.agents) agents.all.set(a.id, a);
          agents.loaded = true;
        } else if (ev.type === 'agent') {
          if (ev.agent.status === 'ended' && !agents.all.has(ev.agent.id)) return;
          only = lineOnly(agents.all.get(ev.agent.id), ev.agent);
          agents.all.set(ev.agent.id, ev.agent);
        } else if (ev.type === 'gone') agents.all.delete(ev.id);
        changed(only);
      },
      {
        wid,
        again: () => (agents.loaded = false),
        failed: (why) => {
          agents.why = why;
          changed();
        },
      },
    );
  changed();
}
