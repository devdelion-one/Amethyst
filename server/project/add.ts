import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Project } from '../../public/base/types.ts';
import type { Routes } from '../base/http.ts';
import { HttpError, newId } from '../base/http.ts';
import { samePath, within, WIN } from '../base/paths.ts';
import { isDir } from '../base/util.ts';
import { cleanName } from '../base/meta.ts';
import { folderArg, makeFolder, realOf } from '../base/disk.ts';
import { network } from '../base/open.ts';
import { isUser } from '../base/user.ts';
import { resolveWorkspace, wsList } from '../base/workspaces.ts';
import type { Ws } from '../base/workspaces.ts';
import * as agentfiles from '../base/agentfiles.ts';
import * as runs from '../base/runs.ts';

const fsp = fs.promises;
let ownDirs: () => string[] = () => [];
export const init = (o: { ownDirs: () => string[] }) => void (ownDirs = o.ownDirs);

const CRED_DIRS = ['.ssh', '.gnupg', '.aws', '.azure', '.kube', '.config', '.claude', '.codex', '.cursor', '.gemini', '.copilot', '.grok'];
const realOr = (p: string) => realOf(path.resolve(p)).catch(() => path.resolve(p));

export async function checkDir(dir: string, W: Ws | null, { nonUser, again = false }: { nonUser: boolean; again?: boolean }) {
  const raw = typeof dir === 'string' ? dir.trim() : '';
  if (!raw) throw new HttpError(400, 'give a folder path');
  if (network(raw)) throw new HttpError(400, 'network paths cannot be added as a project');
  if (!path.isAbsolute(raw)) throw new HttpError(400, 'give the full folder path, e.g. D:\\Notes\\Work');
  const abs = path.resolve(raw);
  if (path.parse(abs).root === abs) throw new HttpError(400, 'a drive or filesystem root cannot be a project');
  const real = await realOf(abs).catch((e) => {
    if (e instanceof HttpError) throw new HttpError(400, 'broken or unreadable symlink in path');
    throw e;
  });
  if (network(real)) throw new HttpError(400, 'network paths cannot be added as a project');
  if (path.parse(real).root === real) throw new HttpError(400, 'a drive or filesystem root cannot be a project');
  for (const d of await Promise.all(ownDirs().filter(Boolean).map(realOr))) {
    if (within(real, d) || within(d, real)) throw new HttpError(400, "that folder overlaps Amethyst's own data folder");
  }
  if (nonUser) {
    const home = await realOr(os.homedir());
    const tmp = await realOr(os.tmpdir());
    const inTmp = within(real, tmp) && !samePath(real, tmp);
    if (samePath(real, home) || within(home, real)) throw new HttpError(400, 'that system or home folder cannot be added as a project');
    for (const c of CRED_DIRS) {
      const cd = await realOf(path.join(home, c)).catch(() => path.join(home, c));
      if (within(real, cd) || within(cd, real)) throw new HttpError(400, 'that credential or agent config folder cannot be added as a project');
    }
    const sysEnv = WIN
      ? [process.env.WINDIR, process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData, process.env.APPDATA, process.env.LOCALAPPDATA]
      : ['/etc', '/usr', '/bin', '/sbin', '/var', '/sys', '/proc', '/dev', '/boot', '/root', '/System', '/Library'];
    for (const s of sysEnv) {
      if (!s) continue;
      const sd = await realOr(s);
      if (inTmp && within(tmp, sd)) continue;
      if (within(real, sd) || within(sd, real)) throw new HttpError(400, 'that system or application data folder cannot be added as a project');
    }
  }
  if (W) {
    if (W.loose) throw new HttpError(400, 'a project goes in a workspace: open or make one first');
    const wReal = await realOf(W.path).catch(() => path.resolve(W.path));
    const hidden = path.relative(real, wReal).split(path.sep).some((s) => s.startsWith('.') && s !== '..');
    if (within(wReal, real) && !hidden) throw new HttpError(400, 'that folder holds the workspace');
    if (W.home && within(real, W.path)) throw new HttpError(400, 'that folder overlaps the workspace');
    for (const w of wsList()) {
      const wr = await realOf(w.path).catch(() => path.resolve(w.path));
      if (samePath(wr, real)) throw new HttpError(400, `that folder is the workspace “${w.name}”`);
    }
    for (const x of W.root.meta.projects as Project[]) {
      const xr = await realOf(x.path).catch(() => path.resolve(x.path));
      const one = samePath(xr, real) || samePath(x.path, abs);
      if (one && again) continue;
      if (one) throw new HttpError(409, `that folder is already registered as the project “${x.name}”`);
      if (within(real, xr) || within(xr, real)) throw new HttpError(409, `that folder overlaps the project “${x.name}”`);
    }
  }
  return real;
}

export async function register(dir: string, opts: { W: Ws; name?: unknown; create?: boolean }) {
  const p = path.resolve(dir);
  if (opts.create) await makeFolder(p);
  const proj = { id: newId(), name: cleanName(opts.name) || path.basename(p), path: p, desc: '', color: null };
  opts.W.root.meta.projects.push(proj);
  await opts.W.root.saveMeta();
  return proj;
}

export async function addTo(W: Ws, { path: dir, name }: { path: unknown; name?: unknown }, again = false) {
  if (W.loose) throw new HttpError(400, 'a project goes in a workspace: open or make one first');
  const p = folderArg(dir);
  await checkDir(p, W, { nonUser: !isUser(), again });
  return register(p, { W, name, create: true });
}

export const ROUTES: Routes = {
  'POST /api/project/add': async (body, _, wid, pid) => {
    const b = body || {};
    const rawPath = b.path ? String(b.path).trim() : String(b.cwd || '').trim();
    if (!rawPath) throw new HttpError(400, 'give a folder path');
    if (network(rawPath)) throw new HttpError(400, 'network paths cannot be added as a project');
    const abs = path.isAbsolute(rawPath) ? path.resolve(rawPath) : b.cwd ? path.resolve(String(b.cwd), rawPath) : '';
    if (!abs || !path.isAbsolute(abs)) throw new HttpError(400, 'give the full folder path, e.g. D:\\Notes\\Work');
    const W = resolveWorkspace({ workspace: b.workspace, by: b.by, key: b.key, pid: pid || '', wid: String(wid || ''), cwd: b.cwd, targetDir: abs });
    const real = await checkDir(abs, W, { nonUser: !isUser() });
    const st = await fsp.stat(abs).catch(() => null);
    if (st && !st.isDirectory()) throw new HttpError(400, 'that is a file, not a folder');
    if (!st && !b.create) throw new HttpError(404, `folder not found: ${abs} (pass --create to make it)`);
    if (st) await agentfiles.keepOutDir(b, real);
    const secs = b.timeout == null ? 300 : Number(b.timeout) || 0;
    const projName = cleanName(b.name) || path.basename(abs);
    await runs.mayRun(
      b,
      (who) => ({
        title: `Allow adding project ${projName}?`,
        text: `${who} asks to add ${abs} as a project in workspace ${W.name}${!st ? ' (creating the folder)' : ''}.`,
      }),
      secs,
    );
    const realAfter = await checkDir(abs, W, { nonUser: !isUser() });
    if (await isDir(abs)) await agentfiles.keepOutDir(b, realAfter);
    const proj = await register(abs, { W, name: b.name, create: !!b.create });
    return { ...proj, workspace: W.name, workspaceId: W.id, text: `added project ${proj.name} (${proj.path}) to workspace ${W.name}` };
  },
};

export const WS_ROUTES: Routes = {
  'POST /api/project': async (body, _, W: Ws) => addTo(W, body || {}, true),
};
