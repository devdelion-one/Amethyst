import { ICONS, barMenu } from './controls.ts';
import type { Rect } from './controls.ts';
import { onPref, pref } from './prefs.ts';
import { $, track } from './util.ts';

const SIZES: [number, string, string, string][] = [[4, 'Quarter', 'A quarter of the screen, in the middle.', 'M2 2h6v4H2z'], [2, 'Half', 'Half the screen.', 'M2 2h6v8H2z'], [1, 'Full', 'The whole screen.', 'M2 2h12v8H2z']];
export const sizeButtons = (zoom = !!window.amethyst?.zoomWindow) => SIZES.map(([k, n, t, d]) => `<button class="sz" data-size="${k}" title="${n}&#10;${t}${k === 1 && zoom ? '&#10;&#10;Double-click the bar to do the same, and again to go back.' : ''}" aria-label="${n.toLowerCase()}"><svg viewBox="0 0 16 12" aria-hidden="true"><rect x=".5" y=".5" width="15" height="11" rx="1.5"/><path d="${d}"/></svg></button>`).join('');
export const winX = (inner: string, attrs = '') => `<button class="x" ${attrs}>${inner}</button>`;
export const maxBtn = () => winX('<svg viewBox="0 0 10 10" aria-hidden="true"><rect x=".5" y=".5" width="9" height="9"/></svg>', 'aria-label="maximize"');
export const fwHead = (name: string, ic = '', acts = winX(ICONS.wmin, 'aria-label="minimize"') + winX(ICONS.wx, 'aria-label="close"'), pj = '') => `<div class="fw-head"><span class="qt-name">${ic}<span class="nm">${name}</span>${pj}</span><span class="szs"></span>${acts}</div>`;
export function sizeBar(head: Element, set: (k: number) => void, place: string, os = true): (k: number) => void {
  const box = head.querySelector<HTMLElement>('.szs')!;
  box.dataset.place = place;
  box.innerHTML = sizeButtons();
  box.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-size]');
    if (b) set(+b.dataset.size!);
  });
  const zoom = os ? zoomButton(head) : null;
  const paint = () => ((box.hidden = !pref('winSize', place)), zoom && (zoom.hidden = box.hidden));
  paint();
  onPref('winSize', paint);
  return (k) => box.querySelectorAll<HTMLElement>('[data-size]').forEach((b) => b.classList.toggle('on', +b.dataset.size! === k));
}
function zoomButton(head: Element): HTMLElement | null {
  if (!window.amethyst?.zoomWindow) return null;
  let z = head.querySelector<HTMLElement>('#pop-max');
  if (!z) {
    const xs = head.querySelectorAll(':scope > button.x');
    const frag = Object.assign(document.createElement('template'), { innerHTML: maxBtn() }).content;
    xs.length ? xs[xs.length - 1].before(frag) : head.append(frag);
    z = head.querySelector<HTMLElement>(':scope > [aria-label="maximize"]')!;
  }
  z.addEventListener('click', () => window.amethyst!.zoomWindow());
  return z;
}
export const sizePlace = (el: Element | null) => el?.querySelector<HTMLElement>('.szs[data-place]')?.dataset.place || 'quick';
barMenu('.fw-head, #winbar', 'size', { at: sizePlace });

