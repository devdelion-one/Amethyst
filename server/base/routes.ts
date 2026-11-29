import type { FileInfo, TreeNode } from '../../public/base/types.ts';
import { BOARD_EXT, MAX_PATHS, TEXT_EXT } from '../../public/base/files.ts';
import { readFile } from 'fs/promises';
import { HttpError, ID, limiter, newId, raw as fileReply } from './http.ts';
import { show } from './open.ts';
import { DOT, guard } from './paths.ts';
import type { ArchiveStore, Disk, DiskEntry } from './disk.ts';
import { BINARY_EXT, CODE_EXT, MAX_TEXT, baseName, extOf, join, kindOf, parentOf, titleOf, treeCache, type CachedFile } from './tree.ts';
import { gitignore } from './ignore.ts';
import { cleanForget, cleanForgetList, cleanMarks, cleanName, cleanPins, cleanUe, parseMeta, pickMeta, STYLE_OK, type RootMeta } from './meta.ts';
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
}
type Rule = (rel: string, dir?: boolean) => boolean;
type Ignored = ((rel: string, dir: boolean) => boolean) & { listed: Rule; shown: Set<string>; ignored: Rule };

const IGNORE = new Set(['desktop.ini', 'Thumbs.db', '.DS_Store']);
const HIDDEN = new Set(['.git', DOT]);
const BUILT_IN = new Set(['.git', DOT, 'node_modules']);
const MAX_ENTRIES = 10000;
const META = 'meta.json';
const SCRATCH = 'scratch.json';
const SCRATCH_TEXT = 'scratch.md';
const HIDE = 'hide.json';
const GONE_FOR = 30 * 24 * 3600e3;
const UE_HIDE = ['Intermediate', 'Binaries', 'Saved', 'DerivedDataCache', '.vs'];

const utf8 = new TextDecoder();


function fileName(s: unknown) {
  const n = cleanName(s, true);
  if (HIDDEN.has(n.toLowerCase())) throw new HttpError(400, `${n} is kept by the app itself`);
  return n;
}

