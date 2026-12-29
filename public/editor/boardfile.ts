import { track } from '../base/util.ts';

export const W = 1600;
export const H = 1000;
export const NS = 'http://www.w3.org/2000/svg';
export const PAD = 60;
export type Box = { x: number; y: number; w: number; h: number };

export const r1 = (v: number) => Math.round(v * 10) / 10;

export function flatToPoints(d: number[]): number[][] {
  const pts: number[][] = [];
  for (let i = 0; i + 1 < d.length; i += 2) pts.push([d[i], d[i + 1]]);
  return pts;
}

export function pointsToFlat(pts: number[][]): number[] {
  const out: number[] = [];
  for (const [x, y] of pts) out.push(x, y);
  return out;
}

export function pathOf(pts: number[][], smooth = true): string {
  if (!pts.length) return '';
  if (pts.length === 1) {
    const [x, y] = pts[0];
    return smooth ? `M${x} ${y}l0.01 0` : `M${x} ${y}l.01 0`;
  }
  if (!smooth) {
    let d = `M${pts[0][0]} ${pts[0][1]}`;
    for (let i = 1; i < pts.length; i++) d += ` L${pts[i][0]} ${pts[i][1]}`;
    return d;
  }
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[i];
    const [nx, ny] = pts[i + 1];
    d += `Q${x} ${y} ${r1((x + nx) / 2)} ${r1((y + ny) / 2)}`;
  }
  const [lx, ly] = pts[pts.length - 1];
  return d + `L${lx} ${ly}`;
}

