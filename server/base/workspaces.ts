import fs from 'fs';
import os from 'os';
import path from 'path';
import type { IncomingMessage } from 'http';
import type { Project } from '../../public/base/types.ts';
import type { Routes } from './http.ts';
import type { Live } from './live.ts';
import { HttpError, HEX, ID, newId } from './http.ts';
import { DOT, pathKey, samePath, within } from './paths.ts';
import { exists, isDir, isEnoent, logErr } from './util.ts';
import { dataDir } from './datadir.ts';
import { openRoot } from './routes.ts';
import { cleanName } from './meta.ts';
import { folderArg, makeFolder, nodeDisk, onTouch, touch } from './disk.ts';
import { archiveStore } from './archive.ts';
import { hiddenAway, keepFor, locFor, newPlace, projectDisk, relIn } from './elsewhere.ts';

const fsp = fs.promises;
export type Root = ReturnType<typeof openRoot> & { ROOT: string };
export interface WsEntry {
  id: string;
  name: string;
  path: string;
  desc?: string;
  color: string | null;
  pin?: number | null;
}
export type Ws = WsEntry & { home: boolean; loose: boolean; root: Root };
type Caller = (a: Record<string, unknown>) => { pid: string; root: string } | null;

export const HOME = 'main';
let WS_DIR = '', FIRST: string | null = null, HOME_ROOT: Root, caller: Caller = () => null;
export const wsDir = () => WS_DIR;
export const homeRoot = () => HOME_ROOT;

const roots = new Map<string, Root>();
onTouch((p) => {
  for (const R of roots.values()) {
    const rel = relIn(R.ROOT, p);
    if (rel != null) R.tree.changed(rel || null);
  }
});
export function rootAt(dir: string): Root {
  const key = pathKey(dir);
  if (!roots.has(key)) {
    const data = dataDir(dir);
    let saved: string | null = null, unread = '';
    try {
      saved = fs.readFileSync(path.join(data, 'meta.json'), 'utf8');
    } catch (e) {
      if (!isEnoent(e)) unread = (e as Error).message;
    }
    const disk = projectDisk(dir), away = { hidden: () => hiddenAway(dir), pick: (to: unknown, but?: string) => newPlace(dir, to, but), loc: (abs: string) => locFor(dir, abs) };
    const R = Object.assign(openRoot(disk, saved, archiveStore(dir, disk), nodeDisk(data), unread, away), { ROOT: dir });
    keepFor(dir, () => R.meta);
    if (R.broken) console.error(`${path.join(data, 'meta.json')} ${unread ? "can't be read" : "doesn't parse"} (${R.broken}): it is not saved until it is fixed`);
    setTimeout(() => R.pruneGone().catch((e) => logErr('workspaces.pruneGone', e)), 5000).unref();
    roots.set(key, R);
  }
  return roots.get(key)!;
}

export function cleanProjects(list: any): Project[] {
  const out: Project[] = [];
  const pin = (p: any) => (Number.isInteger(p?.pin) && p.pin > 0 ? p.pin : Infinity);
  for (const p of [...(Array.isArray(list) ? list : [])].sort((a, b) => pin(a) - pin(b) || 0)) {
    const id = String(p?.id || '');
    if (!ID.test(id) || out.some((o) => o.id === id) || typeof p.path !== 'string' || !path.isAbsolute(p.path)) continue;
    out.push({ id, name: cleanName(p.name) || path.basename(p.path) || 'Project', path: path.resolve(p.path), desc: String(p.desc ?? '').slice(0, 2000), color: HEX.test(p.color) ? p.color : null });
  }
  return out.slice(0, 200);
}