export function dragWindow(head: Element, when: ((e: PointerEvent) => unknown) | null = null) {
  if (!window.amethyst?.dragWindow) return;
  if (!when) head.classList.add('mv');
  let onHead = false;
  head.addEventListener('dblclick', () => onHead && window.amethyst!.zoomWindow?.());
  (head as HTMLElement).addEventListener('pointerdown', (e) => {
    onHead = !(e.button !== 0 || (e.target as Element).closest('button,input,select,textarea,a,[contenteditable],[data-rs]') || (when && !when(e)));
    if (!onHead) return;
    const desk = window.amethyst!;
    e.preventDefault();
    desk.dragWindow('start', getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
    track(e, { capture: head, move: () => desk.dragWindow('move'), end: (ok) => desk.dragWindow(ok ? 'end' : 'cancel') });
  });
}

export const RS = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map((z) => `<i data-rs="${z}"></i>`).join('');
let winTop = 34;
export const raiseWin = (el: HTMLElement) => (el.style.zIndex = String(++winTop));
export function floatWin({ cls, label, name, close, onClose }: { cls: string; label: string; name: string; close: { attr: string; tip: string }; onClose: () => void }) {
  const el = document.createElement('section');
  el.className = `box qtwin ${cls}`;
  el.setAttribute('aria-label', label);
  el.innerHTML = `<div class="fw-head"><span class="qt-name">${name}</span><span class="szs"></span><button class="x" ${close.attr} aria-label="close" title="${close.tip}">${ICONS.wx}</button></div><div class="qt-body"></div>${RS}`;
  ($('#app') || document.body).append(el);
  el.querySelector(`[${close.attr}]`)!.addEventListener('click', onClose);
  el.addEventListener('pointerdown', () => raiseWin(el));
  return { el, body: el.querySelector('.qt-body') as HTMLElement };
}

export function floatBox(box: HTMLElement, { head, when = () => true, min: [mw, mh] = [0, 0], keep = (b) => b, frame, drop }: { head: HTMLElement; when?: (e: PointerEvent & { target: HTMLElement }) => unknown; min?: [number, number]; keep?: (b: Rect) => Rect; frame?: (o: { b: Rect; raw: Rect; edge: string; ev: PointerEvent }) => void; drop?: (b: Rect, o: { raw: Rect; edge: string; moved: boolean; ev: PointerEvent; ok: boolean }) => void }) {
  const start = (e: PointerEvent, edge: string) => {
    if (e.button !== 0 || !when(e as PointerEvent & { target: HTMLElement })) return;
    e.preventDefault();
    const el = e.currentTarget as Element, r = box.getBoundingClientRect(), a: Rect = { x: r.left, y: r.top, w: r.width, h: r.height };
    let moved = false, raw = a, b = a, last = e, raf = 0;
    const put = () => {
      raf = 0;
      if (edge) Object.assign(box.style, { left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px' });
      else box.style.transform = `translate(${b.x - a.x}px, ${b.y - a.y}px)`;
      frame?.({ b, raw, edge, ev: last });
    };
    const move = (ev: PointerEvent) => {
      last = ev;
      const dx = ev.clientX - e.clientX, dy = ev.clientY - e.clientY;
      if (!(moved ||= Math.hypot(dx, dy) > 3)) return;
      raw = edge ? { ...a } : { ...a, x: a.x + dx, y: a.y + dy };
      if (edge.includes('e')) raw.w = Math.max(mw, a.w + dx);
      if (edge.includes('s')) raw.h = Math.max(mh, a.h + dy);
      if (edge.includes('w')) (raw.w = Math.max(mw, a.w - dx)), (raw.x = a.x + a.w - raw.w);
      if (edge.includes('n')) (raw.h = Math.max(mh, a.h - dy)), (raw.y = a.y + a.h - raw.h);
      b = keep(raw);
      raf ||= requestAnimationFrame(put);
    };
    const noSelect = (ev: Event) => ev.preventDefault();
    document.addEventListener('selectstart', noSelect);
    box.classList.add('moving');
    track(e, {
      capture: el,
      move,
      end(ok, ev) {
        if (ok) last = ev;
        document.removeEventListener('selectstart', noSelect);
        cancelAnimationFrame(raf);
        box.classList.remove('moving');
        box.style.transform = '';
        drop?.(b, { raw, edge, moved, ev: last, ok });
      },
    });
  };
  head.addEventListener('pointerdown', (e) => start(e, ''));
  for (const r of box.querySelectorAll<HTMLElement>('[data-rs]')) r.addEventListener('pointerdown', (e) => start(e, r.dataset.rs!));
}
