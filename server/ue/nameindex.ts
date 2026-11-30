import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { isMainThread, parentPort, Worker, workerData } from 'worker_threads';
import { declarations } from '../../public/ue/check.ts';
import { logErr, readJsonAsync } from '../base/util.ts';

const SKIP = new Set(['thirdparty', 'intermediate', 'binaries', 'saved', 'content', 'deriveddatacache', '.git', '.vs', 'node_modules']);
const HEADER = /\.(h|hpp|hh|hxx|inl)$/i;
const BUILD = /^(.+)\.Build\.cs$/i;
const TYPE_NAME = /^[UAFTEI][A-Z][A-Za-z0-9_]*$/;
const RESCAN = 1500;
const MODULE_DIR = /[\\/]([A-Za-z_]\w*)[\\/](?:Public|Private|Classes|Internal)[\\/]/;
const moduleMacro = (f: string) => {
  const m = MODULE_DIR.exec(f);
  return m ? m[1].toUpperCase() + '_API' : null;
};
const FORMAT = 4;

type Read = { types: [string, number, number?][]; macros: [string, number][]; classes: [string, number, string, number][] };
type List = { files: string[]; types: [string, number, number, number?][]; defs: [string, number, number][]; macros: string[]; modules: [string, string][]; classes: [string, number, string, number][] };
type Engine = { key: string; dir: string; version: string; state: 'none' | 'building' | 'ready' | 'failed'; done: number; total: number; built: number; error?: string; types?: Map<string, number>; macros?: Set<string>; buckets?: Map<string, string[]>; list?: List; at?: Map<string, number[]>; sorted?: string[]; cls?: Map<string, number>; mods?: Map<string, string>; wait?: Promise<void> };
type Proj = { root: string; files: Map<string, { mtime: number; read: Read }>; modules: Map<string, string>; dirs: Map<string, string>; scanned: number; types: Map<string, number>; macros: Set<string>; cls: Map<string, { file: string; base: string; flags: number }>; scanning?: Promise<void> };

let dataDir = '';
const init = ({ dataDir: d }: { dataDir: string }) => (dataDir = d);
const indexDir = () => path.join(dataDir, 'ue-index');

function readHeader(src: string): Read {
  const d = declarations(src);
  return { types: d.types, macros: d.macros, classes: d.classes };
}

function defines(cs: string) {
  const out: string[] = [];
  for (const line of cs.split('\n')) {
    if (!/Definitions/.test(line)) continue;
    for (const m of line.matchAll(/"([A-Za-z_]\w*)(?:=[^"]*)?"/g)) out.push(m[1]);
  }
  return out;
}

async function walk(dir: string, heads: string[], builds: string[], depth = 0) {
  if (depth > 20) return;
  const list = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of list) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP.has(e.name.toLowerCase())) await walk(full, heads, builds, depth + 1);
    } else if (HEADER.test(e.name)) heads.push(full);
    else if (BUILD.test(e.name)) builds.push(full);
  }
}

async function readTree(dirs: string[], progress: (done: number, total: number) => void, base = ''): Promise<List> {
  const heads: string[] = [], builds: string[] = [];
  for (const d of dirs) await walk(d, heads, builds);
  const out: List = { files: [], types: [], defs: [], macros: [], modules: [], classes: [] };
  const macros = new Set<string>();
  for (const b of builds) {
    const name = BUILD.exec(path.basename(b))![1];
    out.modules.push([name, base ? path.relative(base, path.dirname(b)) : path.dirname(b)]);
    macros.add(name.toUpperCase() + '_API');
    for (const m of defines(await fs.promises.readFile(b, 'utf8').catch(() => ''))) macros.add(m);
  }
  let done = 0, next = 0;
  const one = async () => {
    while (next < heads.length) {
      const f = heads[next++];
      const src = await fs.promises.readFile(f, 'utf8').catch(() => '');
      const r = readHeader(src);
      if (r.types.length || r.macros.length) {
        const i = out.files.push(base ? path.relative(base, f) : f) - 1;
        for (const [n, line, fwd] of r.types) out.types.push(fwd ? [n, i, line, 1] : [n, i, line]);
        for (const [n, line] of r.macros) out.defs.push([n, i, line]);
        for (const [n, , base, flags] of r.classes) out.classes.push([n, i, base, flags]);
      }
      for (const [m] of r.macros) macros.add(m);
      const api = moduleMacro(f);
      if (api) macros.add(api);
      if (++done % 500 === 0) progress(done, heads.length);
    }
  };
  progress(0, heads.length);
  await Promise.all(Array.from({ length: 16 }, one));
  progress(heads.length, heads.length);
  out.macros = [...macros];
  return out;
}