function cleanWorkspaces(list: any): WsEntry[] {
  const out: WsEntry[] = [];
  for (const w of Array.isArray(list) ? list : []) {
    const id = String(w?.id || '');
    if (!ID.test(id) || out.some((o) => o.id === id) || typeof w.path !== 'string' || !path.isAbsolute(w.path)) continue;
    const p = id === HOME ? WS_DIR : path.resolve(w.path);
    if (out.some((o) => samePath(o.path, p)) || (id !== HOME && samePath(p, WS_DIR))) continue;
    out.push({ id, name: cleanName(w.name) || path.basename(p) || 'Workspace', path: p, desc: String(w.desc ?? '').slice(0, 2000), color: HEX.test(w.color) ? w.color : null, pin: Number.isInteger(w.pin) && w.pin > 0 ? w.pin : null });
  }
  return out.slice(0, 100);
}

export function openWorkspaces(o: { dir: string; first: string | null; caller: Caller }) {
  WS_DIR = o.dir;
  FIRST = o.first;
  caller = o.caller;
  fs.mkdirSync(WS_DIR, { recursive: true });
  HOME_ROOT = rootAt(WS_DIR);
  cleaned.add(HOME_ROOT);
  const m = HOME_ROOT.meta;
  const fresh = !Array.isArray(m.workspaces);
  m.workspaces = cleanWorkspaces(m.workspaces);
  if (!Array.isArray(m.projects)) m.projects = [];
  const add = FIRST && !m.projects.some((p: Project) => samePath(path.resolve(p.path), FIRST!));
  if (add) m.projects.push({ id: newId(), name: path.basename(FIRST!), path: FIRST });
  m.projects = cleanProjects(m.projects);
  const first = typeof m.welcomed !== 'boolean';
  if (first) m.welcomed = !fresh || !!process.env.MIND_WELCOMED;
  if ((fresh || add || first) && !HOME_ROOT.broken) HOME_ROOT.saveMeta();
}

export const wsList = (): WsEntry[] => HOME_ROOT.meta.workspaces;

const cleaned = new Set<Root>();
export function wsRoot(w: WsEntry) {
  const R = rootAt(w.path);
  if (!cleaned.has(R)) {
    cleaned.add(R);
    R.meta.projects = cleanProjects(R.meta.projects);
  }
  return R;
}
export const homeListed = () => wsList().some((w) => w.id === HOME);
export const liveWorkspaces = () => wsList().filter((x) => fs.existsSync(x.path));
export function wsById(id: string): Ws {
  const w = wsList().find((x) => x.id === (id || HOME)) || ((id || HOME) === HOME ? { id: HOME, name: 'outside a workspace', path: WS_DIR, color: null } : null);
  if (!w) throw new HttpError(404, 'no such workspace');
  if (w.id !== HOME && !fs.existsSync(w.path)) throw new HttpError(404, `workspace folder not found: ${w.path}`);
  return { ...w, home: w.id === HOME, loose: w.id === HOME && !homeListed(), root: wsRoot(w) };
}

function wsPath(W: Ws, rel: unknown) {
  const abs = path.resolve(W.path, String(rel || ''));
  if (!within(abs, W.path) || path.relative(W.path, abs).split(path.sep)[0] === DOT) throw new HttpError(400, 'outside the workspace');
  return abs;
}

export function projectRoot(W: Ws, id: string) {
  if (!id) return W.root;
  const p = W.root.meta.projects.find((x: Project) => x.id === id);
  if (!p) throw new HttpError(404, 'no such project');
  if (!fs.existsSync(p.path)) throw new HttpError(404, `project folder not found: ${p.path}`);
  return rootAt(p.path);
}

function scopeOf(W: Ws, pid: string) {
  const at = (a: Live, dir: string) => samePath(path.resolve(dir), path.resolve(a.cwd || ''));
  return (a: Live) => {
    if (!a.pid && at(a, W.root.ROOT)) return pid ? null : { pid: '', project: '' };
    const list = W.root.meta.projects;
    const p = list.find((x: Project) => x.id === a.pid) || list.find((x: Project) => at(a, x.path));
    return p && (!pid || p.id === pid) ? { pid: p.id, project: p.name } : null;
  };
}
export const widOf = (req: IncomingMessage, url: URL) => String(req.headers['x-mind-workspace'] ?? url.searchParams.get('w') ?? '');
export const pidOf = (req: IncomingMessage, url: URL) => String(req.headers['x-mind-project'] ?? url.searchParams.get('p') ?? '');
export const whereIn = (req: IncomingMessage, url: URL) => {
  const W = wsById(widOf(req, url));
  return { W, R: projectRoot(W, pidOf(req, url)) };
};
export const scopeIn = (req: IncomingMessage, url: URL) => scopeOf(whereIn(req, url).W, pidOf(req, url));

