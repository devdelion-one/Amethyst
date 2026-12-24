import { fnKeys, setFnKey } from './binds.ts';
import { BOARD_EXT, inAway, sortOf } from './files.ts';
import { absIn } from './links.ts';
import { DEFAULT, gem, gemKind } from './kinds.ts';
import { pref } from './prefs.ts';
import { col, mix, theme } from './theme.ts';
import type { FileMeta, Folder, Pin, Project, State, Workspace } from './types.ts';
import { AM, amKey, fileUrl, setSave, store } from './util.ts';
import { WIN } from './windows.ts';

type PinLike = { kind: string; path?: string; session?: string; id?: string };

export const HOME = 'main';
export const atLaunch = () => S.wid === '';
export const atWs = () => S.pid === '';
export const levelKey = (wid = S.wid, pid = S.pid) => (!wid || wid === HOME ? pid : `${wid}:${pid}`);

export const projectOf = (id: string): Project | undefined => S.projects.find((p) => p.id === id);
export const pjColor = (p: { color?: string | null } | null | undefined): string => (p?.color ? col(p.color) : mix(col(DEFAULT.project), theme().bg, 0.25));
export const wsColor = (w: (Partial<Workspace> & { color?: string | null }) | null | undefined): string => (w?.color ? col(w.color) : 'var(--accent)');
export const rawUrl = (path: string, v: string | number): string => `/api/raw?path=${encodeURIComponent(path)}&v=${v}&w=${encodeURIComponent(S.wid)}&p=${encodeURIComponent(S.pid)}`;
export const imgUrl = (rel: string): string => {
  const m = /^\.amethyst\/images\/([^/]+)$/.exec(rel);
  return m ? `/api/img?name=${encodeURIComponent(m[1])}&v=1&w=${encodeURIComponent(S.wid)}&p=${encodeURIComponent(S.pid)}` : rawUrl(rel, 1);
};
export const isImage = (path: string): boolean => sortOf(path) === 'image' && !BOARD_EXT.test(path);
export const pageUrl = (path: string): string | null => {
  const abs = absOf(path);
  return window.amethyst?.webview && abs && ['page', 'pdf'].includes(sortOf(path)) ? fileUrl(abs) : null;
};
export function absOf(rel: string): string | null {
  const root = projectOf(S.pid)?.path;
  if (!root) return null;
  const abs = absIn(root, rel);
  return root.includes('\\') ? abs.replace(/\//g, '\\') : abs;
}
export const pathShown = (rel: string): string => (inAway(rel) ? (absOf(rel) ?? rel) : rel);
export const mention = (rel: string): string => '@' + (inAway(rel) ? (absOf(rel) ?? rel).replace(/\\/g, '/') : rel);
export const dirLabel = (loc: string): string => (loc ? (inAway(loc) ? loc.slice(1) : loc).split('/').join(' › ') : atWs() ? 'the workspace' : S.dirs.get('')?.name || 'the project');

export async function api(method: string, url: string, body?: unknown, pid = S.pid, wid = S.wid): Promise<any> {
  const r = await fetch(url, {
    method,
    headers: { 'x-mind-workspace': wid, 'x-mind-project': pid, 'x-mind-am': String(AM), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).catch(() => {
    throw Object.assign(new Error('the server is not answering'), { status: 0 });
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status, detail: j.detail, fix: j.fix, ...(j.bug && { bug: `${method} ${url.split('?')[0]} at ${j.bug}` }) });
  if (j.left) setSave(`Moved, but the old copy could not be removed (another program has it open). It stays at ${j.left}`, true);
  return j;
}

const where = new URLSearchParams(location.search);
const last = where.has('w') || where.has('p') ? null : store.get('last', null);
export const S: State = {
  wid: where.get('w') ?? (where.get('p') ? HOME : String(last?.w || '')),
  pid: where.get('p') ?? String(last?.p || ''),
  wsEditor: false,
  switching: false,
  ws: null,
  projects: [],

  workspaces: [],
  wsNewSuggest: '',
  wsSuggest: '',
  data: null,
  roots: [],
  thoughts: new Map(),
  dirs: new Map(),
  cut: 0,
  hidden: 0,

  side: store.get('side', true),
  sideView: store.get('sideView', 'tree'),
  ctx: '',
  solo: null,

  collapsed: new Set(store.get('collapsed', [])),
  expanded: new Set(store.get('expanded', [])),

  picked: null,
  marked: new Set(),

  open: null,
  boardWide: false,

  pages: null,

  settingsOpen: false,

  archive: [],
  query: '',
  hits: null,

  pins: [],
  marks: {},

  dragging: null,
};
S.wsEditor = WIN === 1 && !S.pid && !!S.wid && store.get('wsEditor' + amKey, '') === S.wid;

export function showPid() {
  const u = new URL(location.href);
  u.searchParams.set('w', S.wid);
  S.pid ? u.searchParams.set('p', S.pid) : u.searchParams.delete('p');
  history.replaceState(null, '', u);
  if (WIN > 1) return;
  store.set('last', { w: S.wid, p: S.pid });
  if (S.wid) store.set('wsOpened', { ...store.get('wsOpened', {}), [S.wid]: Date.now() });
  if (S.pid) store.set('opened', { ...store.get('opened', {}), [levelKey()]: Date.now() });
}

export const samePin = (a: PinLike, b: PinLike): boolean => a.kind === b.kind && (a.path ?? a.session ?? a.id) === (b.path ?? b.session ?? b.id);
export const isPinned = (p: PinLike): boolean => S.pins.some((x) => samePin(x, p));
export const markNo = (a: { kind?: string; session?: string | null }): number => (a.kind === 'chat' && a.session && S.marks[a.session]) || 0;
export const agentPin = (a: { kind: string; id?: string; session?: string | null; program?: string }, title?: string) => ((a.kind === 'term' ? { kind: 'term', id: a.id, title } : { kind: 'chat', session: a.session, program: a.program, title })) as Pin;

const VALID_MODES = ['editor', 'orch', 'term'];
export const modeOfOne = (): string => {
  if (atLaunch()) return 'editor';
  const m = store.get('modes' + amKey, {})[levelKey()];
  return VALID_MODES.includes(m) && (m !== 'orch' || !atWs()) ? m : 'editor';
};
export const mode = (): string => (WIN > 1 ? 'editor' : modeOfOne());
export const FKEYS = ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12'];
export const FN_DEFAULT: Record<string, string> = { editor: 'F1', orch: 'F2', term: 'F3' };
export const modeFns = (): Record<string, string> => ({ ...FN_DEFAULT, ...fnKeys() });
export const setModeFn = (m: string, key: string | undefined) => setFnKey(m, key === FN_DEFAULT[m] ? undefined : key);
export const resetModeFns = () => Object.keys(FN_DEFAULT).forEach((m) => setFnKey(m));
export const modeOfFn = (key: string): string | undefined => Object.keys(FN_DEFAULT).find((m) => modeFns()[m] === key);
export const keepMode = (m: string) => WIN === 1 && store.set('modes' + amKey, { ...store.get('modes' + amKey, {}), [levelKey()]: m });
export const edShown = () => mode() === 'editor' || mode() === 'orch';
export function toEditor() {
  if (mode() !== 'editor') keepMode('editor');
}

const GROUPS: [RegExp, string][] = [
  [/\.(js|mjs|cjs|jsx|ts|tsx|py|rb|go|rs|java|kt|swift|c|h|cc|cpp|hpp|cs|php|lua|sh|ps1|bat|cmd|vue|svelte|dart)$/i, '#59c2ff'],
  [/\.(json|jsonc|ya?ml|toml|ini|cfg|conf|env|xml|csv|tsv|sql|lock|properties)$/i, '#e6b450'],
  [/\.(html?|css|scss|less|astro)$/i, '#95e6cb'],
  [/\.(png|jpe?g|gif|webp|bmp|ico|tiff?|psd|svg)$/i, '#c39bff'],
];
export const fileColor = (name: string): string => GROUPS.find(([re]) => re.test(name))?.[1] || '#d9e0d3';
export const hexOr = <T>(v: unknown, or: T): string | T => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : or);
export const colorOf = (t: { meta?: FileMeta; board?: boolean; name: string }): string => hexOr(t.meta?.color, null) || (t.board ? DEFAULT.board : fileColor(t.name));
export const styleMark = (x: { meta?: Record<string, unknown> } | null | undefined): number => {
  const m = x?.meta?.mark;
  return pref('filestyle:on') && typeof m === 'number' && [1, 2, 3, 4, 5, 6].includes(m) ? m : 0;
};

export function within(loc: string, anc: string): boolean {
  for (let c = S.dirs.get(loc), i = 0; c && i < 99; c = S.dirs.get(c.parent as string), i++) if (c.loc === anc) return true;
  return false;
}
export function soloOf(loc: string): string | null {
  let c = S.dirs.get(loc);
  if (!c) return null;
  if (c.parent == null) return c.loc;
  while (S.dirs.get(c.parent as string)?.parent != null) c = S.dirs.get(c.parent as string)!;
  return c.loc;
}
export const tintOf = (d: Folder): string => (d.path ? col((d.meta?.color as string) || DEFAULT[d.kind]) : pjColor(projectOf(S.pid)));
export const dirGem = (d: { path: string; kind: string }): string => gem(d.path ? d.kind : 'project');

export const gemOf = (t: { board?: boolean; file?: boolean }): string => gem(gemKind(t));
export const sizeOf = (n: number): string => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);

export const countOf = (c: Folder): number => c.thoughts.length + c.kids.reduce((n, k) => n + countOf(k), 0);

export const matches = (t: { title: string; path?: string }): boolean => !S.query || t.title.toLowerCase().includes(S.query) || !!S.hits?.has(t.path as string);