if (!isMainThread && workerData?.known) {
  const { dirs, base } = workerData.known as { dirs: string[]; base: string };
  readTree(dirs, (done, total) => parentPort!.postMessage({ done, total }), base)
    .then((list) => parentPort!.postMessage({ list }))
    .catch((e) => parentPort!.postMessage({ error: String(e?.message || e) }));
}

async function versionOf(dir: string) {
  const v = await readJsonAsync(path.join(dir, 'Engine', 'Build', 'Build.version'), null);
  return v ? [v.MajorVersion, v.MinorVersion, v.PatchVersion].filter((x) => x != null).join('.') + (v.Changelist ? `-${v.Changelist}` : '') : '';
}

function bucketsOf(names: Iterable<string>) {
  const b = new Map<string, string[]>();
  for (const n of names) {
    if (!TYPE_NAME.test(n)) continue;
    const k = n[0] + n.length;
    const l = b.get(k);
    if (l) l.push(n);
    else b.set(k, [n]);
  }
  return b;
}

function useList(e: Engine, list: List) {
  e.list = list;
  e.types = new Map();
  for (const t of list.types) if (!e.types.has(t[0])) e.types.set(t[0], e.types.size);
  e.macros = new Set(list.macros);
  e.buckets = bucketsOf(e.types.keys());
  e.cls = new Map();
  list.classes.forEach((c, k) => !e.cls!.has(c[0]) && e.cls!.set(c[0], k));
  e.mods = new Map(list.modules.map(([n, d]) => [path.normalize(d).toLowerCase(), n]));
  e.state = 'ready';
}

const engines = new Map<string, Engine>();

async function engineOf(dir: string, rebuild = false): Promise<Engine> {
  const version = await versionOf(dir);
  const key = `${version || 'unknown'}-${createHash('sha1').update(path.normalize(dir).toLowerCase()).digest('hex').slice(0, 8)}`;
  let e = engines.get(key);
  if (e && !rebuild && e.state !== 'failed') return e;
  if (e?.state === 'building') return e;
  e = { key, dir, version, state: 'none', done: 0, total: 0, built: 0 };
  engines.set(key, e);
  const file = path.join(indexDir(), key + '.json');
  if (!rebuild) {
    try {
      const saved = await readJsonAsync(file, null);
      if (saved?.format === FORMAT && saved.dir === dir) {
        e.built = saved.built;
        useList(e, saved.list);
        return e;
      }
    } catch (err) {
      logErr('ue.nameindex.load', err);
    }
  }
  build(e, file);
  return e;
}

function build(e: Engine, file: string) {
  e.state = 'building';
  e.done = e.total = 0;
  const dirs = [path.join(e.dir, 'Engine', 'Source'), path.join(e.dir, 'Engine', 'Plugins')];
  e.wait = new Promise<void>((res) => {
    const finish = async (list: List | null, error?: string) => {
      if (!list) {
        e.state = 'failed';
        e.error = error;
        return res();
      }
      e.built = Date.now();
      useList(e, list);
      try {
        await fs.promises.mkdir(indexDir(), { recursive: true });
        await fs.promises.writeFile(file + '.tmp', JSON.stringify({ format: FORMAT, dir: e.dir, version: e.version, built: e.built, list }));
        await fs.promises.rename(file + '.tmp', file);
      } catch (err) {
        logErr('ue.nameindex.save', err);
      }
      res();
    };
    let w: Worker;
    try {
      w = new Worker(new URL(import.meta.url), { workerData: { known: { dirs, base: e.dir } } });
    } catch {
      readTree(dirs, (d, t) => ((e.done = d), (e.total = t)), e.dir).then((l) => finish(l), (err) => finish(null, String(err?.message || err)));
      return;
    }
    let over = false;
    w.on('message', (m) => {
      if (m.list) (over = true), finish(m.list);
      else if (m.error) (over = true), finish(null, m.error);
      else ((e.done = m.done), (e.total = m.total));
    });
    w.on('error', (err) => !over && ((over = true), finish(null, String(err?.message || err))));
    w.on('exit', () => !over && ((over = true), finish(null, 'the reader stopped')));
  });
}

