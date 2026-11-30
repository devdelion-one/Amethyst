import { MAX_PATHS } from '../base/files.ts';
import { HOME, INBOX, S, api, atLaunch, atWs, colorOf, levelKey, projectOf, showPid } from '../base/model.ts';
import type { FileInfo, Folder, Note, Tree, TreeNode } from '../base/types.ts';
import { byTitle, parentOf, quietly, showErr } from '../base/util.ts';
import { WIN } from '../base/windows.ts';

const EMPTY = { root: { files: [], dirs: [] }, dirs: {}, layout: {}, order: [] } as unknown as Tree;
const TREE_CACHE_MAX = 8;
const treeCache = new Map<string, Tree>();
function cacheTree(key: string, tree: Tree) {
  if (!key) return;
  treeCache.delete(key);
  treeCache.set(key, tree);
  while (treeCache.size > TREE_CACHE_MAX) {
    const oldest = treeCache.keys().next().value;
    if (oldest !== undefined) treeCache.delete(oldest);
  }
}
export function hydrateTree(): boolean {
  const key = levelKey();
  if (!key) return false;
  const tree = treeCache.get(key);
  if (!tree) return false;
  treeCache.delete(key);
  treeCache.set(key, tree);
  S.pins = tree.pins || [];
  S.marks = tree.marks || {};
  build(tree);
  return true;
}
export function setLayout(patch: Record<string, unknown>) {
  if (!S.data) return;
  for (const [k, v] of Object.entries(patch)) v ? (S.data.layout[k] = v) : delete S.data.layout[k];
}
export function patchMeta(kind: string, path: string, patch: Record<string, unknown>): boolean {
  const x = kind === 'dir' ? S.dirs.get(path) : S.thoughts.get(path);
  if (!x) return false;
  x.meta ||= {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete x.meta[k];
    else x.meta[k] = v;
  }
  if (kind === 'file') (x as Note).color = colorOf(x);
  return true;
}
export function setWorkspacePins(ranks: Map<string, number> | null) {
  for (const x of S.workspaces) x.pin = ranks ? ranks.get(x.id) || null : null;
}
export async function load(keep = () => true, tries = 0): Promise<boolean | null> {
  if (atLaunch()) {
    const r = await api('GET', '/api/workspaces');
    if (!keep()) return null;
    S.workspaces = r.workspaces;
    S.wsNewSuggest = r.suggest;
    S.pins = [];
    S.marks = {};
    build(EMPTY);
    return false;
  }
  const page = atWs();
  const wsCall = page || !S.ws ? api('GET', '/api/workspace', undefined, '') : null;
  let tree: any, ws: any;
  try {
    [tree, ws] = await Promise.all([page && S.wid !== HOME ? EMPTY : api('GET', '/api/tree'), wsCall]);
  } catch (e) {
    if (!keep()) return null;
    if (WIN > 1 && S.pid) {
      if (tries >= 4) throw e;
      await new Promise((r) => setTimeout(r, 1000));
      return keep() ? load(keep, tries + 1) : null;
    }
    showErr(e);
    if (S.pid) S.pid = '';
    else {
      S.wid = '';
      S.ws = null;
      S.projects = [];
    }
    showPid();
    return (await load(keep)) === null ? null : true;
  }
  if (!keep()) return null;
  if (ws) {
    S.ws = ws;
    S.projects = ws.projects;
    S.wsSuggest = ws.suggest;
  }
  S.pins = tree.pins || [];
  S.marks = tree.marks || {};
  build(tree);
  if (!page) cacheTree(levelKey(), tree);
  return false;
}

