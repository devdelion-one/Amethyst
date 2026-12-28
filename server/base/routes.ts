import type { FileInfo, Place, TreeNode } from '../../public/base/types.ts';
import { BOARD_EXT, inAway, isPlace, MAX_PATHS, TEXT_EXT } from '../../public/base/files.ts';
import { readFile } from 'fs/promises';
import { HttpError, ID, limiter, newId, raw as fileReply } from './http.ts';
import { show } from './open.ts';
import { DOT, guard } from './paths.ts';
import type { ArchiveStore, Disk } from './disk.ts';
import { BINARY_EXT, CODE_EXT, MAX_TEXT, baseName, extOf, join, kindOf, parentOf, titleOf, treeCache, type CachedFile } from './tree.ts';
import { gitignore } from './ignore.ts';
import { cleanMarks, cleanName, cleanPins, cleanUe, parseMeta, pickMeta, STYLE_OK, type RootMeta } from './meta.ts';
import { linesOf, MAX_LINE_FILES, searchIndex } from './search.ts';

interface ArchiveEntry {
  id: string;
  type: string;
  title: string;
  name: string;
  from?: string;
  at: number;
  meta?: Record<string, Record<string, unknown>>;
  order?: number;
  flat?: boolean;
}
type Rule = (rel: string, dir?: boolean) => boolean;
type Ignored = Rule;