export function pointsBox(pts: number[][], pad = 0): Box | null {
  if (!pts.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return grow({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, pad);
}

export function hitFlat(d: number[], x: number, y: number, radius: number): boolean {
  for (let i = 0; i + 1 < d.length; i += 2) {
    if (Math.hypot(d[i] - x, d[i + 1] - y) < radius) return true;
  }
  return false;
}

export function makeStroke({
  pts,
  color,
  width,
  opacity = 1,
  smooth = true,
  id,
  el = document.createElementNS(NS, 'path'),
}: {
  pts: number[][];
  color: string;
  width: number;
  opacity?: number;
  smooth?: boolean;
  id?: string;
  el?: SVGPathElement;
}): SVGPathElement {
  if (id != null) el.dataset.i = id;
  el.setAttribute('fill', 'none');
  el.setAttribute('stroke', color);
  el.setAttribute('stroke-width', String(width));
  el.setAttribute('stroke-linecap', 'round');
  el.setAttribute('stroke-linejoin', 'round');
  if (opacity < 1) el.setAttribute('stroke-opacity', String(opacity));
  else el.removeAttribute('stroke-opacity');
  el.setAttribute('d', pathOf(pts, smooth));
  return el;
}

export type History<T> = {
  push(op: T): void;
  undo(): boolean;
  redo(): boolean;
  clear(): void;
  last(): T | undefined;
  canUndo(): boolean;
  canRedo(): boolean;
  size(): { undo: number; redo: number };
};

export function createHistory<T>({
  limit = 200,
  apply,
  onChange,
}: {
  limit?: number;
  apply: (op: T, back: boolean) => void;
  onChange?: () => void;
}): History<T> {
  let undoStack: T[] = [];
  let redoStack: T[] = [];
  return {
    push(op: T) {
      undoStack.push(op);
      if (undoStack.length > limit) undoStack.shift();
      redoStack = [];
      onChange?.();
    },
    undo() {
      const op = undoStack.pop();
      if (!op) return false;
      apply(op, true);
      redoStack.push(op);
      onChange?.();
      return true;
    },
    redo() {
      const op = redoStack.pop();
      if (!op) return false;
      apply(op, false);
      undoStack.push(op);
      onChange?.();
      return true;
    },
    clear() {
      undoStack = [];
      redoStack = [];
    },
    last: () => undoStack.at(-1),
    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    size: () => ({ undo: undoStack.length, redo: redoStack.length }),
  };
}

export type Camera = {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  setSize(w: number, h: number, keepCenter?: boolean): void;
  toWorld(px: number, py: number): number[];
  toLocal(wx: number, wy: number): number[];
  zoomAt(factor: number, px?: number, py?: number): void;
  panBy(dx: number, dy: number): void;
  fit(box: Box | null, pad?: number, opts?: { center?: boolean; fallback?: Box; maxZoom?: number }): void;
  wheel(e: { deltaX: number; deltaY: number; deltaMode?: number; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }, px: number, py: number, smartPan?: boolean): void;
  zoomText(): string;
  render(): void;
};

export function createCamera({
  zMin,
  zMax,
  onView,
}: {
  zMin: number;
  zMax: number;
  onView?: (cam: Camera) => void;
}): Camera {
  const cam: Camera = {
    x: 0,
    y: 0,
    z: 1,
    w: 1,
    h: 1,
    setSize(w: number, h: number, keepCenter = false) {
      if (w <= 0 || h <= 0) return;
      if (keepCenter) {
        cam.x += cam.w / cam.z / 2 - w / cam.z / 2;
        cam.y += cam.h / cam.z / 2 - h / cam.z / 2;
      }
      cam.w = w;
      cam.h = h;
    },
    toWorld: (px: number, py: number) => [cam.x + px / cam.z, cam.y + py / cam.z],
    toLocal: (wx: number, wy: number) => [(wx - cam.x) * cam.z, (wy - cam.y) * cam.z],
    zoomAt(factor: number, px = cam.w / 2, py = cam.h / 2) {
      const z = Math.min(zMax, Math.max(zMin, cam.z * factor));
      cam.x += px / cam.z - px / z;
      cam.y += py / cam.z - py / z;
      cam.z = z;
      cam.render();
    },
    panBy(dx: number, dy: number) {
      cam.x -= dx / cam.z;
      cam.y -= dy / cam.z;
      cam.render();
    },
    fit(box: Box | null, pad = PAD, { center = true, fallback, maxZoom = 1 }: { center?: boolean; fallback?: Box; maxZoom?: number } = {}) {
      const b = box || fallback;
      if (!b) {
        cam.x = 0;
        cam.y = 0;
        cam.z = 1;
        return cam.render();
      }
      const z = Math.min(maxZoom, Math.max(zMin, Math.min(cam.w / (b.w + 2 * pad), cam.h / (b.h + 2 * pad))));
      cam.z = z;
      if (center) {
        cam.x = b.x + b.w / 2 - cam.w / z / 2;
        cam.y = b.y + b.h / 2 - cam.h / z / 2;
      } else {
        cam.x = b.x - pad / z;
        cam.y = b.y - pad / z;
      }
      cam.render();
    },
    wheel(e, px: number, py: number, smartPan = false) {
      if (!smartPan) {
        return cam.zoomAt(Math.exp(-e.deltaY * 0.0015), px, py);
      }
      const mouseWheel = e.deltaMode === 1 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50 && Number.isInteger(e.deltaY));
      if (e.ctrlKey || e.metaKey || (mouseWheel && !e.shiftKey)) {
        return cam.zoomAt(Math.exp(-Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY) * (e.ctrlKey ? 0.01 : 0.0015), 0.5)), px, py);
      }
      const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
      const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
      cam.x += dx / cam.z;
      cam.y += dy / cam.z;
      cam.render();
    },
    zoomText() {
      const pct = cam.z * 100;
      return `${pct >= 10 ? Math.round(pct) : +pct.toPrecision(2)}%`;
    },
    render() {
      onView?.(cam);
    },
  };
  return cam;
}

