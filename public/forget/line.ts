export const HOUR = 3600e3;
export const LEVELS = ['general', 'soon', 'urgent'];
export type Fg = { id: string; text: string; due: number | null; span: number | null; pid: string; level: string; every?: boolean; at?: number | null };

export function readLine(raw: string, pid: string) {
  const m = raw.match(/^(\$?)(([!#])\3*)?(?:(\d{1,2}):(\d{2})|(\d*))\s*([\s\S]*)$/);
  const at = m?.[4] && +m[4] < 24 && +m[5] < 60 ? (m[4] as unknown as number) * 60 + +m[5] : null;
  const min = m && (m[1] || m[2]) && !m[4] ? Math.min(+m[6] || 0, 525600) : 0;
  const timed = !!(m?.[1] || m?.[2]) && (min > 0 || at !== null);
  if (!m || (m[4] && at === null) || ((!m[2] || m[1]) && !timed)) return { text: raw.trim(), min: 0, at: null, pid: '', level: 1, every: false, tok: '' };
  return { text: m[7].trim(), min, at, pid: m[3] === '!' ? pid : '', level: Math.min(m[2]?.length || 1, 3), every: !!m[1], tok: m[1] + (m[2] || '') + (m[4] ? `${m[4]}:${m[5]}` : m[6]) };
}

export function nextAt(at: number) {
  const now = Date.now(), d = new Date(now);
  d.setHours(Math.floor(at / 60), at % 60, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

export function noteOf(raw: string, id: string, pid: string): Fg | null {
  const r = readLine(raw, pid);
  if (!r.text) return null;
  const time = r.min * 60e3, clocked = r.at !== null;
  return {
    id, text: r.text, due: clocked ? nextAt(r.at!) : time ? Date.now() + time : null, span: clocked ? (r.every ? 24 * HOUR : null) : time || null,
    pid: r.pid, level: LEVELS[r.level - 1], ...(r.every ? { every: true } : {}), ...(clocked ? { at: r.at } : {}),
  };
}
