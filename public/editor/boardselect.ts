import { grow, lineMeets, meets, NS, pathPoints, r1, resizeBox, shiftPath, union } from './boardfile.ts';
import type { Box, createCanvas, Drawn } from './boardfile.ts';

export type Change = { el: Element; from: Record<string, string>; to: Record<string, string> };
type Canvas = ReturnType<typeof createCanvas>;
type Point = { clientX: number; clientY: number };

const CORNERS = ['nw', 'ne', 'sw', 'se'];
const HANDLE = 10;
const NEAR = 6, NEAR_TOUCH = 14;
const SLACK = 4;
const SMALL = 16;

export const isPhoto = (el: Element) => el.localName === 'image';
const attrsOf = (el: Element, names: string[]) => Object.fromEntries(names.map((k) => [k, el.getAttribute(k) || '0']));
export const putAttrs = (el: Element, attrs: Record<string, string>) => Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
const spanOf = (b: Box) => ({ x: String(b.x), y: String(b.y), width: String(b.w), height: String(b.h) });
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function shifted(el: Element, dx: number, dy: number): Change {
  const from = attrsOf(el, isPhoto(el) ? ['x', 'y'] : ['d']);
  return { el, from, to: isPhoto(el) ? { x: String(r3(Number(from.x) + dx)), y: String(r3(Number(from.y) + dy)) } : { d: shiftPath(from.d, dx, dy) } };
}
export function boxOfDrawn(el: Element): Box {
  if (isPhoto(el)) {
    const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((k) => Number(el.getAttribute(k)));
    return { x, y, w, h };
  }
  const b = (el as SVGGraphicsElement).getBBox();
  return grow({ x: b.x, y: b.y, w: b.width, h: b.height }, (Number(el.getAttribute('stroke-width')) || 0) / 2);
}

