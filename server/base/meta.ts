import { ID } from './http.ts';
import type { FileMeta, Pin } from '../../public/base/types.ts';

export interface RootMeta {
  v?: number;
  files: Record<string, FileMeta>;
  dirs: Record<string, Record<string, unknown>>;
  layout: Record<string, unknown>;
  order: string[];
  archive?: any[];
  [key: string]: any;
}
export type PinLike = Pin & { path?: string; session?: string; id?: string };
interface ForgetItem {
  id: string;
  text: string;
  level: string;
  due: number | null;
  span: number | null;
  done: number | null;
  every: boolean;
  at: number | null;
}

export function cleanName(s: unknown, dot = false) {
  let n = String(s || '')
    .replace(/[?*"<>|\x00-\x1f]/g, '')
    .replace(/\s*[:/\\]\s*/g, ' - ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, dot ? '.' : '')
    .replace(/[. ]+$/, '')
    .slice(0, 80);
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n)) n = '_' + n;
  return n;
}

export function cleanPins(list: unknown) {
  const out: PinLike[] = [], name = (v: unknown) => String(v ?? '').slice(0, 200);
  for (const p of Array.isArray(list) ? list : []) {
    const pin: PinLike | null = p?.kind === 'file' && typeof p.path === 'string' && p.path ? { kind: 'file', path: p.path }
      : p?.kind === 'chat' && typeof p.session === 'string' && p.session ? { kind: 'chat', session: p.session, program: p.program === 'codex' || p.program === 'antigravity' || p.program === 'cursor' || p.program === 'copilot' || p.program === 'grok' ? p.program : 'claude', title: name(p.title) }
      : p?.kind === 'term' && typeof p.id === 'string' && p.id ? { kind: 'term', id: p.id, title: name(p.title) }
      : null;
    if (pin && !out.some((o) => o.kind === pin.kind && (o.path ?? o.session ?? o.id) === (pin.path ?? pin.session ?? pin.id))) out.push(pin);
  }
  return out.slice(0, 200);
}

export function cleanUe(o: any) {
  const out: Record<string, string> = {};
  for (const k of ['target', 'config', 'uproject', 'engine']) {
    const v = typeof o?.[k] === 'string' ? o[k].trim().slice(0, 400) : '';
    if (v) out[k] = v;
  }
  return out;
}

export function cleanMarks(o: unknown) {
  const out: Record<string, number> = {};
  for (const [session, n] of Object.entries<any>(o && typeof o === 'object' ? o : {})) if (session && [1, 2, 3, 4, 5, 6].includes(n)) out[session] = n;
  return out;
}

export function cleanForget(list: unknown) {
  const out: ForgetItem[] = [], when = (v: number) => (Number.isFinite(v) && v > 0 ? Math.round(v) : null);
  for (const n of Array.isArray(list) ? list : []) {
    const id = String(n?.id || ''), text = String(n?.text ?? '').slice(0, 4000);
    if (!ID.test(id) || !text.trim() || out.some((o) => o.id === id)) continue;
    out.push({ id, text, level: ['soon', 'urgent'].includes(n.level) ? n.level : 'general', due: when(n.due), span: when(n.span), done: when(n.done), every: n.every === true, at: Number.isInteger(n.at) && n.at >= 0 && n.at < 1440 ? n.at : null });
  }
  return out.slice(-300);
}
export function cleanForgetList(o: any) {
  const at = [...new Set<number>((Array.isArray(o?.at) ? o.at : []).filter((m: number) => Number.isInteger(m) && m >= 0 && m < 1440))].sort((a, b) => a - b).slice(0, 96);
  return { on: o?.on !== false, at: at.length ? at : [720] };
}

const META_KEYS = ['pin', 'ring', 'seen', 'color', 'mark'];
export const STYLE_OK: Record<string, (v: unknown) => boolean> = { color: (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v), mark: (v) => [1, 2, 3, 4, 5, 6].includes(v as number) };
export const pickMeta = (m: Record<string, any> = {}) =>
  Object.fromEntries(
    Object.entries(m)
      .filter(([k, v]) => META_KEYS.includes(k) && (!STYLE_OK[k] || v === null || STYLE_OK[k](v)))
      .map(([k, v]) => [k, k === 'color' && v ? v.toLowerCase() : v]),
  );
const cleanStyles = (all: unknown): Record<string, any> =>
  Object.fromEntries(
    Object.entries(all && typeof all === 'object' ? all : {})
      .filter(([, x]) => x && typeof x === 'object' && !Array.isArray(x))
      .map(([k, x]) => [k, Object.fromEntries(Object.entries(x).filter(([f, v]) => !STYLE_OK[f] || STYLE_OK[f](v)))]),
  );

export function parseMeta(text: string | null): { meta: RootMeta; moved: string[] | null } {
  let moved: string[] | null = null;
  const m: any = { files: {}, dirs: {}, layout: {}, order: [], ...(text == null ? {} : JSON.parse(text)) };
  if (!m.v) {
    for (const f of Object.values<any>(m.files)) if (f.color === '#7fd962') delete f.color;
    m.v = 2;
  }
  if (m.v < 3) {
    const L = m.layout;
    if (L['#core'] && !L['#inbox:main']) L['#inbox:main'] = L['#core'];
    delete L['#core'];
    for (const k of Object.keys(L))
      if (k === '#mind' || k.startsWith('#mind:')) {
        L['#core' + k.slice(5)] = L[k];
        delete L[k];
      }
    delete m.grid;
    m.v = 3;
  }
  if (m.v < 4) {
    for (const x of [...Object.values<any>(m.files), ...Object.values<any>(m.dirs)]) {
      delete x.node;
      delete x.size;
    }
    m.v = 4;
  }
  if (m.v < 5) {
    const archive = Array.isArray(m.archive) ? m.archive : [];
    for (const files of [m.files, ...archive.map((a: any) => a?.meta?.files)])
      for (const f of Object.values<any>(files || {})) if (f && typeof f === 'object') for (const k of ['category', 'color', 'done', 'tags']) delete f[k];
    for (const dirs of [m.dirs, ...archive.map((a: any) => a?.meta?.dirs)]) for (const d of Object.values<any>(dirs || {})) if (d && typeof d === 'object') delete d.category;
    const stuck = [...(Array.isArray(m.stickies) ? m.stickies : []), ...archive.filter((a: any) => a?.type === 'sticky').map((a: any) => a.sticky)];
    if (text != null) moved = stuck.map((s) => String(s?.text ?? '').trim()).filter(Boolean);
    delete m.stickies;
    if (Array.isArray(m.archive)) m.archive = archive.filter((a: any) => a?.type !== 'sticky');
    m.v = 5;
  }
  if (m.v < 6) {
    const archive = Array.isArray(m.archive) ? m.archive : [];
    for (const files of [m.files, ...archive.map((a: any) => a?.meta?.files)]) for (const f of Object.values<any>(files || {})) if (f && typeof f === 'object') delete f.desc;
    for (const dirs of [m.dirs, ...archive.map((a: any) => a?.meta?.dirs)]) for (const d of Object.values<any>(dirs || {})) if (d && typeof d === 'object') for (const k of ['color', 'desc', 'inboxColor']) delete d[k];
    m.v = 6;
  }
  m.files = cleanStyles(m.files);
  m.dirs = cleanStyles(m.dirs);
  return { meta: m, moved };
}
