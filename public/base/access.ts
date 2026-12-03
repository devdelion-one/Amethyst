import { contrast, grey, mix, readable } from './hex.ts';
import { store } from './util.ts';

export const VISIONS = ['', 'rg', 'red', 'by', 'mono'] as const;
export const STATES = ['ok', 'work', 'ask', 'warn', 'danger', 'add', 'del'] as const;
export const KEEPS = ['ask', 'danger', 'warn', 'ok', 'work', 'diff', 'code', 'paint', 'winbar', 'accent'] as const;
export const MINIMALS = ['', 'all', 'some'] as const;
export type Access = {
  vision: string;
  marks: boolean;
  readable: boolean;
  states: Record<string, string>;
  minimal: string;
  themes: string[];
  keep: Record<string, boolean>;
};
export const KEEP: Record<string, boolean> = { ask: true, danger: true, warn: true, ok: true, work: false, diff: true, code: true, paint: false, winbar: false, accent: false };
export const ACCESS: Access = { vision: '', marks: false, readable: false, states: {}, minimal: '', themes: [], keep: KEEP };

const HEX = /^#[0-9a-f]{6}$/i;
function clean(v: any): Access {
  const o = v && typeof v === 'object' ? v : {};
  return {
    vision: VISIONS.includes(o.vision) ? o.vision : '',
    marks: !!o.marks,
    readable: !!o.readable,
    states: Object.fromEntries(Object.entries(o.states || {}).filter(([k, c]) => STATES.includes(k as never) && HEX.test(String(c))).map(([k, c]) => [k, String(c).toLowerCase()])),
    minimal: MINIMALS.includes(o.minimal) ? o.minimal : '',
    themes: Array.isArray(o.themes) ? o.themes.filter((x: unknown) => typeof x === 'string') : [],
    keep: Object.fromEntries(KEEPS.map((k) => [k, typeof o.keep?.[k] === 'boolean' ? o.keep[k] : KEEP[k]])),
  };
}

let now = clean(store.get('access', null));
const watchers = new Set<() => void>();
export const accessOf = (): Access => now;
export const onAccess = (fn: () => void) => (watchers.add(fn), () => void watchers.delete(fn));
const fire = () => [...watchers].forEach((fn) => fn());
export function setAccess(patch: Partial<Access>) {
  now = clean({ ...now, ...patch });
  store.set('access', now);
  fire();
}
store.watch('access', (raw) => {
  try {
    now = clean(JSON.parse(raw || 'null'));
  } catch {
    now = clean(null);
  }
  fire();
});

export const minimalIn = (theme: string, a: Access = now) => a.minimal === 'all' || (a.minimal === 'some' && a.themes.includes(theme));
export const greyed = (theme: string, k: string, a: Access = now) => minimalIn(theme, a) && !a.keep[k];

const VISION: Record<string, Record<string, string>> = {
  rg: { ok: '#56b4e9', ask: '#ffa726', warn: '#f0e442', danger: '#e8602c' },
  red: { ok: '#56b4e9', ask: '#ffa726', warn: '#f0e442', danger: '#ff7a45' },
  by: { warn: '#ff8c42' },
};
const SHOWN = ['ok', 'work', 'ask', 'warn', 'danger'];

export function accessTokens(tok: Record<string, string>, light: boolean, theme: string, a: Access = now): Record<string, string> {
  const strong = tok['text-strong'], dim = tok['text-dim'], o: Record<string, string> = {};
  const toward = light ? strong : '#ffffff';
  for (const [k, c] of Object.entries(VISION[a.vision] || {})) o[k] = light ? mix(c, strong, 0.35) : c;
  if (a.vision === 'by') o.work = dim;
  if (a.vision === 'mono') for (const k of SHOWN) o[k] = grey(tok[k]);
  o.add = o.ok || tok.ok;
  o.del = o.danger || tok.danger;
  for (const [k, c] of Object.entries(a.states)) o[k] = c;
  if (a.readable) for (const k of [...SHOWN, 'add', 'del']) o[k] = readable(o[k] || tok[k], tok.bg, toward);
  if (minimalIn(theme, a)) {
    for (const k of SHOWN) if (!a.keep[k]) o[k] = dim;
    if (!a.keep.diff) o.add = o.del = dim;
    if (!a.keep.accent) {
      o.accent = readable(light ? mix(dim, strong, 0.4) : mix(dim, tok.text, 0.5), tok.bg, toward);
      o['on-accent'] = contrast(o.accent, tok.bg) >= contrast(o.accent, strong) ? tok.bg : strong;
    }
    if (!a.keep.winbar) {
      o.winbar = tok.bar;
      o['on-winbar'] = tok.text;
    }
    if (!a.keep.paint) o['mk-blue'] = o['mk-pink'] = dim;
  }
  if (o.ok) o['done-tint'] = greyed(theme, 'ok', a) ? 'transparent' : o.ok;
  if (o.ask) o['on-ask'] = contrast(o.ask, '#000000') >= contrast(o.ask, '#ffffff') ? '#000000' : '#ffffff';
  return o;
}