export async function patch(paths: string[], keep = () => true): Promise<'full' | boolean | null> {
  const q = encodeURIComponent(JSON.stringify(paths));
  if (atWs() || !S.data?.root || S.data.root.cut || paths.length > MAX_PATHS || q.length > 8000) return 'full';
  const r = await quietly(api('GET', '/api/entries?paths=' + q), null);
  if (!keep()) return null;
  if (!r) return 'full';
  const folders = new Map<string, TreeNode>(), touched = new Map<TreeNode, Set<string>>();
  const walk = (n: TreeNode): void => (folders.set(n.path, n), n.dirs.forEach(walk));
  walk(S.data!.root);
  for (const e of r.entries) {
    if (e.dir) {
      if (folders.has(e.path)) continue;
      return 'full';
    }
    if (e.gone && folders.has(e.path)) return 'full';
    const into = folders.get(parentOf(e.path));
    if (!into) {
      if (e.gone) continue;
      return 'full';
    }
    if (into.files.some((f) => f.path !== e.path && f.path.toLowerCase() === e.path.toLowerCase())) return 'full';
    (touched.get(into) || touched.set(into, new Set()).get(into)!).add(e.path);
    into.files = into.files.filter((f) => f.path !== e.path);
    if (e.gone) continue;
    const at = into.files.findIndex((f) => f.name.localeCompare(e.info.name) > 0);
    into.files.splice(at < 0 ? into.files.length : at, 0, e.info);
  }
  if (r.pins) S.pins = r.pins;
  if ([...touched.keys()].some((n) => !S.dirs.has(n.path))) build({ ...S.data! });
  else {
    for (const [n, paths] of touched) {
      const c = S.dirs.get(n.path)!;
      for (const p of paths) S.thoughts.delete(p);
      c.thoughts = c.thoughts.filter((t) => !paths.has(t.path));
      for (const f of n.files) if (paths.has(f.path)) c.thoughts.push(noteOf(f, c.loc));
      c.thoughts.sort(byRank);
    }
    S.data = { ...S.data! };
  }
  cacheTree(levelKey(), { ...S.data!, pins: S.pins, marks: S.marks });
  return false;
}

const byRank = (a: Note, b: Note) => (a.meta.rank ?? Infinity) - (b.meta.rank ?? Infinity) || byTitle(a, b);
function noteOf(f: FileInfo, dir = parentOf(f.path)): Note {
  const touched = Math.max(f.mtime || 0, f.meta.seen || 0, f.meta.created || 0);
  const code = f.kind === 'code', file = f.kind === 'file', board = f.kind === 'board';
  const t = { ...f, dir, board, code, file, touched } as Note;
  t.color = colorOf(t);
  S.thoughts.set(t.path, t);
  return t;
}

function build(d: Tree) {
  S.data = d;
  S.thoughts.clear();
  S.dirs.clear();
  const box = (props: Partial<Folder> & Pick<Folder, 'kind' | 'path' | 'loc' | 'name'>): Folder => ({ thoughts: [], kids: [], parent: null, ...props });
  const root = box({ kind: 'inbox', id: 'main', path: '', loc: '', name: (S.pid ? projectOf(S.pid)?.name : '') || 'workspace' });
  const dirMeta = (d.dirs ||= {});
  S.dirs.set('', root);
  const walk = (n: TreeNode, into: Folder) => {
    for (const f of n.files) into.thoughts.push(noteOf(f, into.loc));
    for (const c of n.dirs) {
      const k = box({ kind: 'folder', path: c.path, loc: c.path, name: c.name, parent: into.loc, meta: (dirMeta[c.path] ||= {}) });
      S.dirs.set(c.path, k);
      into.kids.push(k);
      walk(c, k);
    }
  };
  walk(d.root, root);
  const ib = S.pid ? root.kids.find((k) => k.name.toLowerCase() === INBOX) : null;
  if (ib) root.kids.splice(root.kids.indexOf(ib), 1);
  S.inbox = !S.pid ? null : ib || box({ kind: 'folder', path: INBOX, loc: INBOX, name: INBOX, parent: '', missing: true });
  if (S.inbox?.missing) S.dirs.set(INBOX, S.inbox);
  S.cut = d.root.cut || 0;
  S.hidden = d.root.hidden || 0;
  const order = d.order || [];
  const rank = (c: Folder) => (c.kind === 'inbox' ? -1 : order.includes(c.path) ? order.indexOf(c.path) : Infinity);
  for (const c of S.dirs.values()) {
    c.thoughts.sort(byRank);
    c.kids.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  }
  S.roots = [root];
  if (!S.dirs.has(S.ctx)) S.ctx = '';
  if (S.solo != null && !S.dirs.has(S.solo)) S.solo = null;
}
