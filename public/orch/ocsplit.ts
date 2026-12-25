import { dragSplit } from '../base/split.ts';

export type Dir = 'row' | 'col';
export type SplitNode = [Dir, Tree, Tree, number?];
export type Tree = string | SplitNode;
export type Side = 'mid' | 'left' | 'right' | 'top' | 'bottom';
export const MAX_PANES = 4;
export const MAIN = 'm';
export const MIN_PANE = 160;

const clamp = (r: number) => Math.round(Math.min(0.85, Math.max(0.15, r)) * 1000) / 1000;
const node = (d: Dir, a: Tree, b: Tree, r?: number): SplitNode => (typeof r === 'number' && Number.isFinite(r) && r > 0 && r < 1 ? [d, a, b, r] : [d, a, b]);
export const ratioOf = (t: SplitNode): number => (typeof t[3] === 'number' && Number.isFinite(t[3]) && t[3] > 0 && t[3] < 1 ? t[3] : 0.5);

export const leaves = (t: Tree): string[] => (typeof t === 'string' ? [t] : [...leaves(t[1]), ...leaves(t[2])]);

export function insert(t: Tree, at: string, k: string, dir: Dir, before: boolean): Tree {
  if (typeof t === 'string') return t === at ? (before ? [dir, k, t] : [dir, t, k]) : t;
  return node(t[0], insert(t[1], at, k, dir, before), insert(t[2], at, k, dir, before), t[3]);
}

export function remove(t: Tree, k: string): Tree {
  if (typeof t === 'string') return t;
  if (t[1] === k) return t[2];
  if (t[2] === k) return t[1];
  return node(t[0], remove(t[1], k), remove(t[2], k), t[3]);
}

export function heir(t: Tree, k: string): string | null {
  if (typeof t === 'string') return null;
  if (t[1] === k) return leaves(t[2])[0];
  if (t[2] === k) return leaves(t[1])[0];
  return heir(t[1], k) ?? heir(t[2], k);
}

export const rename = (t: Tree, from: string, to: string): Tree => (typeof t === 'string' ? (t === from ? to : t) : node(t[0], rename(t[1], from, to), rename(t[2], from, to), t[3]));

export function validTree(t: unknown): t is Tree {
  const seen = new Set<string>();
  const ok = (n: unknown): boolean => {
    if (typeof n === 'string') return !!n && !seen.has(n) && !!seen.add(n);
    return Array.isArray(n) && (n.length === 3 || (n.length === 4 && typeof n[3] === 'number' && Number.isFinite(n[3]) && n[3] > 0 && n[3] < 1)) && (n[0] === 'row' || n[0] === 'col') && ok(n[1]) && ok(n[2]);
  };
  return ok(t) && seen.has(MAIN) && seen.size <= MAX_PANES;
}

export function sideAt(r: DOMRect, x: number, y: number): Side {
  const fx = (x - r.left) / r.width, fy = (y - r.top) / r.height, edge = Math.min(fx, 1 - fx, fy, 1 - fy);
  if (edge > 0.25) return 'mid';
  return edge === fx ? 'left' : edge === 1 - fx ? 'right' : edge === fy ? 'top' : 'bottom';
}

export function sideBox(r: DOMRect, s: Side) {
  if (s === 'mid') return { left: r.left, top: r.top, width: r.width, height: r.height };
  const wide = s === 'left' || s === 'right';
  return { left: r.left + (s === 'right' ? r.width / 2 : 0), top: r.top + (s === 'bottom' ? r.height / 2 : 0), width: wide ? r.width / 2 : r.width, height: wide ? r.height : r.height / 2 };
}

export function build(t: Tree, el: (k: string) => HTMLElement, onResize?: () => void): HTMLElement {
  if (typeof t === 'string') {
    const e = el(t);
    e.style.flexGrow = '';
    return e;
  }
  const d = document.createElement('div');
  d.className = `oc-sp spl sp-${t[0]}`;
  d.dataset.dir = t[0];
  const a = build(t[1], el, onResize);
  const b = build(t[2], el, onResize);
  const r = ratioOf(t);
  a.style.flexGrow = String(r);
  b.style.flexGrow = String(1 - r);
  const gut = document.createElement('div');
  gut.className = 'gut oc-split-grip';
  gut.dataset.dir = t[0];
  gut.title = t[0] === 'row' ? 'Resize\nDrag to resize the split horizontally.' : 'Resize\nDrag to resize the split vertically.';
  gut.addEventListener('pointerdown', (e: PointerEvent) => {
    if (e.button !== 0) return;
    const row = t[0] === 'row';
    const size = (x: HTMLElement) => (row ? x.getBoundingClientRect().width : x.getBoundingClientRect().height);
    const from = size(a), total = from + size(b);
    if (total <= 0) return;
    const min = Math.min(MIN_PANE, total * 0.25);
    gut.classList.add('drag');
    dragSplit(
      e,
      gut,
      row ? 'x' : 'y',
      min - from,
      total - min - from,
      (delta) => {
        const px = Math.min(total - min, Math.max(min, from + delta));
        const next = clamp(px / total);
        t[3] = next;
        a.style.flexGrow = String(next);
        b.style.flexGrow = String(1 - next);
        onResize?.();
      },
      () => gut.classList.remove('drag'),
    );
  });
  gut.addEventListener('dblclick', () => {
    t[3] = 0.5;
    a.style.flexGrow = '0.5';
    b.style.flexGrow = '0.5';
    onResize?.();
  });
  d.append(a, gut, b);
  return d;
}

export function landHint() {
  const land = document.createElement('div');
  land.className = 'rs-land oc-land';
  return {
    show(b: { left: number; top: number; width: number; height: number }) {
      land.style.cssText = `left:0;top:0;width:${b.width}px;height:${b.height}px;transform:translate3d(${b.left}px, ${b.top}px, 0)`;
      if (!land.isConnected) document.body.append(land);
    },
    hide: () => land.remove(),
  };
}
