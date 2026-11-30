import { store, track } from '../base/util.ts';
import { pref, setPref, wasSet } from '../base/prefs.ts';
import { tell } from '../base/notify.ts';

const NAMES = ['files', 'chat', 'list'];
export const MIN_W = 320;
const LABEL: Record<string, string> = { list: 'the list', chat: 'the chat', files: 'your files' };
export function orchWidth() {
  let w = Number(store.get('orch:cw', 0));
  if (!w && store.get('orch:w', 0)) {
    w = Math.max(MIN_W, Number(store.get('orch:w', 0)) - 276);
    store.set('orch:cw', w);
    store.del('orch:w');
  }
  return w >= MIN_W ? w : 0;
}
export function listSides() {
  const v = orchOrder().filter((k) => k !== 'files' || (pref('orch:files') && !filesUnder())), i = v.indexOf('list');
  return { l: v[i - 1] || '', r: v[i + 1] || '' };
}

let auto = false;
export const filesUnder = () => !!pref('orch:files') && (!!pref('orch:under') || auto);
export function setAutoUnder(on: boolean) {
  auto = on;
}
const filesShare = () => {
  const f = Number(store.get('orch:filesH', 0.5));
  return f >= 0.1 && f <= 0.9 ? f : 0.5;
};

function keepWhileMoving(m: HTMLElement, put: () => void) {
  const kept = [m, ...m.querySelectorAll<HTMLElement>('*')].filter((e) => e.scrollTop || e.scrollLeft).map((e) => [e, e.scrollTop, e.scrollLeft] as const);
  const f = document.activeElement as HTMLElement | null, had = !!f && m.contains(f);
  put();
  for (const [e, t, l] of kept) {
    e.scrollTop = t;
    e.scrollLeft = l;
  }
  if (had && f!.isConnected) f!.focus({ preventScroll: true });
}

export function placeFiles() {
  const m = document.getElementById('main'), home = document.getElementById('start'), app = document.getElementById('app');
  if (!m || !home || !app) return;
  app.style.setProperty('--oc-fh', filesShare() * 100 + '%');
  const col = app.classList.contains('orch-under') && live && !live.hidden ? live.querySelector<HTMLElement>('.oc-col') : null;
  if (col) {
    if (m.parentElement !== col) keepWhileMoving(m, () => col.append(m));
  } else if (m.nextElementSibling !== home) keepWhileMoving(m, () => home.before(m));
}

export function orchOrder(): string[] {
  if (!wasSet('orch:order') && store.get('orch:side', null) != null) {
    const left = store.get('orch:side', null) === 'left';
    store.del('orch:side');
    if (left) store.set('orch:order', ['files', 'chat', 'list']);
  }
  const o: string[] = pref('orch:order');
  return o.length === 3 && NAMES.every((n) => o.includes(n)) ? o : [...NAMES];
}

let live: HTMLElement | null = null;
export function orchLive(el: HTMLElement, on: boolean) {
  if (on) live = el;
  else if (live === el) live = null;
}
const sectionOf = (k: string) => (k === 'files' ? document.getElementById('main') : live?.querySelector<HTMLElement>(k === 'list' ? '.oc-rail' : filesUnder() ? '.oc-col' : '.oc-main') || null);

