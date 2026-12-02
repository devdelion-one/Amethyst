import { onLayer } from './layer.ts';
import { tell } from './notify.ts';
import { track } from './util.ts';

let sortBox: Element | null = null;
export const setSortBox = (b: Element | null) => (sortBox = b);
export const sortBoxNow = () => sortBox;
export const isSorting = () => !!sortBox?.isConnected && sortBox.classList.contains('sorting');
const skipped = (n: Element) => n.classList.contains('pj-ghost') || n.classList.contains('dg-drop') || (n as HTMLElement).hidden;
export function wallOf(n: Element, isItem: (x: Element) => boolean): Element | null {
  for (let p = n.previousElementSibling; p; p = p.previousElementSibling) if (!skipped(p) && !isItem(p)) return p;
  return null;
}
export const isBo = (x: Element) => x.hasAttribute('data-bo');
let noClick = 0;
export const holdClicks = () => (noClick = Date.now() + 300);
const eatClick = (e: MouseEvent) => Date.now() < noClick && (e.stopPropagation(), e.preventDefault());
window.addEventListener('click', eatClick, true);
onLayer((d) => d.defaultView?.addEventListener('click', eatClick, true));
export const sorting = (box: Element): boolean => box.classList.contains('sorting');
export type Box = { left: number; top: number; right: number; bottom: number };
export const layoutBox = (t: HTMLElement): Box => {
  const o = t.offsetParent as HTMLElement | null, own = !!o && o !== t.ownerDocument.body;
  const r = own ? o!.getBoundingClientRect() : { left: -scrollX, top: -scrollY };
  const x = r.left + (own ? o!.clientLeft - o!.scrollLeft : 0) + t.offsetLeft, y = r.top + (own ? o!.clientTop - o!.scrollTop : 0) + t.offsetTop;
  return { left: x, top: y, right: x + t.offsetWidth, bottom: y + t.offsetHeight };
};
export function flipMove(els: HTMLElement[], change: () => void, skip?: HTMLElement) {
  const before = new Map(els.map((t) => [t, t.getBoundingClientRect()]));
  change();
  for (const t of els) {
    if (t === skip || !t.isConnected) continue;
    t.style.transition = 'none';
    t.style.transform = '';
    const a = before.get(t)!, b = t.getBoundingClientRect();
    if (a.left === b.left && a.top === b.top) continue;
    t.style.transform = `translate(${a.left - b.left}px, ${a.top - b.top}px)`;
    void t.offsetWidth;
    t.style.transition = 'transform 160ms ease';
    t.style.transform = '';
    setTimeout(() => t.style.transform || (t.style.transition = ''), 200);
  }
}
export function dragGhost(el: HTMLElement, box: Element, x0: number, y0: number) {
  const r = el.getBoundingClientRect(), dx = x0 - r.left, dy = y0 - r.top;
  const ghost = el.cloneNode(true) as HTMLElement;
  for (const n of [ghost, ...ghost.querySelectorAll('*')]) for (const { name } of [...n.attributes]) if (name.startsWith('data-') || name === 'id' || name === 'title') n.removeAttribute(name);
  ghost.classList.add('pj-ghost');
  ghost.classList.remove('ph', 'dg-ph');
  Object.assign(ghost.style, { position: 'fixed', left: '0px', top: '0px', width: `${r.width}px`, height: `${r.height}px`, transform: '', transition: 'none', order: '' });
  box.append(ghost);
  const g = ghost.getBoundingClientRect(), bx = g.left, by = g.top;
  const to = (x: number, y: number) => Object.assign(ghost.style, { left: `${x - bx}px`, top: `${y - by}px` });
  to(r.left, r.top);
  return {
    el: ghost,
    move: (x: number, y: number) => to(x - dx, y - dy),
    centre: (x: number, y: number) => [x - dx + r.width / 2, y - dy + r.height / 2],
    glide(target: HTMLElement, done: () => void) {
      if (!target.isConnected || !ghost.isConnected) return ghost.remove(), done();
      const t = layoutBox(target);
      ghost.style.transition = 'left 140ms ease, top 140ms ease';
      to(t.left, t.top);
      setTimeout(() => (ghost.remove(), done()), 150);
    },
  };
}
type Shape = 'row' | 'col' | 'grid';
function shapeOf(all: HTMLElement[]): Shape {
  if (all.length < 2) return 'row';
  const bs = all.map(layoutBox), a = bs[0];
  if (bs.every((b) => b.left < a.right && a.left < b.right) && bs.some((b) => b.top >= a.bottom)) return 'col';
  return bs.some((b) => b.top >= a.bottom || b.bottom <= a.top) ? 'grid' : 'row';
}
const docOrder = (a: Element | null, b: Element | null) => (a === b ? 0 : !a ? -1 : !b ? 1 : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
export function sortable(root: HTMLElement | Document, { item, skip, grip, groups: groupsFor, drop, away, moved: onMove }: { item: string; skip?: string; grip?: string; moved?: (el: HTMLElement, all: HTMLElement[], state: 'in' | 'out' | 'end') => void; groups?: (box: Element) => (Element | null)[] | null; drop: (all: any[], to: number, groups: any[][]) => void; away?: (ev: PointerEvent | null) => void }) {
  (root as HTMLElement).addEventListener('pointerdown', (e) => {
    const el = (e.target as Element).closest?.<HTMLElement>(item);
    if (!el || e.button !== 0 || (skip && (e.target as Element).closest(skip)) || (grip && !(e.target as Element).closest(grip))) return;
    if (grip) e.preventDefault();
    const box = el.parentNode as HTMLElement, doc = el.ownerDocument;
    const tiles = () => ([...box.children] as HTMLElement[]).filter((t) => t.matches(item) && !t.matches('.pj-ghost') && t.getClientRects().length);
    const isItem = (x: Element) => x.matches(item) || isBo(x);
    const x0 = e.clientX, y0 = e.clientY, homeAt = tiles().indexOf(el);
    let on = false, ghost: ReturnType<typeof dragGhost> | null = null, shape: Shape = 'row', focused: Element | null = null;
    const tellAway = away || ((ev: PointerEvent | null) => tell(ev ? doc.body : null, { title: `It moves only ${shape === 'grid' ? 'within its own grid' : shape === 'col' ? 'along its own list' : 'along its own bar'}` }));
    let anchors: (Element | null)[] = [], state: HTMLElement[][] = [], home: HTMLElement[][] = [];
    const drops = new Map<number, HTMLElement>(), frames: HTMLElement[] = [];
    const groupOf = (t: Element) => {
      for (let k = anchors.length - 1; k > 0; k--) if (anchors[k] && anchors[k]!.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING) return k;
      return 0;
    };
    const fillDrops = (want: HTMLElement[][]) =>
      want.forEach((g, k) => {
        const d = drops.get(k);
        if (anchors.length > 1 && !g.length) {
          const z = d || doc.createElement('span');
          z.className = 'dg-drop';
          drops.set(k, z);
          box.insertBefore(z, anchors[k] ? anchors[k]!.nextSibling : box.firstChild);
        } else if (d) {
          d.remove();
          drops.delete(k);
        }
      });
    const place = (want: HTMLElement[][]) => {
      if (want.every((g, k) => g.length === state[k].length && g.every((t, i) => t === state[k][i]))) return;
      const still = new Set([...box.childNodes].filter((n) => !(n instanceof Element) || skipped(n) || !n.getClientRects().length));
      flipMove(tiles(), () => {
        want.forEach((g, k) => {
          let cur: Node | null = anchors[k];
          for (const t of g) {
            let at = cur ? cur.nextSibling : box.firstChild;
            while (at && still.has(at)) at = at.nextSibling;
            if (at !== t) box.insertBefore(t, at);
            cur = t;
          }
        });
        fillDrops(want);
      }, el);
      state = want.map((g) => [...g]);
    };
    const spanOf = (k: number): Box | null => {
      const bs = [...state[k], ...(drops.has(k) ? [drops.get(k)!] : [])].map(layoutBox);
      if (!bs.length) return null;
      return { left: Math.min(...bs.map((b) => b.left)), top: Math.min(...bs.map((b) => b.top)), right: Math.max(...bs.map((b) => b.right)), bottom: Math.max(...bs.map((b) => b.bottom)) };
    };
    const paintFrames = (hot: number) => {
      anchors.forEach((_, k) => {
        const f = (frames[k] ||= Object.assign(doc.createElement('div'), { className: 'dg-grp' }));
        if (!f.isConnected) doc.body.append(f);
        const b = spanOf(k);
        f.hidden = !b;
        if (!b) return;
        f.classList.toggle('hot', k === hot);
        Object.assign(f.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.right - b.left}px`, height: `${b.bottom - b.top}px` });
      });
    };
    const outside = (ev: PointerEvent) => {
      const r = box.getBoundingClientRect();
      return ev.clientX < r.left - 24 || ev.clientX > r.right + 24 || ev.clientY < r.top - 24 || ev.clientY > r.bottom + 24;
    };
    const before = (t: HTMLElement, px: number, py: number) => {
      const b = layoutBox(t), cx = (b.left + b.right) / 2, cy = (b.top + b.bottom) / 2;
      if (shape === 'row') return cx < px;
      if (shape === 'col') return cy < py;
      return b.bottom <= py || (b.top <= py && cx < px);
    };
    const dist = (b: Box, px: number, py: number) => {
      const dx = Math.max(b.left - px, 0, px - b.right), dy = Math.max(b.top - py, 0, py - b.bottom);
      return shape === 'row' ? dx : shape === 'col' ? dy : Math.hypot(dx, dy);
    };
    const move = (ev: PointerEvent) => {
      if (!on) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
        on = true;
        const all = tiles();
        shape = shapeOf(all);
        const given = groupsFor?.(box);
        anchors = (given?.length ? [...given] : [...new Set(all.map((t) => wallOf(t, isItem)))]).sort(docOrder);
        state = anchors.map(() => []);
        for (const t of all) state[groupOf(t)].push(t);
        home = state.map((g) => [...g]);
        box.classList.add('sorting');
        sortBox = box;
        focused = doc.activeElement;
        ghost = dragGhost(el, box, x0, y0);
        el.classList.add('ph', 'dg-ph');
        if (state.some((g) => !g.length)) flipMove(tiles(), () => fillDrops(state), el);
      }
      ghost!.move(ev.clientX, ev.clientY);
      const out = outside(ev);
      box.classList.toggle('out', out);
      if (out) {
        tellAway(ev);
        place(home);
        paintFrames(-1);
        return onMove?.(el, tiles(), 'out');
      }
      const [px, py] = ghost!.centre(ev.clientX, ev.clientY);
      let best = 0, bd = Infinity;
      state.forEach((_, k) => {
        const b = spanOf(k), d = b ? dist(b, px, py) : Infinity;
        if (d < bd) {
          bd = d;
          best = k;
        }
      });
      const want = state.map((g) => g.filter((t) => t !== el));
      want[best].splice(want[best].filter((t) => before(t, px, py)).length, 0, el);
      place(want);
      paintFrames(best);
      onMove?.(el, tiles(), 'in');
    };
    const end = (ok: boolean, ev: PointerEvent) => {
      if (!on) return;
      noClick = Date.now() + 300;
      const out = !ok || outside(ev);
      if (out) place(home);
      for (const d of drops.values()) d.remove();
      for (const f of frames) f.remove();
      tellAway(null);
      box.classList.remove('sorting', 'out');
      if (sortBox === box) sortBox = null;
      const all = tiles(), to = all.indexOf(el);
      onMove?.(el, all, 'end');
      const moved = !out && (to !== homeAt || state.some((g, k) => g.length !== home[k].length)), groups = state.map((g) => [...g]);
      ghost!.glide(el, () => {
        el.classList.remove('ph', 'dg-ph');
        if (focused instanceof HTMLElement && focused.isConnected && (!doc.activeElement || doc.activeElement === doc.body)) focused.focus({ preventScroll: true });
        if (moved) drop(all, to, groups);
      });
    };
    track(e, { move, end, esc: () => true });
  });
}