const projects = new Map<string, Proj>();

async function projectOf(root: string): Promise<Proj> {
  const k = path.normalize(root).toLowerCase();
  let p = projects.get(k);
  if (!p) projects.set(k, (p = { root, files: new Map(), modules: new Map(), dirs: new Map(), scanned: 0, types: new Map(), macros: new Set(), cls: new Map() }));
  if (Date.now() - p.scanned < RESCAN) return p;
  if (!p.scanning) p.scanning = rescan(p).finally(() => (p!.scanning = undefined));
  await p.scanning;
  return p;
}

async function rescan(p: Proj) {
  const heads: string[] = [], builds: string[] = [];
  for (const sub of ['Source', 'Plugins']) await walk(path.join(p.root, sub), heads, builds);
  const seen = new Set(heads);
  for (const f of [...p.files.keys()]) if (!seen.has(f)) p.files.delete(f);
  let changed = false;
  await Promise.all(
    heads.map(async (f) => {
      const st = await fs.promises.stat(f).catch(() => null);
      if (!st) return;
      const had = p.files.get(f);
      if (had && had.mtime === st.mtimeMs) return;
      p.files.set(f, { mtime: st.mtimeMs, read: readHeader(await fs.promises.readFile(f, 'utf8').catch(() => '')) });
      changed = true;
    }),
  );
  const macros = new Set<string>();
  p.modules.clear();
  p.dirs.clear();
  for (const b of builds) {
    const name = BUILD.exec(path.basename(b))![1];
    p.modules.set(path.normalize(path.dirname(b)).toLowerCase(), name);
    p.dirs.set(path.normalize(path.dirname(b)).toLowerCase(), path.normalize(path.dirname(b)));
    macros.add(name.toUpperCase() + '_API');
    for (const m of defines(await fs.promises.readFile(b, 'utf8').catch(() => ''))) macros.add(m);
  }
  if (changed || p.types.size === 0 || seen.size !== p.files.size) {
    p.types = new Map();
    for (const { read } of p.files.values()) for (const [n, line] of read.types) if (!p.types.has(n)) p.types.set(n, line);
    p.cls = new Map();
    for (const [f, { read }] of p.files) for (const [n, , base, flags] of read.classes) if (!p.cls.has(n)) p.cls.set(n, { file: f, base, flags });
  }
  for (const [f, { read }] of p.files) {
    for (const [m] of read.macros) macros.add(m);
    const api = moduleMacro(f);
    if (api) macros.add(api);
  }
  p.macros = macros;
  p.scanned = Date.now();
}

const status = (e: Engine) => ({ state: e.state, version: e.version, done: e.done, total: e.total, built: e.built, names: e.types?.size || 0, macros: e.macros?.size || 0, modules: e.list?.modules.length || 0, error: e.error || null });

async function index(engineDir: string, rebuild = false) {
  return status(await engineOf(engineDir, rebuild));
}

async function settle(engineDir: string) {
  const e = await engineOf(engineDir);
  await e.wait;
  return status(e);
}

async function forget(root: string) {
  const p = projects.get(path.normalize(root).toLowerCase());
  if (p) p.scanned = 0;
}

export type { Engine, Proj };
export { init, index, settle, forget, engineOf, projectOf, status, bucketsOf };