export function openRoot(disk: Disk, saved: string | null, store: ArchiveStore, data: Disk = disk) {
  const same = (a: string, b: string) => (disk.caseless ? a.toLowerCase() === b.toLowerCase() : a === b);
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
  data.remove('prio.json').catch(() => {});
  const unsaved = () => new HttpError(409, `${META} doesn't parse (${broken}): fix it and try again`);

  let metaWrite: Promise<unknown> = Promise.resolve(), writing = 0, known: number | null | undefined, checking: Promise<void> | null = null;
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
    const i = meta.order.indexOf(from);
    if (i >= 0) {
      if (to && !to.includes('/')) meta.order[i] = to;
      else meta.order.splice(i, 1);
    }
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

  let ignoreRule: { at: number; test: (rel: string, dir?: boolean) => boolean } = { at: -1, test: () => false }, hideRule: { at: number; test: (rel: string, dir?: boolean) => boolean; shown: Set<string> } = { at: -1, test: () => false, shown: new Set() }, seeded = false;
  const cleanHide = (l: unknown): string[] => (Array.isArray(l) ? l : []).map((n) => String(n).trim()).filter((n) => n && n.length <= 200 && !/[\r\n]/.test(n)).slice(0, 200);
  async function hideList() {
    try {
      return cleanHide(JSON.parse((await data.read(HIDE)) ?? '[]'));
    } catch {
      return [];
    }
  }
  let rules: { at: number; p: Promise<Ignored> } | null = null;
  const ignores = () => (rules && Date.now() - rules.at < 300 ? rules : (rules = { at: Date.now(), p: readRules() })).p;
  function rulesChanged() {
    tree.forget();
    ignoreRule.at = hideRule.at = -1;
    rules = null;
    return ignores().catch(() => {});
  }
  async function readRules(): Promise<Ignored> {
    const at = (await disk.stat('.gitignore'))?.mtime || 0;
    if (at !== ignoreRule.at) ignoreRule = { at, test: at ? gitignore(await disk.read('.gitignore'), disk.caseless) : () => false };
    let hat = (await data.stat(HIDE))?.mtime || 0;
    if (!hat && !seeded) {
      seeded = true;
      if ((await disk.list('')).some((e) => e.file && /\.uproject$/i.test(e.name))) {
        await data.write(HIDE, JSON.stringify(UE_HIDE, null, 2) + '\n', { atomic: true });
        hat = (await data.stat(HIDE))?.mtime || 0;
      }
    }
    if (hat !== hideRule.at) {
      const list = hat ? await hideList() : [];
      hideRule = { at: hat, test: hat ? gitignore(list.join('\n'), disk.caseless) : () => false, shown: new Set(list.filter((n) => n.startsWith('!')).map((n) => n.slice(1).replace(/^\/|\/$/g, '').toLowerCase())) };
    }
    const test = (rel: string, dir: boolean) => ignoreRule.test(rel, dir) || hideRule.test(rel, dir);
    test.listed = hideRule.test;
    test.shown = hideRule.shown;
    test.ignored = ignoreRule.test;
    return test;
  }
  const leftOut = (name: string, rel: string, dir: boolean, ignored: Ignored) => {
    const low = name.toLowerCase();
    return IGNORE.has(name) || (BUILT_IN.has(low) ? !ignored.shown.has(low) : ignored(rel, dir));
  };
  const hiddenTop = (rel: string) => {
    const top = rel.split('/')[0].toLowerCase();
    return BUILT_IN.has(top) && !hideRule.shown.has(top);
  };
  const listed = async (rel: string) => (await disk.list(rel)).sort((a, b) => a.name.localeCompare(b.name));

  const slots = limiter(8);
  const listing = (rel: string) => tree.list(rel, () => slots(() => listed(rel)));
  const quiet = <T>(p: Promise<T>) => (p.catch(() => {}), p);

  async function scan(rel: string): Promise<TreeNode> {
    const ignored = await ignores(), budget = { left: MAX_ENTRIES, hidden: 0, cut: false };
    const jobs: Promise<unknown>[] = [], ahead = new Map<string, Promise<DiskEntry[]>>();
    const walk = async (rel: string): Promise<TreeNode> => {
      const node: TreeNode = { path: rel, name: baseName(rel), dirs: [], files: [] };
      const list = tree.listed(rel) ?? (await (ahead.get(rel) ?? listing(rel)));
      for (const e of list) {
        const r = join(rel, e.name);
        if (e.dir && budget.left > 0 && !ahead.has(r) && !leftOut(e.name, r, true, ignored)) ahead.set(r, quiet(listing(r)));
      }
      for (const e of list) {
        const r = join(rel, e.name);
        if (leftOut(e.name, r, e.dir, ignored)) {
          if (ignored.listed(r, e.dir)) budget.hidden++;
          continue;
        }
        if (budget.left-- <= 0) {
          budget.cut = true;
          break;
        }
        if (e.dir) node.dirs.push(await walk(r));
        else if (e.file) {
          const c = tree.known(r);
          if (c) {
            node.files.push(infoOf(r, e.name, c));
            continue;
          }
          const f = {} as FileInfo;
          node.files.push(f);
          jobs.push(quiet(fileInfo(r).then((i) => Object.assign(f, i))));
        }
      }
      return node;
    };
    const node = await walk(rel);
    await Promise.all(jobs);
    if (!rel && budget.cut) node.cut = MAX_ENTRIES;
    if (!rel && budget.hidden) node.hidden = budget.hidden;
    return node;
  }

  async function fileInfo(rel: string): Promise<FileInfo> {
    const name = baseName(rel);
    const c = await tree.file(rel, () =>
      slots(async () => {
        const st = (await disk.stat(rel))!;
        const c: CachedFile = { title: titleOf(name), kind: kindOf(name), size: st.size, mtime: st.mtime };
        if (c.kind === 'file' && (await isText(rel, st.size).catch(() => false))) c.kind = 'code';
        if (c.kind === 'board' && !(await head(rel).catch(() => 'data-mind="board"')).includes('data-mind="board"')) Object.assign(c, { kind: 'code', title: name });
        return c;
      }),
    );
    return infoOf(rel, name, c);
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
  const archiveList = (): ArchiveEntry[] => (Array.isArray(meta.archive) ? meta.archive.filter((a) => a && ID.test(a.id) && a.type !== 'sticky' && fileEntry(a)) : []);
  const archivedPath = (a: ArchiveEntry) => `${a.type === 'folder' ? 'folders' : 'thoughts'}/${a.name}`;

  async function countFiles(dir: string): Promise<number> {
    let n = 0;
    for (const e of await store.list(dir)) {
      if (HIDDEN.has(e.name) || IGNORE.has(e.name)) continue;
      if (e.dir) n += await countFiles(join(dir, e.name));
      else if (e.file) n++;
    }
    return n;
  }

  async function relocate(from: string, dest: string) {
    await disk.move(from, dest);
    remap(from, dest);
    await saveMeta();
    return { path: dest, title: titleOf(baseName(dest)) };
  }

  const ROUTES: Record<string, (...a: any[]) => any> = {
    'GET /api/raw': async (_, q) => {
      const p = await disk.real!(guard(q.get('path')));
      return fileReply(await readFile(p), p, "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; sandbox", { type: 'text/plain; charset=utf-8' });
    },

    'POST /api/reveal': async ({ path: rel }) => show(await disk.real!(guard(rel))),

    'POST /api/archive/show': async () => show(store.abs('')),

    'GET /api/tree': async () => ({ root: await scan(''), order: meta.order, layout: meta.layout, dirs: meta.dirs, pins: cleanPins(meta.pins), marks: cleanMarks(meta.marks) }),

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

    'GET /api/hidden': async () => {
      const hidden = await hideList(), ignored = await ignores();
      const named = new Set(hidden.filter((n) => !n.startsWith('!')).map((n) => n.replace(/^\/|\/$/g, '').toLowerCase()));
      const names = new Set([...BUILT_IN, ...(await disk.list('')).filter((e) => e.dir).map((e) => e.name)]);
      const folders = [...names].sort((a, b) => a.localeCompare(b)).map((name) => {
        const built = BUILT_IN.has(name.toLowerCase()), out = leftOut(name, name, true, ignored);
        return { name, built, hidden: out, flip: built || (!ignored.ignored(name, true) && (!out || named.has(name.toLowerCase()))) };
      });
      return { hidden, folders };
    },

    'PUT /api/hidden': async ({ hidden }) => {
      if (!Array.isArray(hidden)) throw new HttpError(400, 'hidden must be a list');
      await data.write(HIDE, JSON.stringify(cleanHide(hidden), null, 2) + '\n', { atomic: true });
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

    'GET /api/forget': async () => ({ items: cleanForget(meta.forget), list: cleanForgetList(meta.forgetList) }),

    'PUT /api/forget-list': async (list) => {
      if (!list || typeof list !== 'object') throw new HttpError(400, 'list must be an object');
      meta.forgetList = cleanForgetList(list);
      await saveMeta();
      return { ok: true };
    },

    'PUT /api/forget': async ({ items }) => {
      if (!Array.isArray(items)) throw new HttpError(400, 'items must be a list');
      meta.forget = cleanForget(items);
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
      if (srcIsDir && (same(dir, src) || dir.toLowerCase().startsWith(src.toLowerCase() + '/'))) throw new HttpError(400, 'cannot move a folder into itself');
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
      const clean = String(rel || '').split('/').map(fileName).filter(Boolean).join('/');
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

    'POST /api/archive': async ({ path: rel }) => {
      if (!rel) throw new HttpError(400, 'path required');
      const src = guard(rel);
      const st = await disk.stat(src);
      if (!st) throw new HttpError(404, 'not there');
      const dir = st.dir ? 'folders' : 'thoughts';
      await store.mkdir(dir);
      const name = baseName(src);
      const ext = st.dir ? '' : extOf(name);
      const dest = await uniquePath(dir, name.slice(0, name.length - ext.length), ext, null, store);
      const { left } = (await store.take(src, dest)) ?? {};
      const kept: Record<string, Record<string, unknown>> = {};
      for (const key of ['files', 'dirs', 'layout']) {
        kept[key] = {};
        for (const [k, v] of Object.entries(meta[key])) if (k === src || k.startsWith(src + '/')) kept[key][k.slice(src.length)] = v;
      }
      const order = meta.order.indexOf(src);
      remap(src, null);
      meta.archive = archiveList();
      const id = newId();
      meta.archive.unshift({ id, type: st.dir ? 'folder' : 'thought', title: titleOf(name), name: baseName(dest), from: src, at: Date.now(), meta: kept, order: order >= 0 ? order : undefined });
      await saveMeta();
      return { ok: true, id, left };
    },

    'POST /api/restore': async ({ id }) => {
      const a = archiveList().find((x) => x.id === id);
      if (!a) throw new HttpError(404, 'not in the archive');
      const src = archivedPath(a);
      if (!(await store.stat(src))) {
        meta.archive = archiveList().filter((x) => x !== a);
        await saveMeta();
        throw new HttpError(404, 'its file is gone from the archive');
      }
      let parent = parentOf(a.from || a.name);
      if (!parent || parent.split('/').some((s) => s.startsWith('.')) || !(await isDir(parent))) parent = '';
      const back = !!a.from && parentOf(a.from) === parent;
      const name = a.from ? baseName(a.from) : a.name;
      const ext = a.type === 'folder' ? '' : extOf(name);
      const to = await uniquePath(guard(parent), name.slice(0, name.length - ext.length), ext);
      const { left } = (await store.give(src, to)) ?? {};
      for (const key of ['files', 'dirs', 'layout']) for (const [k, v] of Object.entries(a.meta?.[key] || {})) meta[key][to + k] = v;
      const bag = a.type === 'folder' ? meta.dirs : meta.files;
      if (!back) {
        delete meta.layout[to];
        delete bag[to]?.pin;
      }
      if (!to.includes('/') && a.type === 'folder' && !meta.order.includes(to)) meta.order.splice(Math.min(a.order ?? Infinity, meta.order.length), 0, to);
      meta.archive = archiveList().filter((x) => x !== a);
      await saveMeta();
      return { path: to, back, left };
    },

    'POST /api/purge': async ({ id }) => {
      const a = archiveList().find((x) => x.id === id);
      if (!a) throw new HttpError(404, 'not in the archive');
      await store.remove(archivedPath(a));
      meta.archive = archiveList().filter((x) => x !== a);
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
      if (q.get('mode') === 'text') return { content: (await data.read(SCRATCH_TEXT)) ?? '' };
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

    'PUT /api/scratch': async ({ content, mode }) => {
      await data.write(mode === 'text' ? SCRATCH_TEXT : SCRATCH, String(content ?? ''), { atomic: true });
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
        else entries.push({ path: r, info: await fileInfo(r) });
      }
      return { entries, pins: cleanPins(meta.pins) };
    },
  };

  const NO_META = new Set(['PUT /api/file', 'POST /api/dir', 'PUT /api/scratch', 'PUT /api/hidden', 'POST /api/reveal', 'POST /api/archive/show']);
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

  return { ROUTES, disk, walkFiles, skips, hiddenTop, rulesChanged, search, tree, saveMeta, fresh, pruneGone, get meta() { return meta; }, get broken() { return broken; } };
}