export function createSelect({ svg, ink, canvas, onChange }: { svg: SVGSVGElement; ink: SVGGElement; canvas: Canvas; onChange: (changes: Change[]) => void }) {
  const { cam } = canvas;
  const sel = new Set<Element>();
  let whole: Box | null = null;
  const layer = document.createElementNS(NS, 'g');
  layer.setAttribute('class', 'bd-sel');
  svg.append(layer);

  const make = (tag: string, cls: string, b: Box) => {
    const el = document.createElementNS(NS, tag);
    el.setAttribute('class', cls);
    putAttrs(el, spanOf(b));
    return el;
  };
  function sizeHandles() {
    const s = HANDLE / cam.z, tiny = !!whole && Math.min(whole.w, whole.h) * cam.z < 2.5 * HANDLE;
    for (const el of layer.querySelectorAll<SVGElement>('[data-corner]')) {
      const c = el.dataset.corner!, b = whole!;
      el.style.display = tiny && c !== 'se' ? 'none' : '';
      putAttrs(el, spanOf({ x: (c.includes('w') ? b.x : b.x + b.w) - (tiny ? 0 : s / 2), y: (c.includes('n') ? b.y : b.y + b.h) - (tiny ? 0 : s / 2), w: s, h: s }));
    }
  }
  function draw() {
    const boxes = [...sel].map(boxOfDrawn);
    whole = boxes.length ? boxes.reduce(union) : null;
    layer.removeAttribute('transform');
    layer.replaceChildren(...boxes.map((b) => make('rect', boxes.length > 1 ? 'one' : 'all', b)));
    if (boxes.length > 1) layer.append(make('rect', 'all', whole!));
    const [only] = sel;
    if (sel.size === 1 && isPhoto(only))
      for (const c of CORNERS) {
        const h = make('rect', 'corner', whole!);
        h.dataset.corner = c;
        layer.append(h);
      }
    sizeHandles();
  }
  function choose(els: Iterable<Element>) {
    const next = [...els];
    if (next.length === sel.size && next.every((el) => sel.has(el))) return;
    sel.clear();
    for (const el of next) sel.add(el);
    draw();
  }
  function refresh(shown?: Element[]) {
    const next = (shown || [...sel]).filter((el) => el.parentNode === ink);
    sel.clear();
    for (const el of next) sel.add(el);
    draw();
  }
  const list = () => [...ink.children].filter((el) => sel.has(el)) as Drawn[];

  function itemAt(e: Point & { pointerType?: string }): Element | null {
    const near = e.pointerType === 'touch' ? NEAR_TOUCH : NEAR;
    for (let k = -1; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2, r = k < 0 ? 0 : near;
      const hit = document.elementsFromPoint(e.clientX + Math.cos(a) * r, e.clientY + Math.sin(a) * r).find((el) => el.parentNode === ink);
      if (hit) return hit;
    }
    return null;
  }
  const inWhole = (e: Point) => {
    const [x, y] = canvas.worldRaw(e);
    return !!whole && meets(whole, { x, y, w: 0, h: 0 });
  };

  function resize(e: PointerEvent, corner: string) {
    const [el] = sel, was = boxOfDrawn(el), from = spanOf(was), [x0, y0] = canvas.worldRaw(e);
    let to = from;
    canvas.drag(e, {
      move(ev) {
        const [x, y] = canvas.worldRaw(ev), b = resizeBox(was, corner, x - x0, y - y0, SMALL / cam.z);
        to = spanOf({ x: r3(b.x), y: r3(b.y), w: r3(b.w), h: r3(b.h) });
        putAttrs(el, to);
        draw();
      },
      end(ok) {
        if (ok && to !== from) return onChange([{ el, from, to }]);
        putAttrs(el, from);
        draw();
      },
      esc: () => true,
    });
  }
  function move(e: PointerEvent, onTap: () => void) {
    const start = canvas.world(e), els = list();
    let by: number[] | null = null;
    canvas.drag(e, {
      move(ev) {
        if (!by && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < SLACK) return;
        const [x, y] = canvas.world(ev);
        by = [r1(x - start[0]), r1(y - start[1])];
        for (const el of [...els, layer]) el.setAttribute('transform', `translate(${by[0]} ${by[1]})`);
      },
      end(ok) {
        for (const el of [...els, layer]) el.removeAttribute('transform');
        if (!by) return void (ok && onTap());
        const [dx, dy] = by;
        if (ok && (dx || dy)) onChange(els.map((el) => shifted(el, dx, dy)));
      },
      esc: () => true,
    });
  }
  function lasso(e: PointerEvent, keep: boolean) {
    const [x0, y0] = canvas.worldRaw(e), before = [...sel], base = keep ? before : [];
    let all: { el: Element; box: Box; pts: number[][] | null }[] | null = null, rect: SVGElement | null = null;
    canvas.drag(e, {
      move(ev) {
        if (!all && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < SLACK) return;
        all ??= [...ink.children].map((el) => ({ el, box: boxOfDrawn(el), pts: isPhoto(el) ? null : pathPoints(el.getAttribute('d') || '') }));
        const [x, y] = canvas.worldRaw(ev), b = { x: Math.min(x, x0), y: Math.min(y, y0), w: Math.abs(x - x0), h: Math.abs(y - y0) };
        const hits = all.filter(({ box, pts }) => meets(b, box) && (!pts || pts.some((p, i) => lineMeets(b, pts[i - 1] || p, p))));
        choose(new Set([...base, ...hits.map((h) => h.el)]));
        rect ??= make('rect', 'lasso', b);
        putAttrs(rect, spanOf(b));
        layer.append(rect);
      },
      end(ok) {
        rect?.remove();
        if (!ok) choose(before);
        else if (!all) choose(base);
      },
      esc: () => true,
    });
  }

  return {
    list,
    size: () => sel.size,
    box: () => whole,
    has: (el: Element) => sel.has(el),
    choose,
    refresh,
    clear: () => choose([]),
    zoomed: sizeHandles,
    itemAt,
    down(e: PointerEvent) {
      const corner = (e.target as Element).closest<SVGElement>('[data-corner]')?.dataset.corner;
      if (corner) return resize(e, corner);
      const add = e.shiftKey || e.ctrlKey || e.metaKey, hit = itemAt(e);
      if (!hit && (add || !inWhole(e))) return lasso(e, add);
      const had = !!hit && sel.has(hit);
      if (hit && !had) choose(add ? [...sel, hit] : [hit]);
      move(e, () => {
        if (!hit) choose([]);
        else if (!add) choose([hit]);
        else if (had) choose([...sel].filter((el) => el !== hit));
      });
    },
  };
}