const IGNORE = new Set(['desktop.ini', 'Thumbs.db', '.DS_Store']);
const HIDDEN = new Set(['.git', DOT]);
const MAX_ENTRIES = 500000;
const META = 'meta.json';
const SCRATCH = 'scratch.json';
const SCRATCH_TEXT = 'scratch.md';
const SCRATCH_TABS = 'scratch-tabs.json';
const TAB_ID = /^[a-z0-9]{1,12}$/;
const tabFile = (id: unknown) => (id && id !== 's' ? `scratch-${id}.md` : SCRATCH_TEXT);
const firstWords = (s: string) => (s.split('\n').map((l) => l.replace(/^[#\-*>\s]+/, '').trim()).find(Boolean) || '').slice(0, 60);
const HIDE = 'hide.json';
const GONE_FOR = 30 * 24 * 3600e3;

const utf8 = new TextDecoder();


function fileName(s: unknown) {
  const n = cleanName(s, true);
  if (HIDDEN.has(n.toLowerCase())) throw new HttpError(400, `${n} is kept by the app itself`);
  return n;
}

export interface Elsewhere {
  hidden(): Promise<Map<string, string>>;
  pick(dir: unknown, but?: string): Promise<string>;
  loc(abs: string): string;
}
const NOWHERE: Elsewhere = { hidden: async () => new Map(), pick: async () => Promise.reject(new HttpError(400, 'this place takes no folders from elsewhere')), loc: () => '' };

export function openRoot(disk: Disk, saved: string | null, store: ArchiveStore, data: Disk = disk, unread = '', away: Elsewhere = NOWHERE) {
  const fold = (s: string) => (disk.caseless ? s.toLowerCase() : s);
  const same = (a: string, b: string) => fold(a) === fold(b);
  const isDir = async (rel: string) => !!(await disk.stat(rel))?.dir;
  const tree = treeCache(disk.caseless), raw = disk;
  const wrote = <T>(f: () => Promise<T>, ...rels: string[]): Promise<T> => {
    rels.forEach((r) => tree.changed(r));
    return f().finally(() => rels.forEach((r) => tree.changed(r)));
  };
  disk = {
    ...raw,
    write: (rel, text, opts) => wrote(() => raw.write(rel, text, opts), rel),
    mkdir: (rel) => wrote(() => raw.mkdir(rel), rel),
    move: (rel, dest) => wrote(() => raw.move(rel, dest), rel, dest),
    remove: (rel) => wrote(() => raw.remove(rel), rel),
  };
  const kept = store;
  store = { ...kept, take: (rel, dest) => wrote(() => kept.take(rel, dest), rel), give: (rel, dest) => wrote(() => kept.give(rel, dest), dest) };

  let meta: RootMeta, broken: string | null = null, moved: string[] | null = null;
  function load(text: string | null) {
    try {
      const got = parseMeta(text);
      meta = got.meta;
      if (got.moved) moved = got.moved;
      broken = null;
    } catch (e) {
      meta ??= parseMeta(null).meta;
      broken = (e as Error).message;
    }
  }
  load(saved);
  if (unread) broken = unread;
  const unsaved = () => new HttpError(409, `${META} doesn't parse (${broken}): fix it and try again`);

  let metaWrite: Promise<unknown> = Promise.resolve(), writing = 0, known: number | null | undefined, checking: Promise<void> | null = null;
  async function scratchTabs(): Promise<{ tabs: { id: string; name: string }[]; on: string }> {
    let d: any = null;
    try {
      d = JSON.parse((await data.read(SCRATCH_TABS)) ?? '');
    } catch {}
    const tabs = Array.isArray(d?.tabs) ? d.tabs.filter((t: any) => TAB_ID.test(String(t?.id))).map((t: any) => ({ id: String(t.id), name: String(t.name ?? '') })) : [];
    if (!tabs.length) tabs.push({ id: 's', name: '' });
    return { tabs, on: tabs.some((t: { id: string }) => t.id === d?.on) ? d.on : tabs[0].id };
  }
  async function appendScratch(add: string) {
    const was = (await data.read(SCRATCH_TEXT)) ?? '';
    await data.write(SCRATCH_TEXT, was.trim() ? `${was.replace(/\s+$/, '')}\n\n${add}\n` : `${add}\n`, { atomic: true });
  }
  function saveMeta() {
    if (broken) return Promise.reject(unsaved());
    const json = JSON.stringify(meta, null, 1);
    const add = moved?.join('\n\n');
    moved = null;
    writing++;
    const w = metaWrite
      .then(async () => {
        if (!add) return;
        try {
          await appendScratch(add);
        } catch (e) {
          moved = [add, ...(moved || [])];
          throw e;
        }
      })
      .then(() => data.write(META, json, { atomic: true }))
      .then(() => data.stat(META))
      .then((s) => (known = s?.mtime))
      .finally(() => writing--);
    metaWrite = w.catch(() => {});
    return w.catch((e) => {
      throw new Error(`could not save ${META}: ` + (e as Error).message);
    });
  }

  function fresh() {
    return (checking ||= (async () => {
      if (moved && !broken) await saveMeta();
      if (writing) return;
      const mtime = (await data.stat(META))?.mtime ?? null;
      if (mtime === known || writing) return;
      if ((known !== undefined || broken) && mtime !== null) {
        const text = await data.read(META);
        if (writing) return;
        load(text);
      }
      known = mtime;
      if (moved && !broken) await saveMeta();
    })()
      .catch(() => {})
      .finally(() => (checking = null)));
  }

  function remap(from: string, to: string | null) {
    for (const key of ['files', 'dirs', 'layout']) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(meta[key])) {
        if (k === from || k.startsWith(from + '/')) {
          if (to !== null) out[to + k.slice(from.length)] = v;
        } else out[k] = v;
      }
      meta[key] = out;
    }
    meta.order = meta.order.flatMap((p: string) => {
      if (p === from) return to !== null && parentOf(to) === parentOf(from) ? [to] : [];
      return !p.startsWith(from + '/') ? [p] : to === null ? [] : [to + p.slice(from.length)];
    });
    meta.pins = cleanPins(meta.pins).flatMap((p) => (p.kind !== 'file' || (p.path !== from && !p.path.startsWith(from + '/')) ? [p] : to === null ? [] : [{ ...p, path: to + p.path.slice(from.length) }]));
  }

  async function uniquePath(dir: string, base: string, ext: string, self?: string | null, on: { stat(rel: string): Promise<unknown> } = disk) {
    for (let i = 1; ; i++) {
      const p = join(dir, (i === 1 ? base : `${base} (${i})`) + ext);
      if ((self && same(p, self)) || !(await on.stat(p))) return p;
    }
  }

  const head = async (rel: string, n = 600) => utf8.decode(await disk.bytes(rel, n));

  async function textOf(rel: string, size: number) {
    let raw;
    try {
      raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await disk.bytes(rel, size));
    } catch {
      throw new HttpError(415, 'not saved as UTF-8: Amethyst does not open it, saving would rewrite its letters');
    }
    const bom = raw.startsWith('\ufeff'), text = bom ? raw.slice(1) : raw;
    const crlf = (text.match(/\r\n/g) || []).length;
    return { text: text.replace(/\r\n/g, '\n'), bom, crlf: crlf > 0 && crlf >= (text.match(/\n/g) || []).length - crlf };
  }

  async function isText(rel: string, size: number) {
    const name = baseName(rel);
    if (CODE_EXT.test(name) || /^(dockerfile|makefile|license|readme|changelog)$/i.test(name)) return size <= MAX_TEXT;
    if (BINARY_EXT.test(name) || size > MAX_TEXT) return false;
    if (!size) return true;
    return !(await disk.bytes(rel, 4096)).includes(0);
  }

  type HideConfig = { gitignore: boolean; hidden: string[]; shown: string[] };
  let hideCache: { at: number; cfg: HideConfig; hide: Rule; show: Rule } = { at: -1, cfg: { gitignore: false, hidden: [], shown: [] }, hide: () => false, show: () => false };
  let gitCache: { at: number; test: Rule } = { at: -1, test: () => false };
  const gitDirRule = gitignore('.git', disk.caseless);
  let awayRules: Map<string, Rule> | null = null;
  let activeRule: Rule = () => false;
  const cleanHide = (l: unknown): string[] => (Array.isArray(l) ? l : []).map((n) => String(n).trim()).filter((n) => n && n.length <= 200 && !/[\r\n]/.test(n)).slice(0, 200);
  async function hideConfig(): Promise<HideConfig> {
    try {
      const raw = JSON.parse((await data.read(HIDE)) ?? '[]');
      if (Array.isArray(raw)) return { gitignore: false, hidden: cleanHide(raw), shown: [] };
      if (raw && typeof raw === 'object') return { gitignore: !!raw.gitignore, hidden: cleanHide(raw.hidden), shown: cleanHide(raw.shown) };
      return { gitignore: false, hidden: [], shown: [] };
    } catch {
      return { gitignore: false, hidden: [], shown: [] };
    }
  }
  let rules: { at: number; p: Promise<Ignored> } | null = null;
  const ignores = () => (rules && Date.now() - rules.at < 300 ? rules : (rules = { at: Date.now(), p: readRules() })).p;
  function rulesChanged() {
    tree.forget();
    hideCache.at = -1;
    gitCache.at = -1;
    awayRules = null;
    rules = null;
    return ignores().catch(() => {});
  }
  async function readRules(): Promise<Ignored> {
    const hat = (await data.stat(HIDE))?.mtime || 0;
    if (hat !== hideCache.at) {
      const cfg = hat ? await hideConfig() : { gitignore: false, hidden: [], shown: [] };
      hideCache = {
        at: hat,
        cfg,
        hide: cfg.hidden.length ? gitignore(cfg.hidden.join('\n'), disk.caseless) : () => false,
        show: cfg.shown.length ? gitignore(cfg.shown.join('\n'), disk.caseless) : () => false,
      };
    }
    if (hideCache.cfg.gitignore) {
      const gat = (await disk.stat('.gitignore'))?.mtime || 0;
      if (gat !== gitCache.at) gitCache = { at: gat, test: gat ? gitignore(await disk.read('.gitignore'), disk.caseless) : () => false };
    }
    awayRules ??= new Map([...(await away.hidden())].map(([loc, text]) => [loc, gitignore(text, disk.caseless)]));
    const from = awayRules;
    const { cfg, hide, show } = hideCache;
    const gi = gitCache.test;
    const test: Ignored = (rel, dir) => {
      if (show(rel, dir)) return false;
      if (inAway(rel)) {
        const i = rel.indexOf('/');
        return i > 0 && (!!from.get(rel.slice(0, i))?.(rel.slice(i + 1), dir) || hide(rel, dir));
      }
      if (cfg.gitignore && (gitDirRule(rel, dir) || gi(rel, dir))) return true;
      return hide(rel, dir);
    };
    activeRule = test;
    return test;
  }
  const leftOut = (name: string, rel: string, dir: boolean, ignored: Ignored) => IGNORE.has(name) || ignored(rel, dir);
  const hiddenTop = (rel: string) => {
    const parts = rel.split('/');
    return inAway(rel) ? parts.length > 2 && activeRule(parts.slice(0, 2).join('/'), true) : activeRule(parts[0], true);
  };
  const listed = async (rel: string) => (await disk.list(rel)).sort((a, b) => a.name.localeCompare(b.name));

  const slots = limiter(8);
  const listing = (rel: string) => tree.list(rel, () => slots(() => listed(rel)));
  const quiet = <T>(p: Promise<T>) => (p.catch(() => {}), p);

  async function scan(rel: string): Promise<TreeNode> {
    const ignored = await ignores(), budget = { left: MAX_ENTRIES, hidden: 0, cut: false };
    const jobs: Promise<unknown>[] = [], gone: [TreeNode, FileInfo][] = [];
    const root: TreeNode = { path: rel, name: baseName(rel), dirs: [], files: [] };
    const queue: TreeNode[] = [root];
    while (queue.length && !budget.cut) {
      const batch = queue.splice(0, queue.length);
      const lists = await Promise.all(batch.map((n) => tree.listed(n.path) ?? listing(n.path)));
      for (let i = 0; i < batch.length; i++) {
        const node = batch[i];
        for (const e of lists[i]) {
          const r = join(node.path, e.name);
          if (leftOut(e.name, r, e.dir, ignored)) {
            if (!IGNORE.has(e.name)) budget.hidden++;
            continue;
          }
          if (budget.left-- <= 0) {
            budget.cut = true;
            break;
          }
          if (e.dir) {
            const child: TreeNode = { path: r, name: e.name, dirs: [], files: [] };
            node.dirs.push(child);
            queue.push(child);
          } else if (e.file) {
            const c = tree.known(r);
            if (c) {
              node.files.push(infoOf(r, e.name, c));
              continue;
            }
            const f = {} as FileInfo;
            node.files.push(f);
            jobs.push(quiet(fileInfo(r, true).then((inf) => (inf ? Object.assign(f, inf) : gone.push([node, f])))));
          }
        }
        if (budget.cut) break;
      }
    }
    await Promise.all(jobs);
    for (const [node, f] of gone) node.files.splice(node.files.indexOf(f), 1);
    if (!rel && budget.cut) root.cut = MAX_ENTRIES;
    if (!rel && budget.hidden) root.hidden = budget.hidden;
    return root;
  }

  async function fileInfo(rel: string, listed = false): Promise<FileInfo | null> {
    const name = baseName(rel);
    const c = await tree.file(rel, () =>
      slots(async () => {
        const st = await (listed ? disk.statListed(rel) : disk.stat(rel));
        if (!st) return null;
        const c: CachedFile = { title: titleOf(name), kind: kindOf(name), size: st.size, mtime: st.mtime };
        if (c.kind === 'file' && (await isText(rel, st.size).catch(() => false))) c.kind = 'code';
        if (c.kind === 'board' && !(await head(rel).catch(() => 'data-mind="board"')).includes('data-mind="board"')) Object.assign(c, { kind: 'code', title: name });
        return c;
      }),
    );
    return c && infoOf(rel, name, c);
  }
  const infoOf = (rel: string, name: string, c: CachedFile): FileInfo => ({ path: rel, name, title: c.title, kind: c.kind, size: c.size, mtime: c.mtime, meta: meta.files[rel] || {} });

  async function skips(rel: string) {
    const ignored = await ignores(), parts = rel.split('/');
    const out = (dir: boolean) => parts.some((name, i) => leftOut(name, parts.slice(0, i + 1).join('/'), dir || i < parts.length - 1, ignored));
    return out(false) || (out(true) && !!(await disk.stat(rel))?.dir);
  }

  async function* walkFiles(rel: string, ignored: Ignored | null = null): AsyncGenerator<string> {
    ignored ??= await ignores();
    for (const e of await disk.list(rel)) {
      const r = join(rel, e.name);
      if (leftOut(e.name, r, e.dir, ignored)) continue;
      if (e.dir) yield* walkFiles(r, ignored);
      else if (e.file) yield r;
    }
  }
  const search = searchIndex(disk, { same, skips, walkFiles });
  const fileEntry = (a: ArchiveEntry) => typeof a.name === 'string' && !/[\\/]/.test(a.name) && !a.name.startsWith('.');
  const setArchive = (list: ArchiveEntry[]) => {
    if (typeof meta.archive === 'string') meta.archiveFolder ??= meta.archive;
    meta.archive = list;
  };
  const archiveList = (): ArchiveEntry[] => (Array.isArray(meta.archive) ? meta.archive.filter((a) => a && ID.test(a.id) && a.type !== 'sticky' && fileEntry(a)) : []);
  const archivedPath = (a: ArchiveEntry) => (a.flat ? a.name : `${a.type === 'folder' ? 'folders' : 'thoughts'}/${a.name}`);

  async function countFiles(dir: string): Promise<number> {
    let n = 0;
    for (const e of await store.list(dir)) {
      if (HIDDEN.has(e.name) || IGNORE.has(e.name)) continue;
      if (e.dir) n += await countFiles(join(dir, e.name));
      else if (e.file) n++;
    }
    return n;
  }

  function metaUnder(src: string) {
    const kept: Record<string, Record<string, unknown>> = {};
    for (const key of ['files', 'dirs', 'layout']) {
      kept[key] = {};
      for (const [k, v] of Object.entries(meta[key])) if (k === src || k.startsWith(src + '/')) kept[key][k.slice(src.length)] = v;
    }
    return kept;
  }
  function metaAt(to: string, kept: Record<string, Record<string, unknown>> | undefined) {
    for (const key of ['files', 'dirs', 'layout']) for (const [k, v] of Object.entries(kept?.[key] || {})) meta[key][to + k] = v;
  }
  async function giveMeta(src: string) {
    const kept = metaUnder(src);
    remap(src, null);
    await saveMeta();
    return kept;
  }
  async function takeMeta(to: string, kept: Record<string, Record<string, unknown>>) {
    metaAt(to, kept);
    await saveMeta();
  }

  async function relocate(from: string, dest: string) {
    await disk.move(from, dest);
    remap(from, dest);
    await saveMeta();
    return { path: dest, title: titleOf(baseName(dest)) };
  }

  const places = (): Place[] => (Array.isArray(meta.elsewhere) ? meta.elsewhere : []);
  let placesHeard: () => void = () => {};
  async function setPlaces(list: Place[]) {
    meta.elsewhere = list;
    if (!list.length) delete meta.elsewhere;
    await saveMeta();
    tree.changed(null);
    await rulesChanged();
    search.touched(null);
    placesHeard();
  }
  async function addPlace(dir: unknown) {
    const abs = await away.pick(dir), loc = away.loc(abs);
    await setPlaces([...places(), { loc, path: abs }]);
    return loc;
  }

  const ROUTES: Record<string, (...a: any[]) => any> = {
    'GET /api/raw': async (_, q) => {
      const p = await disk.real!(guard(q.get('path')));
      return fileReply(await readFile(p), p, "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; sandbox", { type: 'text/plain; charset=utf-8' });
    },

    'POST /api/reveal': async ({ path: rel }) => show(await disk.real!(guard(rel))),

    'POST /api/archive/show': async () => show(store.abs('')),

    'GET /api/tree': async () => ({ root: await scan(''), order: meta.order, layout: meta.layout, dirs: meta.dirs, pins: cleanPins(meta.pins), marks: cleanMarks(meta.marks), elsewhere: await Promise.all(places().map(async (p) => ({ loc: p.loc, path: p.path, ...((await disk.stat(p.loc))?.dir ? {} : { missing: true }) }))) }),

    'POST /api/elsewhere': async ({ path: dir }) => {
      if (broken) throw unsaved();
      return { path: await addPlace(dir) };
    },

    'POST /api/elsewhere/move': async ({ loc, path: dir }) => {
      if (!places().some((p) => p.loc === loc)) throw new HttpError(404, 'not in the explorer');
      const abs = await away.pick(dir, String(loc));
      await setPlaces(places().map((p) => (p.loc === loc ? { loc: p.loc, path: abs } : p)));
      return { path: loc };
    },

    'POST /api/elsewhere/remove': async ({ loc }) => {
      if (!places().some((p) => p.loc === loc)) throw new HttpError(404, 'not in the explorer');
      const inside = (p: unknown) => typeof p === 'string' && (p === loc || p.startsWith(loc + '/'));
      meta.pins = cleanPins(meta.pins).filter((p) => p.kind !== 'file' || !inside(p.path));
      if (meta.ue && inside(meta.ue.uproject)) meta.ue = cleanUe({ engine: meta.ue.engine });
      await setPlaces(places().filter((p) => p.loc !== loc));
      return { ok: true };
    },

    'PUT /api/pins': async ({ pins }) => {
      if (!Array.isArray(pins)) throw new HttpError(400, 'pins must be a list');
      meta.pins = cleanPins(pins);
      await saveMeta();
      return { ok: true };
    },

    'PUT /api/marks': async ({ marks }) => {
      if (!marks || typeof marks !== 'object' || Array.isArray(marks)) throw new HttpError(400, 'marks must be an object');
      meta.marks = cleanMarks(marks);
      await saveMeta();
      return { ok: true };
    },

    'GET /api/hidden': async () => await hideConfig(),

    'PUT /api/hidden': async ({ hidden, shown, gitignore: gi }) => {
      if (!Array.isArray(hidden)) throw new HttpError(400, 'hidden must be a list');
      if (shown !== undefined && !Array.isArray(shown)) throw new HttpError(400, 'shown must be a list');
      const cfg: HideConfig = { gitignore: !!gi, hidden: cleanHide(hidden), shown: cleanHide(shown ?? []) };
      await data.write(HIDE, JSON.stringify(cfg, null, 2) + '\n', { atomic: true });
      await rulesChanged();
      return { ok: true };
    },

    'GET /api/ue': async () => ({ ue: cleanUe(meta.ue) }),

    'PUT /api/ue': async ({ ue }) => {
      if (!ue || typeof ue !== 'object' || Array.isArray(ue)) throw new HttpError(400, 'ue must be an object');
      meta.ue = cleanUe(ue);
      if (!Object.keys(meta.ue).length) delete meta.ue;
      await saveMeta();
      return { ok: true };
    },

    'GET /api/file': async (_, q) => {
      const rel = q.get('path');
      const r = guard(rel);
      const st = await disk.stat(r);
      if (!st || st.dir) throw new HttpError(404, 'no such file');
      if (kindOf(r) === 'file' && !(await isText(r, st.size))) throw new HttpError(415, 'not a text file: Amethyst lists it but does not open it');
      return { path: rel, content: (await textOf(r, st.size)).text, mtime: st.mtime };
    },

    'PUT /api/file': async ({ path: rel, content, mtime }) => {
      const r = guard(rel);
      const st = r && (await disk.stat(r));
      if (!st || st.dir) throw new HttpError(404, 'no such file');
      if (Number.isFinite(mtime) && Math.abs(st.mtime - mtime) >= 2) throw new HttpError(409, 'changed on disk');
      if (kindOf(r) === 'file' && !(await isText(r, st.size))) throw new HttpError(415, 'not a text file: it can not be saved from Amethyst');
      const old = await textOf(r, st.size);
      const text = old.crlf ? String(content ?? '').replace(/\r?\n/g, '\r\n') : String(content ?? '');
      await disk.write(r, (old.bom ? '\ufeff' : '') + text);
      return { ok: true, mtime: (await disk.stat(r))!.mtime };
    },

    'POST /api/file': async ({ dir = '', title, name, content = '', kind }) => {
      const d = guard(dir);
      await disk.mkdir(d).catch(() => {});
      if (!(await isDir(d))) throw new HttpError(404, 'no such folder');
      const whole = name != null && fileName(name), ext = whole ? extOf(whole) : kind === 'board' ? '.svg' : '.md';
      const rel = await uniquePath(d, (whole ? whole.slice(0, whole.length - ext.length) : cleanName(title)) || 'untitled', ext);
      await disk.write(rel, String(content), { fresh: true });
      meta.files[rel] = { created: Date.now() };
      await saveMeta();
      return { path: rel, title: titleOf(baseName(rel)), mtime: (await disk.stat(rel))!.mtime };
    },

    'POST /api/move': async ({ from, toDir = '' }) => {
      if (!from) throw new HttpError(400, 'from required');
      const src = guard(from);
      const dir = guard(toDir);
      const srcIsDir = await isDir(src);
      if (srcIsDir && (same(dir, src) || fold(dir).startsWith(fold(src) + '/'))) throw new HttpError(400, 'cannot move a folder into itself');
      await disk.mkdir(dir).catch(() => {});
      if (!(await isDir(dir))) throw new HttpError(404, 'no such folder');
      let r;
      if (same(parentOf(src), dir)) r = { path: from, title: titleOf(baseName(src)) };
      else {
        const name = baseName(src);
        const ext = srcIsDir ? '' : extOf(name);
        r = await relocate(src, await uniquePath(dir, name.slice(0, name.length - ext.length), ext));
      }
      return r;
    },

    'POST /api/rename': async ({ path: rel, name, whole }) => {
      if (!rel) throw new HttpError(400, 'path required');
      const src = guard(rel);
      let base = (whole ? fileName(name) : cleanName(name)) || 'untitled';
      const ext = (await isDir(src)) ? '' : whole ? extOf(base) : extOf(baseName(src));
      if (ext && base.toLowerCase().endsWith(ext.toLowerCase())) base = base.slice(0, -ext.length);
      const dest = await uniquePath(parentOf(src), base, ext, src);
      if (dest === src) return { path: rel, title: titleOf(baseName(src)) };
      return relocate(src, dest);
    },

    'POST /api/dir': async ({ path: rel }) => {
      const parts = String(rel || '').split('/');
      const clean = parts.map((n, i) => (!i && parts.length > 1 && isPlace(n) ? n : fileName(n))).filter(Boolean).join('/');
      if (!clean) throw new HttpError(400, 'name required');
      await disk.mkdir(guard(clean));
      return { path: clean };
    },

    'GET /api/archive': async () => {
      const items = await Promise.all(
        archiveList().map(async (a) => {
          const parent = a.from ? parentOf(a.from) : '';
          const home = parent && (await isDir(parent)) ? parent : '';
          const p = archivedPath(a);
          let preview = '', count = 0;
          try {
            if (a.type === 'folder') count = await countFiles(p);
            else if (TEXT_EXT.test(a.name)) preview = ((await store.read(p)) ?? '').slice(0, 300);
          } catch {}
          return { id: a.id, type: a.type, title: a.title, from: a.from, at: a.at, back: home, known: !!a.from, lost: !!a.from && !!parent && !home, preview, count, board: BOARD_EXT.test(a.name) };
        }),
      );
      return { items };
    },

    'POST /api/archive': async ({ path: rel, forever = false }) => {
      if (!rel) throw new HttpError(400, 'path required');
      const src = guard(rel);
      const st = await disk.stat(src);
      if (!st) throw new HttpError(404, 'not there');
      await store.mkdir('');
      const name = baseName(src);
      const ext = st.dir ? '' : extOf(name);
      const dest = await uniquePath('', name.slice(0, name.length - ext.length), ext, null, store);
      const { left } = (await store.take(src, dest)) ?? {};
      const kept = metaUnder(src);
      const order = meta.order.indexOf(src);
      remap(src, null);
      setArchive(archiveList());
      const id = newId(), a: ArchiveEntry = { id, type: st.dir ? 'folder' : 'thought', title: titleOf(name), name: baseName(dest), from: src, at: Date.now(), meta: kept, order: order >= 0 ? order : undefined, flat: true };
      meta.archive!.unshift(a);
      await saveMeta();
      if (!forever) return { ok: true, id, left };
      await store.remove(archivedPath(a));
      setArchive(archiveList().filter((x) => x !== a));
      await saveMeta();
      return { ok: true, left };
    },

    'POST /api/restore': async ({ id }) => {
      const a = archiveList().find((x) => x.id === id);
      if (!a) throw new HttpError(404, 'not in the archive');
      const src = archivedPath(a);
      if (!(await store.stat(src))) {
        setArchive(archiveList().filter((x) => x !== a));
        await saveMeta();
        throw new HttpError(404, 'its file is gone from the archive');
      }
      let parent = parentOf(a.from || a.name);
      if (!parent || !(await isDir(parent))) parent = '';
      const back = !!a.from && parentOf(a.from) === parent;
      const name = a.from ? baseName(a.from) : a.name;
      const ext = a.type === 'folder' ? '' : extOf(name);
      const to = await uniquePath(guard(parent), name.slice(0, name.length - ext.length), ext);
      const { left } = (await store.give(src, to)) ?? {};
      metaAt(to, a.meta);
      const bag = a.type === 'folder' ? meta.dirs : meta.files;
      if (!back) {
        delete meta.layout[to];
        delete bag[to]?.pin;
      }
      if ((a.order != null || !to.includes('/')) && a.type === 'folder' && !meta.order.includes(to)) meta.order.splice(Math.min(a.order ?? Infinity, meta.order.length), 0, to);
      setArchive(archiveList().filter((x) => x !== a));
      await saveMeta();
      return { path: to, back, left };
    },

    'POST /api/purge': async ({ id }) => {
      const a = archiveList().find((x) => x.id === id);
      if (!a) throw new HttpError(404, 'not in the archive');
      await store.remove(archivedPath(a));
      setArchive(archiveList().filter((x) => x !== a));
      await saveMeta();
      return { ok: true };
    },

    'PUT /api/meta': async ({ path: rel, kind = 'file', patch }) => {
      const r = guard(rel);
      const bag = kind === 'dir' ? meta.dirs : meta.files;
      bag[r] = { ...bag[r], ...pickMeta(patch) };
      for (const k of Object.keys(STYLE_OK)) if (bag[r][k] === null) delete bag[r][k];
      await saveMeta();
      return { ok: true };
    },

    'PUT /api/layout': async ({ layout = {} }) => {
      for (const [k, v] of Object.entries<any>(layout)) {
        if (v === null) delete meta.layout[k];
        else if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) meta.layout[k] = { x: Math.round(v.x), y: Math.round(v.y), ...(v.rel ? { rel: 1 } : {}) };
      }
      await saveMeta();
      return { ok: true };
    },

    'PUT /api/ranks': async ({ paths }) => {
      if (!Array.isArray(paths)) throw new HttpError(400, 'paths must be a list');
      paths.slice(0, 2000).forEach((p, i) => {
        const r = guard(p);
        meta.files[r] = { ...meta.files[r], rank: i };
      });
      await saveMeta();
      return { ok: true };
    },

    'PUT /api/order': async ({ order }) => {
      if (!Array.isArray(order)) throw new HttpError(400, 'order must be a list');
      meta.order = order.map(String);
      await saveMeta();
      return { ok: true };
    },

    'GET /api/scratch': async (_, q) => {
      if (q.get('mode') === 'text') {
        const tab = q.get('tab') || 's';
        if (!TAB_ID.test(tab)) throw new HttpError(400, 'bad scratch tab');
        return { content: (await data.read(tabFile(tab))) ?? '' };
      }
      const content = (await data.read(SCRATCH)) ?? '';
      let d: { items?: { type?: string; text?: unknown }[] } | null = null;
      try {
        d = JSON.parse(content);
      } catch {}
      const texts = Array.isArray(d?.items) ? d.items.filter((n) => n?.type === 'text') : [];
      if (!texts.length) return { content };
      const add = texts.map((n) => String(n.text ?? '').trim()).filter(Boolean).join('\n\n');
      if (add) await appendScratch(add);
      d!.items = d!.items!.filter((n) => n?.type !== 'text');
      const next = JSON.stringify(d);
      await data.write(SCRATCH, next, { atomic: true });
      return { content: next };
    },

    'PUT /api/scratch': async ({ content, mode, tab }) => {
      if (mode === 'text' && tab != null && !TAB_ID.test(String(tab))) throw new HttpError(400, 'bad scratch tab');
      await data.write(mode === 'text' ? tabFile(tab) : SCRATCH, String(content ?? ''), { atomic: true });
      return { ok: true };
    },

    'GET /api/scratch/tabs': async () => {
      const { tabs, on } = await scratchTabs();
      const out = [];
      for (const t of tabs) out.push({ ...t, first: firstWords((await data.read(tabFile(t.id))) ?? '') });
      return { tabs: out, on };
    },

    'PUT /api/scratch/tabs': async ({ tabs, on }) => {
      if (!Array.isArray(tabs) || !tabs.length || tabs.some((t) => !TAB_ID.test(String(t?.id)))) throw new HttpError(400, 'bad scratch tabs');
      const next = tabs.map((t) => ({ id: String(t.id), name: String(t.name ?? '').slice(0, 60) }));
      const ids = new Set(next.map((t) => t.id));
      if (ids.size !== next.length) throw new HttpError(400, 'bad scratch tabs');
      const was = await scratchTabs();
      await data.write(SCRATCH_TABS, JSON.stringify({ tabs: next, on: ids.has(on) ? on : next[0].id }), { atomic: true });
      for (const t of was.tabs) if (!ids.has(t.id)) await (t.id === 's' ? data.write(SCRATCH_TEXT, '', { atomic: true }) : data.remove(tabFile(t.id)));
      return { ok: true };
    },

    'GET /api/search': async (_, q) => {
      const needle = String(q.get('q') || '').toLowerCase().trim();
      if (q.get('lines') !== '1') return { paths: needle ? await search.query(needle) : [] };
      if (!needle) return { paths: [], hits: [] };
      const inText: string[] = [];
      const paths = await search.query(needle, inText);
      const hits = [];
      for (const rel of inText.slice(0, MAX_LINE_FILES)) {
        const h = await linesOf(disk, rel, needle);
        if (h) hits.push(h);
      }
      return { paths, hits };
    },

    'GET /api/entries': async (_, q) => {
      let paths;
      try {
        paths = JSON.parse(q.get('paths') || '[]');
      } catch {}
      if (!Array.isArray(paths) || paths.length > MAX_PATHS || !paths.every((p) => typeof p === 'string')) throw new HttpError(400, `paths must be a list of up to ${MAX_PATHS}`);
      const entries: { path: string; gone?: boolean; dir?: boolean; info?: FileInfo }[] = [];
      for (const p of paths) {
        let r;
        try {
          r = guard(p);
        } catch {
          entries.push({ path: p, gone: true });
          continue;
        }
        const st = await disk.stat(r);
        if (!st || (await skips(r))) entries.push({ path: r, gone: true });
        else if (st.dir) entries.push({ path: r, dir: true });
        else {
          const info = await fileInfo(r);
          entries.push(info ? { path: r, info } : { path: r, gone: true });
        }
      }
      return { entries, pins: cleanPins(meta.pins) };
    },
  };

  const NO_META = new Set(['PUT /api/file', 'POST /api/dir', 'PUT /api/scratch', 'PUT /api/scratch/tabs', 'PUT /api/hidden', 'POST /api/reveal', 'POST /api/archive/show']);
  for (const [key, f] of Object.entries(ROUTES))
    if (!key.startsWith('GET ') && !NO_META.has(key))
      ROUTES[key] = async (...a) => {
        if (broken) throw unsaved();
        return f(...a);
      };

  async function pruneGone(now = Date.now()) {
    if (broken || !(await disk.stat(''))?.dir) return 0;
    let changed = 0;
    for (const [rel, f] of Object.entries(meta.files)) {
      const there = !!(await disk.stat(rel));
      if (there && f.gone == null) continue;
      if (there) delete f.gone;
      else if (f.gone == null) f.gone = now;
      else if (now - f.gone > GONE_FOR) delete meta.files[rel];
      else continue;
      changed++;
    }
    if (changed) await saveMeta();
    return changed;
  }

  return { ROUTES, places, addPlace, onPlaces: (fn: () => void) => void (placesHeard = fn), disk, walkFiles, skips, hiddenTop, rulesChanged, search, tree, saveMeta, giveMeta, takeMeta, fresh, pruneGone, get meta() { return meta; }, get broken() { return broken; } };
}
