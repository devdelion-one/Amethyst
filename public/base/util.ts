import { plural } from './words.ts';
import { AGENTS, agentOf, isAgentTab, tabAgent } from './agents.ts';

export const $ = <T extends Element | null = HTMLElement>(s: string): NoInfer<T> => document.querySelector(s) as T;
export const parentOf = (p: string): string => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
export const baseName = (p: string): string => p.split(/[\\/]/).pop() || '';
export const folderName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() || '';
const SERVER_OS = typeof document === 'object' ? document.documentElement.dataset.os : undefined;
const WINOS = !SERVER_OS || SERVER_OS === 'win32';
export const caseKey = (p: string): string => (WINOS ? p.toLowerCase() : p);
export const sepOf = (p: string): string => (p.includes('\\') ? '\\' : '/');
export const joinPath = (dir: string, rel: string): string => dir.replace(/[\\/]+$/, '') + sepOf(dir) + rel;

export const fileUrl = (abs: string): string => 'file:///' + abs.replace(/\\/g, '/').replace(/^\//, '').split('/').map(encodeURIComponent).join('/').replace('%3A', ':');

export const uid = () => Math.random().toString(36).slice(2, 10);
export const inText = (a = document.activeElement as HTMLElement) => /^(INPUT|TEXTAREA|SELECT)$/.test(a?.tagName) || !!a?.isContentEditable || !!a?.closest?.('.xterm');

export const byTitle = (a: { title: string }, b: { title: string }): number => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
export const AM = Math.max(1, Math.floor(Number(typeof location === 'object' ? new URLSearchParams(location.search).get('am') : 0)) || 1);
export const placeKey = (wid: string, pid: string) => `${AM}|${wid}|${pid}`;
export const addrPlace = () => {
  const q = new URLSearchParams(location.search);
  return { wid: q.get('w') ?? '', pid: q.get('p') ?? '' };
};
export const amKey = AM > 1 ? '@' + AM : '';
export const amTag = AM > 1 ? `#${AM} ` : '';
export const amElse = (a: { kind?: string; am?: number } | null | undefined): number => (a?.kind === 'chat' && (a.am || 1) !== AM ? a.am || 1 : 0);
const parsed = new Map<string, { raw: string | null; value: any }>();
type Watcher = { key: string | RegExp; fn: (raw: string | null, key: string) => void };
const watchers = new Set<Watcher>();
let watching = false;
function onStorage(e: StorageEvent) {
  if (!e.key?.startsWith('mind.')) return;
  const k = e.key.slice(5);
  for (const w of [...watchers]) {
    if (typeof w.key === 'string' ? w.key !== k : !w.key.test(k)) continue;
    try {
      w.fn(e.newValue, k);
    } catch (err) {
      reportError(err);
    }
  }
}
export const store = {
  get(k: string, d?: any): any {
    try {
      const raw = localStorage.getItem('mind.' + k), was = parsed.get(k);
      if (was && was.raw === raw) return was.value ?? d;
      const value = JSON.parse(raw as string);
      parsed.set(k, { raw, value });
      return value ?? d;
    } catch {
      return d;
    }
  },
  set(k: string, v: unknown) {
    try {
      localStorage.setItem('mind.' + k, JSON.stringify(v));
    } catch {}
  },
  del(k: string) {
    try {
      localStorage.removeItem('mind.' + k);
    } catch {}
  },
  text(k: string): string | null {
    try {
      return localStorage.getItem('mind.' + k);
    } catch {
      return null;
    }
  },
  setText(k: string, v: string) {
    try {
      localStorage.setItem('mind.' + k, v);
    } catch {}
  },
  watch(key: string | RegExp, fn: (raw: string | null, key: string) => void): () => void {
    const w = { key, fn };
    watchers.add(w);
    if (!watching) (watching = true), addEventListener('storage', onStorage);
    return () => void watchers.delete(w);
  },
  keys(): string[] {
    try {
      return Object.keys(localStorage).filter((k) => k.startsWith('mind.')).map((k) => k.slice(5));
    } catch {
      return [];
    }
  },
};

export interface Channel<T> {
  send: (msg: T) => void;
  on: (fn: (msg: T) => void) => () => void;
  close: () => void;
}
export function channel<T = unknown>(name: string): Channel<T> {
  const listeners = new Set<(msg: T) => void>();
  const bc = typeof BroadcastChannel === 'function' ? new BroadcastChannel('pm-' + name) : null;
  if (bc) {
    bc.onmessage = (e: MessageEvent<T>) => {
      for (const fn of [...listeners]) {
        try {
          fn(e.data);
        } catch (err) {
          reportError(err);
        }
      }
    };
  }
  return {
    send(msg: T) {
      try {
        bc?.postMessage(msg);
      } catch {}
    },
    on(fn: (msg: T) => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    close() {
      listeners.clear();
      bc?.close();
    },
  };
}

const SPAN = { m: 1, h: 60, d: 1440, w: 10080 };
export const parseSpans = (text: unknown): number[] =>
  [...new Set([...String(text).toLowerCase().matchAll(/(\d+(?:\.\d+)?)\s*([mhdw]?)/g)].map((x) => Math.round(+x[1] * (SPAN as Record<string, number>)[x[2] || 'm'])).filter((m) => m > 0))].sort((x, y) => x - y);
export const spanText = (m: number): string => (m % 10080 ? (m % 1440 ? (m % 60 ? `${m}m` : `${m / 60}h`) : `${m / 1440}d`) : `${m / 10080}w`);

let dragOn: { e: PointerEvent; quit: (ev?: Event) => void } | null = null;
export function track(e: PointerEvent, { move, end, capture = null, esc = null }: { move?: (ev: PointerEvent) => void; end?: (ok: boolean, ev: PointerEvent) => void; capture?: Element | null; esc?: (() => boolean) | null }): () => void {
  if (dragOn && dragOn.e !== e) dragOn.quit();
  const same = (ev: Event & { pointerId?: number }) => e.pointerId == null || ev.pointerId == null || ev.pointerId === e.pointerId;
  const doc = (e.target as Node | null)?.ownerDocument || document, win = doc.defaultView || window;
  let done = false;
  const stop = (ok: boolean, ev?: Event) => {
    if (done) return;
    done = true;
    doc.removeEventListener('pointermove', onMove);
    doc.removeEventListener('pointerup', onUp);
    doc.removeEventListener('pointercancel', onOff);
    doc.removeEventListener('lostpointercapture', onOff);
    doc.removeEventListener('keydown', onKey, true);
    win.removeEventListener('blur', quit);
    if (dragOn?.quit === quit) dragOn = null;
    end?.(ok, ev as PointerEvent);
  };
  const onMove = (ev: PointerEvent) => same(ev) && move?.(ev);
  const onUp = (ev: PointerEvent) => same(ev) && stop(true, ev);
  const onOff = (ev: PointerEvent) => same(ev) && stop(false, ev);
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape' || !esc?.()) return;
    ev.preventDefault();
    ev.stopPropagation();
    stop(false, ev);
  };
  const quit = (ev?: Event) => stop(false, ev);
  dragOn = { e, quit };
  try {
    capture?.setPointerCapture(e.pointerId);
  } catch {}
  doc.addEventListener('pointermove', onMove);
  doc.addEventListener('pointerup', onUp);
  doc.addEventListener('pointercancel', onOff);
  doc.addEventListener('lostpointercapture', onOff);
  doc.addEventListener('keydown', onKey, true);
  win.addEventListener('blur', quit);
  return () => quit();
}
export const diffAt = (at: string, x: string, label = '') => {
  const cut = at.lastIndexOf('/') + 1;
  return { path: label ? `${at.slice(0, cut)}${label}: ${at.slice(cut)}` : at, rel: x === 'D' ? null : at };
};
export function trackResize(e: PointerEvent, axis: 'x' | 'y', o: Parameters<typeof track>[1]): () => void {
  document.body.classList.add('resizing-' + axis);
  return track(e, {
    ...o,
    end: (ok, ev) => {
      document.body.classList.remove('resizing-' + axis);
      o.end?.(ok, ev);
    },
  });
}

let bigDb: Promise<IDBDatabase> | null = null;
const openBig = () =>
  new Promise<IDBDatabase>((ok, fail) => {
    const r = indexedDB.open('mind', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('big');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
const big = async (mode: IDBTransactionMode, ask: (s: IDBObjectStore) => IDBRequest): Promise<any> => {
  try {
    const db = await (bigDb ||= openBig());
    return await new Promise<any>((ok, fail) => {
      const t = db.transaction('big', mode), r = ask(t.objectStore('big'));
      t.oncomplete = () => ok(r.result);
      t.onerror = t.onabort = () => fail(t.error);
    });
  } catch {}
};
export const bigStore = {
  get: (k: IDBValidKey) => big('readonly', (s) => s.get(k)),
  set: (k: IDBValidKey, v: unknown) => big('readwrite', (s) => s.put(v, k)),
  del: (k: IDBValidKey) => big('readwrite', (s) => s.delete(k)),
  keys: async () => (await big('readonly', (s) => s.getAllKeys())) || [],
};

let msg = '', err = '', retrying: ReturnType<typeof setInterval> | 0 = 0, fade: ReturnType<typeof setTimeout> | 0 = 0, errFade: ReturnType<typeof setTimeout> | 0 = 0;
let saveTell: ((text: string, isErr: boolean) => void) | null = null;
export const onSaveTell = (fn: (text: string, isErr: boolean) => void) => (saveTell = fn);
const unsavedNow = new Map<unknown, { label: string; why: string | null; retry: (() => unknown) | null; soon: boolean; trying?: boolean }>();
const failed = () => [...unsavedNow.values()].filter((x) => x.why);

function draw() {
  const el = $('#save-state'), bad = failed();
  if (!el) return;
  el.textContent = bad.length ? `not saved: ${bad.length === 1 ? `${bad[0].label} (${bad[0].why})` : `${bad.length} things`}` : err || msg;
  el.title = '';
  el.toggleAttribute('data-tip-wide', !!bad.length);
  el.classList.toggle('err', !!(bad.length || err));
  el.onclick = bad.length ? () => retryAll(true) : err ? clearErr : msg ? clearMsg : null;
  el.hidden = !el.textContent;
  const soon = bad.some((x) => x.soon);
  if (soon && !retrying) retrying = setInterval(retryAll, 5000);
  if (!soon && retrying) retrying = (clearInterval(retrying) ?? 0) as 0;
}
const fadeMsg = (ms = 2500) => (clearTimeout(fade), (fade = setTimeout(clearMsg, ms)));
const fadeErr = (ms = 2500) => (clearTimeout(errFade), (errFade = setTimeout(clearErr, ms)));
function clearErr() {
  clearTimeout(errFade);
  err = '';
  if (msg) fadeMsg();
  draw();
}
function clearMsg() {
  clearTimeout(fade);
  msg = '';
  draw();
}
function retryAll(clicked = false) {
  for (const [key, x] of unsavedNow) {
    if (!x.why || (!clicked && !x.soon) || x.trying) continue;
    if (!x.retry) unsavedNow.delete(key);
    else {
      x.trying = true;
      Promise.resolve(x.retry()).finally(() => (x.trying = false));
    }
  }
  draw();
}

export function setSave(text: string, isErr = false) {
  if (isErr) (err = text), text ? fadeErr() : clearTimeout(errFade);
  else (msg = text), text ? fadeMsg() : clearTimeout(fade);
  draw();
  if (text) saveTell?.(text, isErr);
}
export const now = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const stackAt = (e: any): string => ((e?.stack || '') as string).split('\n').slice(1).map((l) => l.match(/\/([\w.-]+\.m?js)(?:\?[^:)]*)?:(\d+):\d+/)).filter((m) => m !== null).slice(0, 3).map((m) => `${m[1]}:${m[2]}`).join(' < ');
export function logErr(e: any, how = '') {
  const at = stackAt(e);
  window.amethyst?.hitchLog?.([`error ${how ? how + ' ' : ''}${e?.name || 'Error'}: ${e?.message ?? e}${at ? ' at ' + at : ''}`]);
  console.error(e);
}
const BUGS = [TypeError, ReferenceError, RangeError, SyntaxError, EvalError, URIError];
export const showErr = (e: any) => (e?.bug ? logErr(e, `server (${e.bug})`) : e?.status == null && BUGS.some((B) => e instanceof B) ? logErr(e) : setSave(String(e?.message ?? e), true));
export const quietly = <T, F = undefined>(p: Promise<T>, fallback?: F): Promise<T | F> => p.catch((e: any) => (e?.status !== 0 && logErr(e, 'quiet'), fallback as F));

const saveWaiters = new Set<() => void>();
function checkSaved() {
  if (anyUnsaved() && !anyFailed()) return;
  for (const fn of [...saveWaiters]) {
    saveWaiters.delete(fn);
    fn();
  }
}
export function whenAllSaved(ms?: number): Promise<void> {
  if (!anyUnsaved() || anyFailed()) return Promise.resolve();
  return new Promise((done) => {
    let t: ReturnType<typeof setTimeout> | 0 = 0;
    const fin = () => {
      saveWaiters.delete(fin);
      clearTimeout(t || undefined);
      done();
    };
    saveWaiters.add(fin);
    if (ms != null) t = setTimeout(fin, ms);
  });
}

export function unsaved(key: unknown, label: string, e: any = null, retry: (() => unknown) | null = null) {
  if (!e && unsavedNow.has(key)) return;
  const refused = e?.status >= 400 && e.status < 500;
  unsavedNow.set(key, { label, why: e && e.message, retry, soon: !!(e && retry && !refused) });
  draw();
  if (e?.message) saveTell?.(`not saved: ${label} (${e.message})`, true);
  checkSaved();
}
export function saved(key: unknown) {
  if (unsavedNow.delete(key)) draw();
  checkSaved();
}
export const anyUnsaved = () => unsavedNow.size > 0;
export const anyFailed = () => [...unsavedNow.values()].some((u) => u.why !== null);

const newest = new Map<unknown, () => Promise<unknown>>();
export function trySave(key: unknown, label: string, send: () => Promise<unknown>): Promise<unknown> {
  newest.set(key, send);
  unsaved(key, label);
  return send().then(
    () => newest.get(key) === send && (newest.delete(key), saved(key)),
    (e: any) => newest.get(key) === send && unsaved(key, label, e, () => trySave(key, label, send)),
  );
}

const DAY = 864e5;
export function ago(ms: number): string {
  const d = Math.floor((Date.now() - ms) / DAY);
  if (d < 1) return 'today';
  if (d < 2) return 'yesterday';
  if (d < 14) return `${d} days ago`;
  if (d < 60) return `${Math.round(d / 7)} weeks ago`;
  return `${Math.round(d / 30)} months ago`;
}

export function agoLong(ms: number): string {
  const m = Math.floor((Date.now() - ms) / 60e3);
  return m < 1 ? 'just now' : m < 60 ? `${plural(m, 'minute')} ago` : m < 24 * 60 ? `${plural(Math.floor(m / 60), 'hour')} ago` : ago(ms);
}

export function agoShort(ms: number, months = false): string {
  const m = Math.floor((Date.now() - ms) / 60e3);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  if (m < 48 * 60) return `${Math.floor(m / 60)}h`;
  if (!months || m < 60 * 24 * 60) return `${Math.floor(m / 1440)}d`;
  return `${Math.floor(m / 43200)}mo`;
}

export function sinceShort(ms: number): string {
  const s = Math.floor((Date.now() - ms) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 864e2) return `${Math.round(s / 3600)}h ago`;
  return ago(ms);
}

export const isChatTab = isAgentTab;
export const chatProgram = (type: string): string => tabAgent(type).id;
export const CHATS = AGENTS.map((a) => [a.id, a.name, a.line]);
export const chatTabOf = (program: string | undefined): string => (agentOf(program) || AGENTS[0]).tab;
export const shortAgent = (label: string): string => label.replace(/ Agent$/, '');
export const agentName = (program: string | undefined): string => (agentOf(program) || AGENTS[0]).name;
export function onSelEnd(el: HTMLElement, fn: (e: MouseEvent) => void) {
  el.addEventListener('mousedown', () => document.addEventListener('mouseup', fn, { capture: true, once: true }), true);
}

export const pointerNow: { at: [number, number] | null; el: Element | null } = { at: null, el: null };
if (typeof document !== 'undefined') {
  for (const ev of ['pointermove', 'pointerdown', 'dragover', 'click'])
    document.addEventListener(
      ev as 'pointermove',
      (e: MouseEvent) => {
        if (e.clientX || e.clientY) pointerNow.at = [e.clientX, e.clientY];
        if ((ev === 'pointerdown' || ev === 'click') && e.target instanceof Element) pointerNow.el = e.target;
      },
      { capture: true, passive: true },
    );
  document.addEventListener(
    'keydown',
    () => {
      pointerNow.el = null;
      pointerNow.at = null;
    },
    { capture: true, passive: true },
  );
  document.addEventListener(
    'focusin',
    (e: FocusEvent) => {
      if (pointerNow.el && e.target instanceof Element && !pointerNow.el.contains(e.target)) {
        pointerNow.el = null;
        pointerNow.at = null;
      }
    },
    { capture: true, passive: true },
  );
}

let eatingClick = false, clickEaterOn = false, eatTimer: ReturnType<typeof setTimeout> | 0 = 0;
export function eatClick() {
  if (!clickEaterOn && typeof addEventListener === 'function') {
    clickEaterOn = true;
    addEventListener(
      'click',
      (e) => {
        if (!eatingClick) return;
        eatingClick = false;
        clearTimeout(eatTimer || undefined);
        eatTimer = 0;
        e.stopImmediatePropagation();
        e.preventDefault();
      },
      true,
    );
  }
  eatingClick = true;
  clearTimeout(eatTimer || undefined);
  eatTimer = setTimeout(() => {
    eatingClick = false;
    eatTimer = 0;
  }, 0);
}
