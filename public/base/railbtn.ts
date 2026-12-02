type Paint = (b: HTMLElement) => void;

const looks = new Map<string, Map<string, Paint>>();
const binds = new Map<string, Paint[]>();
const drawn = new Map<string, Set<HTMLElement>>();

export function railBtns(id: string): HTMLElement[] {
  const own = document.getElementById(id), more = drawn.get(id);
  if (more) for (const b of more) if (!b.isConnected) more.delete(b);
  return [...(own ? [own] : []), ...(more || [])];
}
export function paintBtn(id: string, key: string, paint: Paint) {
  let m = looks.get(id);
  if (!m) looks.set(id, (m = new Map()));
  m.set(key, paint);
  for (const b of railBtns(id)) paint(b);
}
export function bindBtn(id: string, bind: Paint) {
  let l = binds.get(id);
  if (!l) binds.set(id, (l = []));
  l.push(bind);
  for (const b of railBtns(id)) bind(b);
}
export function drawBtn(id: string, copy: string): HTMLElement | null {
  const own = document.getElementById(id);
  if (!own) return null;
  const b = document.createElement(own.tagName);
  b.setAttribute('data-copy', copy);
  for (const p of looks.get(id)?.values() || []) p(b);
  for (const f of binds.get(id) || []) f(b);
  let s = drawn.get(id);
  if (!s) drawn.set(id, (s = new Set()));
  s.add(b);
  return b;
}