export function createCanvas({
  stage,
  ink,
  zMin,
  zMax,
  smooth = true,
  minDist = 1.5,
  panClass = 'panning',
  spaceClass = 'can-pan',
  onView,
}: {
  stage: HTMLElement;
  ink: SVGElement;
  zMin: number;
  zMax: number;
  smooth?: boolean;
  minDist?: number;
  panClass?: string;
  spaceClass?: string;
  onView: (cam: Camera) => void;
}) {
  const cam = createCamera({ zMin, zMax, onView });
  let space = false;
  let stopActive: (() => void) | null = null;
  const touches = new Map<number, number[]>();
  let pinch: { d: number; m: number[] } | null = null;

  const local = (e: { clientX: number; clientY: number }) => {
    const r = stage.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const worldRaw = (e: { clientX: number; clientY: number }) => {
    const [px, py] = local(e);
    return cam.toWorld(px, py);
  };
  const world = (e: { clientX: number; clientY: number }) => worldRaw(e).map(r1);

  const setSpace = (on: boolean) => {
    space = on;
    stage.classList.toggle(spaceClass, on);
  };
  const clearPinch = () => {
    touches.clear();
    pinch = null;
    removeEventListener('blur', clearPinch);
  };

  function cancel() {
    const fn = stopActive;
    stopActive = null;
    fn?.();
  }

  function drag(e: PointerEvent, { move, end, esc }: { move: (ev: PointerEvent) => void; end?: (ok: boolean) => void; esc?: () => boolean }) {
    const stop = track(e, {
      move,
      esc,
      end(ok) {
        if (stopActive === stop) stopActive = null;
        end?.(ok);
      },
    });
    stopActive = stop;
    return stop;
  }

  function pan(e: PointerEvent, onEnd?: () => void) {
    let prev = local(e);
    stage.classList.add(panClass);
    return drag(e, {
      move(ev) {
        const p = local(ev);
        cam.panBy(p[0] - prev[0], p[1] - prev[1]);
        prev = p;
      },
      end() {
        stage.classList.remove(panClass);
        onEnd?.();
      },
    });
  }

  function draw(
    e: PointerEvent,
    {
      color,
      width,
      opacity = 1,
      id,
      onEnd,
    }: {
      color: string;
      width: number;
      opacity?: number;
      id?: string;
      onEnd?: (el: SVGPathElement, pts: number[][], ok: boolean) => void;
    },
  ) {
    const pts = [world(e)];
    const el = makeStroke({ pts, color, width, opacity, smooth, id });
    ink.append(el);
    let cancelled = false;
    const stop = track(e, {
      move(ev) {
        const list = ev.getCoalescedEvents?.() || [ev];
        let added = false;
        for (const ce of list) {
          const p = world(ce);
          const [lx, ly] = pts[pts.length - 1];
          if (Math.hypot(p[0] - lx, p[1] - ly) * cam.z >= minDist) {
            pts.push(p);
            added = true;
          }
        }
        if (added) el.setAttribute('d', pathOf(pts, smooth));
      },
      end(ok) {
        if (stopActive === stop) stopActive = null;
        if (cancelled) return;
        onEnd?.(el, pts, ok);
      },
    });
    const abort = () => {
      cancelled = true;
      el.remove();
      stop();
    };
    stopActive = abort;
    return abort;
  }

  function erase(e: PointerEvent, { onAt, onEnd }: { onAt: (ev: PointerEvent) => void; onEnd?: (ok: boolean) => void }) {
    onAt(e);
    return drag(e, { move: onAt, end: onEnd });
  }

  function bindPinch() {
    stage.addEventListener('pointermove', (e) => {
      if (!pinch || !touches.has(e.pointerId)) return;
      touches.set(e.pointerId, local(e));
      const [a, b] = [...touches.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      cam.x -= (m[0] - pinch.m[0]) / cam.z;
      cam.y -= (m[1] - pinch.m[1]) / cam.z;
      cam.zoomAt(d / (pinch.d || d), m[0], m[1]);
      pinch = { d, m };
    });
    const drop = (e: PointerEvent) => {
      if (touches.delete(e.pointerId) && touches.size < 2) pinch = null;
      if (!touches.size) removeEventListener('blur', clearPinch);
    };
    stage.addEventListener('pointerup', drop);
    stage.addEventListener('pointercancel', drop);
    stage.addEventListener('lostpointercapture', drop);
  }

  function touchDown(e: PointerEvent): boolean {
    if (e.pointerType !== 'touch') return false;
    addEventListener('blur', clearPinch);
    touches.set(e.pointerId, local(e));
    if (touches.size === 2) {
      cancel();
      const [a, b] = [...touches.values()];
      pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
      return true;
    }
    return touches.size > 2;
  }

  function bindWheel({ ignore, smartPan = false }: { ignore?: string; smartPan?: boolean } = {}) {
    stage.addEventListener(
      'wheel',
      (e) => {
        if (ignore && (e.target as Element).closest(ignore)) return;
        e.preventDefault();
        const [px, py] = local(e);
        cam.wheel(e, px, py, smartPan);
      },
      { passive: false },
    );
  }

  return {
    cam,
    local,
    world,
    worldRaw,
    space: () => space,
    setSpace,
    busy: () => !!stopActive,
    drag,
    pan,
    draw,
    erase,
    cancel,
    bindPinch,
    touchDown,
    bindWheel,
  };
}

const GAP = 16, ROOM = 0.6, LEAST = 60;
export function layPics(sizes: { w: number; h: number }[], view: Box, z: number, at: number[] | null, dpr = 1): Box[] {
  const cols = Math.ceil(Math.sqrt(sizes.length)), rows: Box[][] = [], gap = GAP / z;
  const maxW = (view.w * ROOM) / cols, maxH = (view.h * ROOM) / Math.ceil(sizes.length / cols);
  let y = 0, wide = 0;
  for (let i = 0; i < sizes.length; i += cols) {
    let x = 0;
    const row = sizes.slice(i, i + cols).map(({ w, h }) => {
      const k = Math.min(Math.max(1 / dpr, LEAST / Math.max(w, h)) / z, maxW / w, maxH / h), b = { x, y, w: w * k, h: h * k };
      x += b.w + gap;
      return b;
    });
    rows.push(row);
    y += Math.max(...row.map((b) => b.h)) + gap;
    wide = Math.max(wide, x - gap);
  }
  const tall = y - gap, [cx, cy] = at || [view.x + view.w / 2, view.y + view.h / 2];
  const inside = (v: number, size: number, from: number, room: number) => Math.max(from, Math.min(v - size / 2, from + room - size));
  const x0 = inside(cx, wide, view.x, view.w), y0 = inside(cy, tall, view.y, view.h), r = (v: number) => Math.round(v * 1000) / 1000;
  return rows.flat().map((b) => ({ x: r(b.x + x0), y: r(b.y + y0), w: r(b.w), h: r(b.h) }));
}

export function resizeBox(b: Box, corner: string, dx: number, dy: number, min: number): Box {
  const left = corner.includes('w'), top = corner.includes('n');
  const along = ((left ? -dx : dx) * b.w + (top ? -dy : dy) * b.h) / (b.w ** 2 + b.h ** 2);
  const k = Math.max(Math.min(1, min / b.w), 1 + along), w = b.w * k, h = b.h * k;
  return { x: left ? b.x + b.w - w : b.x, y: top ? b.y + b.h - h : b.y, w, h };
}

export const meets = (a: Box, b: Box) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
export function lineMeets(b: Box, [x0, y0]: number[], [x1, y1]: number[]) {
  let from = 0, to = 1;
  for (const [p, d, lo, hi] of [[x0, x1 - x0, b.x, b.x + b.w], [y0, y1 - y0, b.y, b.y + b.h]]) {
    if (!d) {
      if (p < lo || p > hi) return false;
      continue;
    }
    const s = (lo - p) / d, t = (hi - p) / d;
    from = Math.max(from, Math.min(s, t));
    to = Math.min(to, Math.max(s, t));
  }
  return from <= to;
}

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const NUM = /^(?:\d{1,9}(?:\.\d{1,9})?|\.\d{1,9})$/;
const PEN: Record<string, RegExp> = {
  d: /^[MmLlHhVvCcSsQqTtAaZz\d\s.,+-]+$/,
  fill: /^none$/,
  stroke: HEX,
  'stroke-width': NUM,
  'stroke-linecap': /^(?:round|butt|square)$/,
  'stroke-linejoin': /^(?:round|bevel|miter)$/,
  'stroke-opacity': NUM,
};
const FRAME = /^(?:xmlns|xmlns:.*|xml:space|data-mind|viewBox|width|height|x|y|version|preserveAspectRatio)$/;
const PLAIN = /^(?:id|class|font-family|font-size|font-weight)$/;
const UNSEEN = new Set(['defs', 'style', 'symbol', 'clipPath', 'mask', 'marker', 'pattern', 'linearGradient', 'radialGradient', 'filter', 'script', 'title', 'desc', 'metadata']);
const PIC = /^data:image\/svg\+xml;base64,/, PHOTO = /^data:image\/(?:png|jpeg|gif|webp);base64,/;
const SIZES: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };

function boxOf([x, y, w, h]: number[]): Box | null {
  return [x, y, w, h].every((v) => Number.isFinite(v) && Math.abs(v) < 1e9) && w > 0 && h > 0 ? { x, y, w, h } : null;
}
export function union(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}
export const grow = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, w: b.w + 2 * by, h: b.h + 2 * by });
const FOREIGN: Box = grow({ x: 0, y: 0, w: W, h: H }, PAD);