const allProjects = function* () {
  for (const w of wsList()) {
    if (!fs.existsSync(w.path)) continue;
    for (const p of wsRoot(w).meta.projects as Project[]) yield { w, p };
  }
};
export const projectAt = (dir: string) => {
  let best = '';
  for (const { p } of allProjects()) if (within(dir, p.path) && p.path.length > best.length) best = p.path;
  return best;
};
export const projectsOf = (dir: string) => {
  for (const w of wsList()) {
    if (!fs.existsSync(w.path)) continue;
    const list = (wsRoot(w).meta.projects as Project[]).map((p) => p.path);
    if (within(dir, w.path) || list.some((p) => within(dir, p))) return list;
  }
  return [dir];
};
export const projectDir = (pid: string) => {
  for (const { p } of allProjects()) if (p.id === pid && fs.existsSync(p.path)) return rootAt(p.path).ROOT;
  return '';
};
export const projectName = (pid: string) => {
  for (const { p } of allProjects()) if (p.id === pid) return p.name;
  return 'another project';
};
export const workspaceOf = (pid: string, cwd?: string) => {
  const all: WsEntry[] = homeListed() ? wsList() : [...wsList(), { id: HOME, name: '', path: WS_DIR, color: null }];
  const w = all.find((x) => fs.existsSync(x.path) && (pid ? (wsRoot(x).meta.projects as Project[]).some((p) => p.id === pid) : samePath(path.resolve(wsRoot(x).ROOT), path.resolve(cwd || ''))));
  return w?.id || '';
};
export const findProject = (name: string) => {
  const want = String(name || '').trim();
  if (!want) return null;
  let best: Project | null = null;
  for (const { p } of allProjects()) if ((p.name.toLowerCase() === want.toLowerCase() || p.id === want) && (!best || p.path.length > best.path.length)) best = p;
  return best ? { id: best.id, name: best.name, path: best.path } : null;
};

export type ResolveWsArgs = { workspace?: unknown; by?: unknown; key?: unknown; pid?: string; wid?: string; cwd?: unknown; targetDir?: string };
export function resolveWorkspace(a: ResolveWsArgs): Ws {
  const live = liveWorkspaces();
  const want = String(a.workspace || '').trim();
  if (want) {
    const hit = live.find((w) => w.id === want || w.name.toLowerCase() === want.toLowerCase());
    if (!hit) {
      const names = live.map((w) => w.name).join(', ');
      throw new HttpError(404, names ? `no workspace named "${want}": available workspaces are ${names}` : `no workspace named "${want}": open or make a workspace in Amethyst first`);
    }
    return wsById(hit.id);
  }
  const who = a.by ? caller(a as Record<string, unknown>) : null;
  const pid = who ? who.pid : a.pid || '';
  if (pid) {
    const hit = live.find((w) => (wsRoot(w).meta.projects as Project[]).some((p) => p.id === pid));
    if (hit) return wsById(hit.id);
  }
  if (who?.root) {
    const hit = live.find((w) => within(who.root, w.path));
    if (hit) return wsById(hit.id);
  }
  if (a.wid) {
    const hit = live.find((w) => w.id === a.wid);
    if (hit) return wsById(hit.id);
  }
  if (a.targetDir) {
    const hit = live.filter((w) => within(a.targetDir!, w.path)).sort((x, y) => y.path.length - x.path.length)[0];
    if (hit) return wsById(hit.id);
  }
  if (live.length === 1) return wsById(live[0].id);
  if (live.length > 1) throw new HttpError(400, `which workspace? pass --workspace with one of: ${live.map((w) => w.name).join(', ')}`);
  throw new HttpError(400, 'a project goes in a workspace: open or make one in Amethyst first');
}

