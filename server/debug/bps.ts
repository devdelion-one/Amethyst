import path from 'path';
import { absOf, fold, readBps, writeBps } from './store.ts';
import type { Bp } from './store.ts';
import type { Ev, LiveBp, Msg, Session } from './types.ts';

let tell: (key: string, e: Ev) => void = () => {};
export const onTell = (fn: (key: string, e: Ev) => void) => void (tell = fn);

export const bpKey = (abs: string, line: number) => `${fold(abs)}#${line}`;

export function listOf(root: string, s: Session | undefined) {
  return readBps(root).map((b) => {
    const abs = absOf(root, b.file);
    const l = s ? s.live.get(bpKey(abs, b.line)) : undefined;
    return { ...b, abs, ...(l ? { live: { verified: l.verified, line: l.line, why: l.why, pending: l.pending, hits: l.hits } } : {}) };
  });
}

function sendable(b: Bp) {
  return { line: b.line, ...(b.cond ? { condition: b.cond } : {}) };
}

export async function sendFile(s: Session, abs: string) {
  const mine = readBps(s.root).filter((b) => fold(absOf(s.root, b.file)) === fold(abs) && !b.off);
  const hitsWas = new Map<string, number>();
  for (const k of [...s.live.keys()])
    if (k.startsWith(fold(abs) + '#')) {
      hitsWas.set(k, s.live.get(k)!.hits);
      s.live.delete(k);
    }
  const temp = s.temp && fold(s.temp.abs) === fold(abs) && !mine.some((b) => b.line === s.temp!.line) ? s.temp : null;
  const lines = [...mine.map(sendable), ...(temp ? [{ line: temp.line }] : [])];
  let r: Msg;
  try {
    r = await s.dap.req('setBreakpoints', { source: { path: abs, name: path.basename(abs) }, breakpoints: lines, lines: lines.map((b) => b.line) }, 30e3);
  } catch (e) {
    for (const b of mine) s.live.set(bpKey(abs, b.line), { id: null, verified: false, line: b.line, why: (e as Error).message, pending: false, hits: 0 });
    return;
  }
  const got = (r.body?.breakpoints || []) as Msg[];
  if (temp) temp.id = typeof got[mine.length]?.id === 'number' ? got[mine.length].id : null;
  mine.forEach((b, i) => {
    const g = got[i] || {};
    const l: LiveBp = { id: typeof g.id === 'number' ? g.id : null, verified: !!g.verified, line: Number(g.line) || b.line, why: String(g.message || ''), pending: g.reason === 'pending', hits: hitsWas.get(bpKey(abs, b.line)) || 0 };
    s.live.set(bpKey(abs, b.line), l);
    if (l.id != null) s.ids.set(l.id, bpKey(abs, b.line));
  });
  await settle(s, abs);
}

async function settle(s: Session, abs: string) {
  const all = readBps(s.root), f = fold(abs);
  const mine = all.filter((b) => fold(absOf(s.root, b.file)) === f);
  const taken = new Map<number, Bp>();
  let moved = false, dropped = false;
  for (const b of mine) {
    const l = s.live.get(bpKey(abs, b.line));
    if (!l || !l.verified || l.line === b.line) {
      taken.set(b.line, b);
      continue;
    }
    moved = true;
    if (taken.has(l.line) || mine.some((o) => o !== b && o.line === l.line)) {
      dropped = true;
      continue;
    }
    s.live.delete(bpKey(abs, b.line));
    s.live.set(bpKey(abs, l.line), l);
    if (l.id != null) s.ids.set(l.id, bpKey(abs, l.line));
    tell(s.key, { type: 'moved', abs, from: b.line, to: l.line });
    b.line = l.line;
    taken.set(b.line, b);
  }
  if (!moved) return;
  await writeBps(s.root, [...all.filter((b) => fold(absOf(s.root, b.file)) !== f), ...taken.values()]);
  if (dropped) await sendFile(s, abs);
}

export async function sendAll(s: Session) {
  const files = new Map<string, string>();
  for (const b of readBps(s.root)) {
    const abs = absOf(s.root, b.file);
    files.set(fold(abs), abs);
  }
  for (const abs of files.values()) await sendFile(s, abs);
}

export function onBreakpoint(s: Session, b: Msg, done: () => void) {
  const key = typeof b.id === 'number' ? s.ids.get(b.id) : undefined;
  const l = key ? s.live.get(key) : undefined;
  if (!l) return;
  l.verified = !!b.verified;
  if (b.line) l.line = Number(b.line);
  l.why = String(b.message || '');
  l.pending = b.reason === 'pending' || (!b.verified && /waits for/i.test(l.why));
  const real = readBps(s.root).find((x) => bpKey(absOf(s.root, x.file), x.line) === key);
  if (real) settle(s, absOf(s.root, real.file)).finally(done).catch(() => {});
  else done();
}