function inherited(ink: Element) {
  const names = new Set<string>();
  for (let el: Element | null = ink; el; el = el.parentElement) for (const { name } of el.attributes) if (!FRAME.test(name) && !PLAIN.test(name)) names.add(name);
  return [...names];
}
export function isPacked(href: string, kind = PHOTO) {
  const head = kind.exec(href)?.[0], data = head ? href.slice(head.length) : '';
  return !!data && !/[^A-Za-z0-9+/]/.test(data.replace(/={1,2}$/, ''));
}
function strokeOf(el: Element, above: string[]) {
  if (el.namespaceURI !== NS || el.localName !== 'path' || el.firstElementChild) return null;
  const p = document.createElementNS(NS, 'path');
  for (const { name, value } of el.attributes) {
    if (name === 'xmlns') continue;
    if (!Object.hasOwn(PEN, name) || !PEN[name].test(value)) return null;
    p.setAttribute(name, value);
  }
  if (!['d', 'fill', 'stroke', ...above].every((k) => p.hasAttribute(k))) return null;
  return p;
}

const PHOTO_ATTR = /^(?:xmlns(?::xlink)?|x|y|width|height|href|xlink:href)$/;
function photoOf(el: Element, above: string[]) {
  if (el.namespaceURI !== NS || el.localName !== 'image' || el.firstElementChild) return null;
  if (![...el.attributes].every((a) => PHOTO_ATTR.test(a.name)) || !above.every((k) => Object.hasOwn(PEN, k))) return null;
  const href = el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? '', b = placeOf(el);
  return b && isPacked(href) ? picture(href, b) : null;
}

