export interface Rankable {
  name: string;
  rest: string;
  touched?: number;
  low?: string;
  lowRest?: string;
  normName?: string;
  normRest?: string;
}

const SEP = /[\s\-_.\/\\]+/g;
const norm = (s: string) => s.replace(SEP, ' ').trim();

function near(a: string, b: string, most: number) {
  if (Math.abs(a.length - b.length) > most) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      low = Math.min(low, row[j]);
    }
    if (low > most) return false;
    prev = row;
  }
  return prev[b.length] <= most;
}

const slack = (w: string) => (w.length >= 7 ? 2 : w.length >= 4 ? 1 : 0);
const wordNear = (w: string, tokens: string[]) => tokens.some((t) => t.includes(w) || (slack(w) > 0 && (near(w, t, slack(w)) || near(w, t.slice(0, w.length), slack(w)))));

export function fit(q: string, row: Rankable) {
  const n = (row.low ??= row.name.toLowerCase());
  if (n.startsWith(q)) return 0;
  const i = n.indexOf(q);
  if (i > 0) return /[\s\-_.]/.test(n[i - 1]) ? 1 : 2;
  const nq = norm(q), nn = (row.normName ??= norm(n));
  if (nq && nn.includes(nq)) return nn.startsWith(nq) ? 0 : 1;
  const words = nq.split(' ').filter(Boolean);
  if (words.length > 1 && words.every((w) => nn.includes(w))) return 2.5;
  const r = (row.lowRest ??= row.rest.toLowerCase());
  if (r.includes(q)) return 3;
  const nr = (row.normRest ??= norm(r));
  if (words.length && words.every((w) => nr.includes(w))) return 3.5;
  const tight = nq.replace(/ /g, '');
  let j = 0;
  for (const c of r) if (c === tight[j]) j++;
  if (tight && j >= tight.length) return 4;
  const tokens = `${nn} ${nr}`.split(' ');
  return words.length && words.every((w) => wordNear(w, tokens)) ? 4 : -1;
}

export const rank = <T extends Rankable>(rows: T[], q: string, worst = 4): T[] =>
  rows
    .map((r, i) => ({ r, i, f: q ? fit(q, r) : 0 }))
    .filter((h) => h.f >= 0 && h.f <= worst)
    .sort((a, b) => a.f - b.f || (b.r.touched || 0) - (a.r.touched || 0) || a.i - b.i)
    .map((h) => h.r);