export function dragSection(e: PointerEvent, which: string) {
  const me = sectionOf(which);
  if (e.button !== 0 || !live || live.hidden || !me) return;
  const x0 = e.clientX, y0 = e.clientY, full = orchOrder(), under = filesUnder(), loose = under && which === 'files';
  const UNDER = -2;
  let ghost: HTMLElement | null = null, land: HTMLElement | null = null, frame = 0, px = x0, py = y0, at = -1, own = -1, w = 0;
  let shown: string[] = [], slots: number[] = [], box = { left: 0, right: 0, top: 0, bottom: 0, height: 0 }, below: DOMRect | null = null;
  const nearest = () => {
    if (below && px >= below.left && px <= below.right && py >= below.top + below.height / 2 && py <= below.bottom) return UNDER;
    if (px < box.left || px > box.right || py < box.top || py > box.bottom) return -1;
    let best = 0;
    slots.forEach((x, i) => Math.abs(x - px) < Math.abs(slots[best] - px) && (best = i));
    return best;
  };
  const same = (s: number) => own >= 0 && (s === own || s === own + 1);
  const draw = () => {
    frame = 0;
    ghost!.style.transform = `translate3d(${px + 14}px, ${py + 10}px, 0)`;
    const s = nearest();
    if (s === at) return;
    at = s;
    if (s === UNDER) {
      const h = Math.round(below!.height / 2);
      land!.style.cssText = `left:0;top:0;width:${below!.width}px;height:${h}px;transform:translate3d(${below!.left}px, ${below!.bottom - h}px, 0)`;
      if (!land!.isConnected) document.body.append(land!);
      return;
    }
    if (s < 0 || same(s)) return land!.remove();
    const left = Math.min(Math.max(slots[s] - w / 2, box.left), box.right - w);
    land!.style.cssText = `left:0;top:0;width:${w}px;height:${box.height}px;transform:translate3d(${left}px, ${box.top}px, 0)`;
    if (!land!.isConnected) document.body.append(land!);
  };
  const move = (ev: PointerEvent) => {
    px = ev.clientX;
    py = ev.clientY;
    if (!ghost) {
      if (Math.hypot(px - x0, py - y0) < 5) return;
      const els = full.filter((k) => !(under && k === 'files')).map((k) => [k, sectionOf(k)] as const).filter(([, x]) => x && x.offsetWidth).map(([k, x]) => ({ k, r: x!.getBoundingClientRect() })).sort((a, b) => a.r.left - b.r.left);
      shown = els.map((x) => x.k);
      own = shown.indexOf(which);
      if (own < 0 && !loose) return;
      if (!els.length) return;
      const rs = els.map((x) => x.r);
      box = { left: rs[0].left, right: rs[rs.length - 1].right, top: Math.min(...rs.map((r) => r.top)), bottom: Math.max(...rs.map((r) => r.bottom)), height: 0 };
      box.height = box.bottom - box.top;
      slots = [rs[0].left, ...rs.slice(1).map((r, i) => (rs[i].right + r.left) / 2), rs[rs.length - 1].right];
      w = Math.min(own >= 0 ? rs[own].width : me.getBoundingClientRect().width, 240);
      below = which === 'files' && !under ? live?.querySelector<HTMLElement>('.oc-main')?.getBoundingClientRect() || null : null;
      ghost = document.createElement('div');
      ghost.className = 'rs-ghost oc-ghost';
      ghost.textContent = LABEL[which];
      ghost.style.cssText = 'left:0;top:0';
      land = document.createElement('div');
      land.className = 'rs-land';
      document.body.append(ghost);
      document.body.classList.add('dk-sorting');
      me.classList.add('oc-moving');
    }
    frame ||= requestAnimationFrame(draw);
  };
  const end = (ok: boolean) => {
    if (frame) cancelAnimationFrame(frame), (frame = 0);
    if (!ghost) return;
    ghost.remove();
    land?.remove();
    document.body.classList.remove('dk-sorting');
    me.classList.remove('oc-moving');
    if (!ok) return;
    const s = nearest();
    if (s === UNDER) return setPref('orch:under', true);
    if (s < 0) return tell(me, { title: 'Sections move only within orchestration', line: which === 'files' ? 'Drop it left or right of the list or the chat, or on the lower part of the chat to put it under the chat' : 'Drop it left or right of the list, the chat or your files', ms: 2500 });
    if (same(s)) return;
    const rest = shown.filter((k) => k !== which), to = own >= 0 && s > own ? s - 1 : s, next = full.filter((k) => k !== which);
    next.splice(to < rest.length ? next.indexOf(rest[to]) : next.indexOf(rest[rest.length - 1]) + 1, 0, which);
    if (loose && auto) tell(me, { title: 'The window is too narrow for files beside the chat', line: 'They stay under the chat until the window is wider.', ms: 3000 });
    if (loose) setPref('orch:under', false);
    setPref('orch:order', next);
  };
  track(e, { move, end, esc: () => !!ghost });
}