const placeOf = (el: Element) => boxOf([el.getAttribute('x') ?? 0, el.getAttribute('y') ?? 0, el.getAttribute('width') || NaN, el.getAttribute('height') || NaN].map(Number));
export function picture(href: string, b: Box) {
  const el = document.createElementNS(NS, 'image');
  for (const [k, v] of Object.entries({ x: b.x, y: b.y, width: b.w, height: b.h })) el.setAttribute(k, String(v));
  el.setAttribute('href', href);
  return el;
}
function savedPicture(els: Element[]) {
  const [el] = els, href = el?.getAttribute('href') || '';
  if (els.length !== 1 || el.namespaceURI !== NS || el.localName !== 'image' || !isPacked(href, PIC)) return null;
  const b = placeOf(el);
  return b && picture(href, b);
}
function pictureOf(node: Node, b: Box) {
  const doc = document.implementation.createDocument(NS, 'svg');
  const root = doc.documentElement;
  const font = getComputedStyle(document.body);
  for (const [k, v] of Object.entries({ viewBox: `${b.x} ${b.y} ${b.w} ${b.h}`, width: b.w, height: b.h, 'font-family': font.fontFamily, 'font-size': font.fontSize })) root.setAttribute(k, String(v));
  root.append(doc.importNode(node, true));
  const bytes = new TextEncoder().encode(new XMLSerializer().serializeToString(doc));
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return picture('data:image/svg+xml;base64,' + btoa(bin), b);
}