export async function checkWorkspace(dir: unknown) {
  const p = folderArg(dir);
  const twin = wsList().find((w) => samePath(w.path, p));
  if (twin) throw new HttpError(409, `that folder already is the workspace “${twin.name}”`);
  if (within(WS_DIR, p) || within(p, WS_DIR)) throw new HttpError(400, `that folder is Amethyst's own (${WS_DIR}): pick another`);
  const own = HOME_ROOT.meta.projects.find((x: Project) => samePath(x.path, p));
  if (own) throw new HttpError(409, `that folder is the project “${own.name}”`);
  for (const w of wsList()) {
    if (!(await isDir(w.path))) continue;
    const pj = wsRoot(w).meta.projects.find((x: Project) => samePath(x.path, p));
    if (pj) throw new HttpError(409, `that folder is the project “${pj.name}”`);
  }
  if ((await exists(p)) && !(await isDir(p))) throw new HttpError(400, 'that is a file, not a folder');
  return p;
}

export async function makeWorkspace(name: unknown, dir: unknown) {
  const p = await checkWorkspace(dir);
  await makeFolder(p);
  const w: WsEntry = { id: newId(), name: cleanName(name) || path.basename(p) || 'Workspace', path: p, color: null };
  const R = wsRoot(w);
  if (!R.meta.projects.length) {
    for (const d of await fsp.readdir(p, { withFileTypes: true }).catch(() => [])) {
      const sub = path.join(p, d.name);
      if (d.isDirectory() && !d.name.startsWith('.') && !wsList().some((x) => samePath(x.path, sub)) && (await isDir(dataDir(sub)))) R.meta.projects.push({ id: newId(), name: d.name, path: sub, desc: '', color: null });
    }
    R.meta.projects = cleanProjects(R.meta.projects);
    if (R.meta.projects.length) await R.saveMeta();
  }
  HOME_ROOT.meta.workspaces.push(w);
  await HOME_ROOT.saveMeta();
  return w;
}

export const ROUTES: Routes = {
  'GET /api/workspaces': async () => {
    const last = [...wsList()].reverse().find((w) => w.id !== HOME);
    return {
      home: HOME,
      suggest: last ? path.dirname(last.path) : os.homedir(),
      workspaces: await Promise.all(
        wsList().map(async (w) => {
          const missing = !(await isDir(w.path));
          const projects = missing ? [] : wsRoot(w).meta.projects.map((p: Project) => ({ name: p.name, color: p.color }));
          return { ...w, home: w.id === HOME, missing, projects };
        }),
      ),
    };
  },

  'PUT /api/workspaces': async ({ workspaces }) => {
    if (!Array.isArray(workspaces)) throw new HttpError(400, 'workspaces must be a list');
    const old = new Map<string, any>(wsList().map((w) => [w.id, w]));
    HOME_ROOT.meta.workspaces = cleanWorkspaces(workspaces.filter((w: any) => old.has(w?.id)).map((w: any) => ({ ...w, path: old.get(w.id).path })));
    await HOME_ROOT.saveMeta();
    return { ok: true };
  },

  'POST /api/workspace': async ({ name, path: dir }) => makeWorkspace(name, dir),

  'GET /api/where': async (_, q) => {
    const name = String(q!.get('project') || '').trim(), raw = String(q!.get('path') || '').trim();
    const dir = raw && path.isAbsolute(raw) ? path.resolve(raw) : null;
    if (!name && !dir) throw new HttpError(400, 'give path (a full folder path) or project (a name)');
    let best: { w: WsEntry; p: Project } | null = null;
    for (const w of wsList()) {
      if (!(await isDir(w.path))) continue;
      for (const p of wsRoot(w).meta.projects as Project[]) {
        const hit = name ? p.name.toLowerCase() === name.toLowerCase() || p.id === name : within(dir!, p.path);
        if (hit && (!best || p.path.length > best.p.path.length)) best = { w, p };
      }
    }
    if (best) return { workspace: best.w.id, project: best.p.id, name: best.p.name, path: best.p.path };
    if (name) throw new HttpError(404, `no project named ${name}`);
    const ws = wsList().filter((w) => within(dir!, w.path)).sort((a, b) => b.path.length - a.path.length)[0];
    if (ws) return { workspace: ws.id, project: '', name: ws.name, path: ws.path };
    throw new HttpError(404, `${dir} is in no Amethyst project: run it in a project's folder, or give --project <name>`);
  },
};

