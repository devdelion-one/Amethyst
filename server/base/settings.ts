import fs from 'fs';
import path from 'path';
import type { Project, Routes } from '../../public/base/types.ts';
import { HttpError } from './http.ts';
import { DOT, samePath, within } from './paths.ts';
import { isDir, replace, unBom } from './util.ts';
import { folderArg } from './disk.ts';
import { ARCHIVE_BUSY, archiveBusy, archiveDefault, archiveDir, archiveTo, moveArchive } from './archive.ts';
import { browserFound, setBrowser } from './open.ts';
import { homeRoot, wsDir, wsList, wsRoot } from './workspaces.ts';

const fsp = fs.promises;
type Tools = { chats: boolean; asks: boolean; path: boolean; debug: boolean };

let WORKTREES = '', cliNow = '';
let cli: (on: boolean) => Promise<string> = async () => '';
export function initSettings(o: { worktrees: string; cli: (on: boolean) => Promise<string> }) {
  WORKTREES = o.worktrees;
  cli = o.cli;
  setBrowser(() => homeRoot().meta.browser || 'msedge');
}
export const placeCli = (on: boolean) => cli(on).then((r) => (cliNow = r));

export const toolsNow = (): Tools => {
  const t = homeRoot().meta.tools || {};
  return { chats: t.chats !== false, asks: t.asks === true, path: t.path !== false, debug: t.debug !== false };
};
export const worktreesDir = () => {
  const w = homeRoot().meta.worktrees;
  return typeof w === 'string' && path.isAbsolute(w) ? path.resolve(w) : WORKTREES;
};
export const worktreesDefault = () => WORKTREES;

async function saveTools(tools: any) {
  if (typeof tools !== 'object') throw new HttpError(400, 'tools: { chats, asks, path, debug }');
  const H = homeRoot(), was = toolsNow(), now = { ...was };
  for (const k of ['chats', 'asks', 'path', 'debug'] as const) if (typeof tools[k] === 'boolean') now[k] = tools[k];
  H.meta.tools = now;
  await H.saveMeta();
  if (now.path !== was.path) await placeCli(now.path);
  return { tools: toolsNow(), cli: cliNow };
}

async function saveWorktrees(worktrees: unknown) {
  const H = homeRoot();
  const to = String(worktrees).trim() ? folderArg(worktrees) : WORKTREES;
  if (!samePath(to, WORKTREES))
    for (const w of wsList()) {
      if (within(to, w.path)) throw new HttpError(400, `that folder is inside the workspace “${w.name}”: worktrees go outside every project`);
      if (!(await isDir(w.path))) continue;
      const pj = wsRoot(w).meta.projects.find((p: Project) => within(to, p.path) || within(p.path, to));
      if (pj) throw new HttpError(400, `that folder ${within(to, pj.path) ? 'is inside' : 'holds'} the project “${pj.name}”: worktrees go outside every project`);
    }
  if (samePath(to, WORKTREES)) delete H.meta.worktrees;
  else H.meta.worktrees = to;
  await H.saveMeta();
  return { worktrees: worktreesDir() };
}

async function saveBrowser(browser: unknown) {
  const H = homeRoot(), b = String(browser).trim();
  if (b && !(await browserFound(b))) throw new HttpError(400, `Windows can't find a program named ${b}. Type its full path, such as C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe.`);
  if (b) H.meta.browser = b;
  else delete H.meta.browser;
  setBrowser(() => b || 'msedge');
  await H.saveMeta();
  return { browser: b };
}

async function saveArchive(archive: unknown) {
  if (archiveBusy()) throw new HttpError(409, ARCHIVE_BUSY);
  const from = archiveDir(), fallback = archiveDefault();
  const to = archive ? folderArg(archive) : fallback;
  const stopped = archiveTo();
  if (stopped && !samePath(to, stopped)) throw new HttpError(409, `moving the archive folder to ${stopped} stopped halfway: pick that folder again to finish it`);
  if (samePath(to, from)) return { archive: from };
  if (within(to, from) || within(from, to)) throw new HttpError(400, 'that folder overlaps the archive folder');
  if (!samePath(to, fallback))
    for (const w of wsList()) {
      if (within(to, w.path)) throw new HttpError(400, `that folder is inside the workspace “${w.name}”`);
      if (!(await isDir(w.path))) continue;
      const pj = wsRoot(w).meta.projects.find((p: Project) => within(to, p.path));
      if (pj) throw new HttpError(400, `that folder is inside the project “${pj.name}”`);
    }
  return moveArchive(from, to);
}

const SAVES: Record<string, (v: any) => Promise<unknown>> = { tools: saveTools, worktrees: saveWorktrees, browser: saveBrowser, archive: saveArchive };

const keysFile = () => path.join(wsDir(), DOT, 'keys.json');
async function readKeys() {
  const KEYS = keysFile();
  await fsp.mkdir(path.dirname(KEYS), { recursive: true });
  try {
    const keys = JSON.parse(unBom(await fsp.readFile(KEYS, 'utf8')));
    if (!keys || typeof keys !== 'object' || Array.isArray(keys)) throw new Error('not an object');
    return { keys, path: KEYS, exists: true };
  } catch (e) {
    return { keys: {}, path: KEYS, exists: (e as NodeJS.ErrnoException).code !== 'ENOENT', broken: (e as NodeJS.ErrnoException).code !== 'ENOENT' };
  }
}

export const ROUTES: Routes = {
  'GET /api/keys': async () => readKeys(),
  'PUT /api/keys': async ({ keys }) => {
    if (!keys || typeof keys !== 'object' || Array.isArray(keys)) throw new HttpError(400, 'keys: an object');
    if ((await readKeys()).broken) throw new HttpError(409, `${keysFile()} doesn't parse: fix it first`);
    await replace(keysFile(), JSON.stringify(keys, null, 2) + '\n');
    return {};
  },

  'GET /api/settings': async () => ({ archive: archiveDir(), default: archiveDefault(), browser: homeRoot().meta.browser || '', worktrees: worktreesDir(), worktreesDefault: WORKTREES, tools: toolsNow(), cli: cliNow }),

  'PUT /api/settings': async (body) => {
    const given = Object.keys(SAVES).filter((k) => body?.[k] != null);
    if (given.length !== 1) throw new HttpError(400, `save one setting at a time: ${Object.keys(SAVES).join(', ')}`);
    return SAVES[given[0]](body[given[0]]);
  },
};