const NUMBER = '([-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[-+]?\\d+)?)[\\s,]*';
const ARC = new RegExp(NUMBER.repeat(3) + '([01])[\\s,]*([01])[\\s,]*' + NUMBER.repeat(2), 'gi');
function pathSteps(d: string): [string, number[]][] {
  return [...d.matchAll(/([mlhvcsqtaz])([^mlhvcsqtaz]*)/gi)].map(([, c, rest]) => {
    if (c === 'a' || c === 'A') rest = rest.replace(ARC, '$1 $2 $3 $4 $5 $6 $7 ');
    return [c, (rest.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || []).map(Number)];
  });
}
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
export function shiftPath(d: string, dx: number, dy: number) {
  let first = true;
  return pathSteps(d).map(([c, v]) => {
    const k = c.toLowerCase(), n = SIZES[k];
    const out = v.map((num, i) => {
      if (c === k && !(first && i < 2)) return num;
      if (k === 'a' && i % n < 5) return num;
      const down = k === 'v' || (k !== 'h' && (k === 'a' ? i % n === 6 : i % 2 === 1));
      return r4(num + (down ? dy : dx));
    });
    first = false;
    return c + out.join(' ');
  }).join('');
}
export function pathPoints(d: string) {
  const out: number[][] = [];
  let x = 0, y = 0, sx = 0, sy = 0;
  for (const [c, v] of pathSteps(d)) {
    const k = c.toLowerCase(), rel = c === k, n = SIZES[k];
    if (k === 'z') [x, y] = [sx, sy];
    for (let i = 0; n && i + n <= v.length; i += n) {
      const ox = rel ? x : 0, oy = rel ? y : 0;
      if (k === 'h') x = ox + v[i];
      else if (k === 'v') y = oy + v[i];
      else {
        for (let j = k === 'a' ? 5 : 0; j < n; j += 2) out.push([ox + v[i + j], oy + v[i + j + 1]]);
        if (k === 'a') for (const s of [-2, 2]) out.push([ox + v[i + 5] + s * v[i], oy + v[i + 6] + s * v[i + 1]]);
        x = ox + v[i + n - 2];
        y = oy + v[i + n - 1];
      }
      out.push([x, y]);
      if (k === 'm' && !i) [sx, sy] = [x, y];
    }
  }
  return out;
}
function pointsOf(el: Element): number[][] {
  const n = (k: string) => parseFloat(el.getAttribute(k) || '') || 0;
  const box = (x: number, y: number, w: number, h: number) => [[x, y], [x + w, y], [x, y + h], [x + w, y + h]];
  const rx = n('r') || n('rx'), ry = n('r') || n('ry');
  switch (el.localName) {
    case 'rect': case 'image': case 'use': case 'foreignObject': case 'svg': return box(n('x'), n('y'), n('width'), n('height'));
    case 'circle': case 'ellipse': return box(n('cx') - rx, n('cy') - ry, 2 * rx, 2 * ry);
    case 'line': return [[n('x1'), n('y1')], [n('x2'), n('y2')]];
    case 'polyline': case 'polygon': return pathPoints('M' + (el.getAttribute('points') || '').replace(/[^\d\s.,+-]/g, ' '));
    case 'path': return pathPoints(el.getAttribute('d') || '');
    case 'text': {
      const size = parseFloat(el.closest('[font-size]')?.getAttribute('font-size') || '') || 16;
      return box(n('x'), n('y') - size, size * 0.7 * (el.textContent || '').trim().length, size * 1.3);
    }
  }
  return [];
}
function moved(el: Element, m: DOMMatrix) {
  const list = el.namespaceURI === NS ? (el as SVGGraphicsElement).transform?.baseVal : null;
  if (list) for (const t of list) m = m.multiply(t.matrix);
  return m;
}
function extent(tops: Element[]): Box | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const walk = (el: Element, m: DOMMatrix) => {
    if (el.namespaceURI !== NS || UNSEEN.has(el.localName)) return;
    m = moved(el, m);
    for (const [px, py] of pointsOf(el)) {
      const x = m.a * px + m.c * py + m.e, y = m.b * px + m.d * py + m.f;
      if (!Number.isFinite(x + y)) continue;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    if (el.localName !== 'svg') for (const c of el.children) walk(c, m);
  };
  for (const top of tops) {
    const above: Element[] = [];
    for (let el = top.parentElement; el; el = el.parentElement) above.unshift(el);
    walk(top, above.reduce((m, el) => moved(el, m), new DOMMatrix()));
  }
  return boxOf([x0, y0, x1 - x0 || 1, y1 - y0 || 1]);
}
function layerBox(root: Element, shown: Element[]): Box {
  const own = boxOf((root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number));
  const b = !own ? FOREIGN : shown.some((g) => [...g.children].some((el) => el.localName === 'svg')) ? union(own, FOREIGN) : own;
  const e = extent(shown);
  if (!e || (e.x >= b.x && e.y >= b.y && e.x + e.w <= b.x + b.w && e.y + e.h <= b.y + b.h)) return b;
  const u = union(b, grow(e, PAD)), x = Math.floor(u.x), y = Math.floor(u.y);
  return boxOf([x, y, Math.ceil(u.x + u.w) - x, Math.ceil(u.y + u.h) - y]) || b;
}
function layerOf(root: Element, ink: Element | null, under: Element | null) {
  const shown = [under, ink].filter((g): g is Element => !!g?.children.length);
  if (!shown.length) return null;
  const kept = !ink?.children.length && savedPicture([...under!.children]);
  if (kept) return kept;
  const b = layerBox(root, shown);
  const bg = root.querySelector('rect.bg');
  if (bg && !shown.some((g) => g.contains(bg))) bg.remove();
  const make = (tag: string) => root.ownerDocument.createElementNS(NS, tag);
  const all = make('g'), aside = make('defs');
  const sort = (el: Element) => {
    for (const c of [...el.children]) {
      if (shown.includes(c)) continue;
      if (shown.some((g) => c.contains(g))) sort(c);
      else aside.append(c);
    }
  };
  sort(root);
  for (const { name, value } of root.attributes) if (!FRAME.test(name) && !name.includes(':')) all.setAttribute(name, value);
  all.append(...(aside.children.length ? [aside] : []), ...root.childNodes);
  return pictureOf(all, b);
}
function foreign(root: Element) {
  const g = root.ownerDocument.createElementNS(NS, 'svg');
  for (const a of ['viewBox', 'width', 'height', 'preserveAspectRatio']) if (root.hasAttribute(a)) g.setAttribute(a, root.getAttribute(a)!);
  if (!g.hasAttribute('viewBox') && root.hasAttribute('width')) g.setAttribute('viewBox', `0 0 ${parseFloat(root.getAttribute('width')!)} ${parseFloat(root.getAttribute('height') as string)}`);
  g.setAttribute('width', String(W));
  g.setAttribute('height', String(H));
  for (const n of [...root.childNodes]) g.append(n);
  return pictureOf(g, FOREIGN);
}

export type Drawn = SVGPathElement | SVGImageElement;
export function readBoard(text: string): { fill: string; items: Drawn[]; pic: SVGImageElement | null } {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (root?.localName !== 'svg' || doc.querySelector('parsererror')) return { fill: '', items: [], pic: null };
  if (root.getAttribute('data-mind') !== 'board') return { fill: '#ffffff', items: [], pic: foreign(root) };
  const fill = root.querySelector('rect.bg')?.getAttribute('fill') || '';
  const ink = root.querySelector('g.ink'), items: Drawn[] = [];
  const above = ink ? inherited(ink) : [];
  for (const el of [...(ink?.children || [])]) {
    const p = strokeOf(el, above) || photoOf(el, above);
    if (!p) continue;
    items.push(p);
    el.remove();
  }
  return { fill: HEX.test(fill) ? fill : '', items, pic: layerOf(root, ink, root.querySelector('g.under')) };
}