export const WS_ROUTES: Routes = {
  'GET /api/workspace': async (_, __, W: Ws) => ({
    id: W.id,
    name: W.name,
    home: W.home,
    loose: W.loose,
    dir: W.path,
    suggest: !W.home ? W.path : W.root.meta.projects[0]?.path || FIRST ? path.dirname(W.root.meta.projects[0]?.path || FIRST) : os.homedir(),
    projects: await Promise.all(W.root.meta.projects.map(async (p: Project) => ((await isDir(p.path)) ? p : { ...p, missing: true }))),
    desc: W.desc || '',
  }),

  'PUT /api/workspace': async ({ desc }, _, W: Ws) => {
    const w = wsList().find((x) => x.id === W.id);
    if (!w) throw new HttpError(400, 'outside a workspace there is no workspace note');
    w.desc = String(desc ?? '').slice(0, 2000);
    await HOME_ROOT.saveMeta();
    return { ok: true };
  },

  'GET /api/wsdir': async (_, q, W: Ws) => {
    const abs = wsPath(W, q!.get('path') || '');
    const list = await fsp.readdir(abs, { withFileTypes: true }).catch((e) => {
      throw e.code === 'ENOENT' ? new HttpError(404, 'that folder is not there') : e;
    });
    const entries = list.filter((d) => d.name !== DOT && (d.isDirectory() || d.isFile())).map((d) => ({ name: d.name, dir: d.isDirectory() }));
    entries.sort((a: any, b: any) => b.dir - a.dir || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    return { dir: abs, entries };
  },

  'POST /api/wsfile': async ({ dir = '', name, folder, content = '' }, _, W: Ws) => {
    const base = String(name ?? '').trim();
    if (!base || /[\\/:*?"<>|]/.test(base) || /^\.+$/.test(base) || base === DOT) throw new HttpError(400, 'not a file name');
    const at = wsPath(W, dir);
    const ext = folder ? '' : path.extname(base), stem = base.slice(0, base.length - ext.length);
    let to = path.join(at, base);
    for (let i = 2; await exists(to); i++) to = path.join(at, `${stem} (${i})${ext}`);
    if (folder) await fsp.mkdir(to);
    else await fsp.writeFile(touch(to), String(content).slice(0, 1e6), { flag: 'wx' });
    return { path: to, rel: path.relative(W.path, to) };
  },

  'GET /api/wsnote': async (_, __, W: Ws) => {
    const p = path.join(W.path, 'workspace.md');
    const text = await fsp.readFile(p, 'utf8').catch((e) => {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    });
    return { path: p, text };
  },

  'POST /api/wsnote': async (_, __, W: Ws) => {
    const p = path.join(W.path, 'workspace.md');
    await fsp.writeFile(touch(p), `# ${W.name}\n\n`, { flag: 'wx' }).catch((e) => {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    });
    return { path: p };
  },

  'PUT /api/projects': async ({ projects }, _, W: Ws) => {
    if (!Array.isArray(projects)) throw new HttpError(400, 'projects must be a list');
    const old = new Map<string, any>(W.root.meta.projects.map((p: Project) => [p.id, p]));
    W.root.meta.projects = cleanProjects(projects.filter((p: any) => old.has(p?.id)).map((p: any) => ({ ...p, path: old.get(p.id).path })));
    await W.root.saveMeta();
    return { ok: true };
  },
};
