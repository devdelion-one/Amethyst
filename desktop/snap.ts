interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
interface Pt {
  x: number;
  y: number;
}
interface Zone {
  z: string;
  shared: boolean;
}

const CORNER = 80, EDGE = 24;
export const WAIT = 200;

const partOf = (a: Box, k: number, [minW, minH]: number[]) => ({ width: Math.max(minW, Math.round(a.width / 2)), height: Math.max(minH, k === 4 ? Math.round(a.height / 2) : a.height) });

export function sizeBox(a: Box, b: Box, k: number, min: number[]): Box {
  if (k === 1) return { x: a.x, y: a.y, width: a.width, height: a.height };
  const { width, height } = partOf(a, k, min);
  if (k === 4) return { x: a.x + Math.round((a.width - width) / 2), y: a.y + Math.round((a.height - height) / 2), width, height };
  return { x: Math.min(Math.max(a.x, b.x), a.x + a.width - width), y: Math.min(Math.max(a.y, b.y), a.y + a.height - height), width, height };
}

export function zoneOf(p: Pt, b: Box, all: Box[]): Zone {
  const taken = (x: number, y: number) => all.some((o) => x >= o.x && x < o.x + o.width && y >= o.y && y < o.y + o.height);
  const side = (m: number) => (p.x < b.x + m ? 'w' : p.x >= b.x + b.width - m ? 'e' : '');
  const end = (m: number) => (p.y < b.y + m ? 'n' : p.y >= b.y + b.height - m ? 's' : '');
  const past = (c: string) => (c === 'w' ? taken(b.x - 1, p.y) : c === 'e' ? taken(b.x + b.width, p.y) : c === 'n' ? taken(p.x, b.y - 1) : taken(p.x, b.y + b.height));
  const s = side(CORNER), e = end(CORNER);
  if (s && e) return { z: e + s, shared: past(s) || past(e) };
  const w = side(EDGE);
  if (w) return { z: w, shared: past(w) };
  if (end(EDGE) === 'n') return { z: 'full', shared: past('n') };
  return { z: '', shared: false };
}

export function zoneBox(a: Box, z: string, min: number[]): Box {
  if (z === 'full') return { x: a.x, y: a.y, width: a.width, height: a.height };
  const { width, height } = partOf(a, z.length > 1 ? 4 : 2, min);
  return { x: z.includes('w') ? a.x : a.x + a.width - width, y: z.includes('n') ? a.y : a.y + a.height - height, width, height };
}

const HEAD = 28, GRIP = 80;

export function intoView(b: Box, areas: Box[]): Box | null {
  const seen = areas.some((a) => Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x) >= GRIP && b.y >= a.y && b.y + HEAD <= a.y + a.height);
  if (seen || !areas.length) return null;
  const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
  const gap = (a: Box) => Math.hypot(Math.max(a.x - cx, 0, cx - a.x - a.width), Math.max(a.y - cy, 0, cy - a.y - a.height));
  const a = areas.reduce((m, x) => (gap(x) < gap(m) ? x : m));
  const width = Math.min(b.width, a.width), height = Math.min(b.height, a.height);
  return { x: Math.min(Math.max(b.x, a.x), a.x + a.width - width), y: Math.min(Math.max(b.y, a.y), a.y + a.height - height), width, height };
}
