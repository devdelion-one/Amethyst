import { placeBrowsers } from '../browser/browser.ts';
import { onSize } from '../base/measure.ts';
import { $, store } from '../base/util.ts';
import { floatBox, sizeBar } from '../base/winframe.ts';

export type Box = { x: number; y: number; w: number; h: number };

const hint = $<HTMLElement>('#fw-snap');
const MIN_W = 320, MIN_H = 200;

let areaNow: { left: number; right: number; top: number; bottom: number; width: number; height: number } | null = null;
function area() {
  if (areaNow) return areaNow;
  const top = $('#shell').getBoundingClientRect().top, bottom = $('#status').getBoundingClientRect().top;
  return (areaNow = { left: 0, right: innerWidth, top, bottom, width: innerWidth, height: bottom - top });
}
onSize([$('#shell'), $('#status')], { name: 'float.area', live: true, write: () => (areaNow = null) });
addEventListener('resize', () => (areaNow = null));
function within(at: Box) {
  const d = area();
  const w = Math.min(Math.max(MIN_W, at.w), d.width - 16), h = Math.min(Math.max(MIN_H, at.h), d.height - 16);
  return { w, h, x: Math.min(Math.max(d.left + 8, at.x), d.right - w - 8), y: Math.min(Math.max(d.top + 8, at.y), d.bottom - h - 8) };
}
function sizeOf(k: number) {
  const d = area(), w = k === 1 ? d.width - 16 : k === 8 ? d.width / 4 - 10 : d.width / 2 - 12, h = k >= 4 ? d.height / 2 - 12 : d.height - 16;
  return { w: Math.max(MIN_W, w), h: Math.max(MIN_H, h) };
}
export function preset(k: number, at: { x: number; y: number } | null = null) {
  const d = area(), { w, h } = sizeOf(k);
  return within({ w, h, x: at ? at.x : d.right - w - 8, y: at ? at.y : d.bottom - h - 8 });
}
export function snapBox(z: string) {
  const d = area(), { w, h } = sizeOf(z.length > 1 ? 4 : 2);
  return { w, h, x: z.includes('w') ? d.left + 8 : d.right - w - 8, y: z.includes('n') ? d.top + 8 : d.bottom - h - 8 };
}
const PUSH = 16;
function pushedAt(raw: Box) {
  const d = area(), wide = raw.w >= d.width - 17, tall = raw.h >= d.height - 17;
  const side = wide ? '' : raw.x < d.left + 8 - PUSH ? 'w' : raw.x + raw.w > d.right - 8 + PUSH ? 'e' : '';
  const end = tall ? '' : raw.y < d.top + 8 - PUSH ? 'n' : raw.y + raw.h > d.bottom - 8 + PUSH ? 's' : '';
  return side ? end + side : null;
}
const EDGE = 24, CORNER = 80;
function zoneAt(x: number, y: number) {
  const d = area();
  const side = (m: number) => (x < d.left + m ? 'w' : x > d.right - m ? 'e' : '');
  const end = (m: number) => (y < d.top + m ? 'n' : y > d.bottom - m ? 's' : '');
  if (side(CORNER) && end(CORNER)) return end(CORNER) + side(CORNER);
  return side(EDGE) || null;
}
function showHint(z: string | null) {
  hint.classList.toggle('on', !!z);
  if (!z) return;
  const r = snapBox(z);
  Object.assign(hint.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
}
const BOX_PLACE: Record<string, string> = { pageWin: 'quick', actWin: 'activity', qaWin: 'qagent', revWin: 'review', 'qtWin:term': 'qterm', 'qtWin:pwsh': 'pwsh', ueWin: 'ue' };
const placeOfBox = (key: string) => BOX_PLACE[key] || 'quick';
export function frame(box: HTMLElement, key: string, first: () => Box): { fit: () => void } {
  function fit() {
    const kept = store.get(key, null);
    const b = within(kept?.snap ? snapBox(kept.snap) : kept?.preset ? preset(kept.preset, kept) : kept || first());
    Object.assign(box.style, { left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px' });
    lit([1, 2, 4].find((k) => { const s = sizeOf(k); return Math.abs(s.w - b.w) <= 2 && Math.abs(s.h - b.h) <= 2; }) || 0);
    placeBrowsers();
  }
  const lit = sizeBar(box.querySelector('.fw-head')!, (k) => {
    store.set(key, { preset: k, x: parseFloat(box.style.left), y: parseFloat(box.style.top) });
    fit();
  }, placeOfBox(key), false);
  let shown: string | null = null;
  floatBox(box, {
    head: box.querySelector<HTMLElement>('.fw-head')!,
    when: (e) => !e.target.closest('button,.fw-tab'),
    min: [MIN_W, MIN_H],
    keep: within,
    frame({ raw, edge, ev }) {
      placeBrowsers();
      const zone = edge ? null : zoneAt(ev.clientX, ev.clientY) || pushedAt(raw);
      if (zone !== shown) showHint((shown = zone));
    },
    drop(b, { raw, edge, moved, ev }) {
      const zone = moved && !edge ? zoneAt(ev.clientX, ev.clientY) || pushedAt(raw) : null;
      showHint((shown = null));
      if (zone) store.set(key, { ...snapBox(zone), snap: zone });
      else if (moved) {
        const kept = store.get(key, null), k = !edge && (kept?.preset || (kept?.snap ? (kept.snap.length > 1 ? 4 : 2) : 0));
        store.set(key, k ? { preset: k, x: b.x, y: b.y } : b);
      }
      fit();
    },
  });
  addEventListener('resize', () => !box.hidden && fit());
  return { fit };
}
