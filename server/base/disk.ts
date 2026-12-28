import fs from 'fs';
import path from 'path';
import { HttpError } from './http.ts';
import { caseKey, DOT, pathKey, samePath, within, WIN } from './paths.ts';
import { exists, isDir, replace } from './util.ts';

export interface DiskEntry {
  name: string;
  dir: boolean;
  file: boolean;
}
export interface DiskStat {
  dir: boolean;
  size: number;
  mtime: number;
}
export interface Disk {
  caseless: boolean;
  read(rel: string): Promise<string | null>;
  bytes(rel: string, n: number): Promise<Uint8Array>;
  write(rel: string, text: string, opts?: { fresh?: boolean; atomic?: boolean }): Promise<unknown>;
  stat(rel: string): Promise<DiskStat | null>;
  statListed(rel: string): Promise<DiskStat | null>;
  list(rel: string): Promise<DiskEntry[]>;
  mkdir(rel: string): Promise<unknown>;
  move(rel: string, dest: string): Promise<unknown>;
  remove(rel: string): Promise<unknown>;
  real?(rel: string, own?: boolean): Promise<string>;
}
export interface ArchiveStore {
  abs(rel: string): string;
  read(rel: string): Promise<string | null>;
  stat(rel: string): Promise<DiskStat | null>;
  list(rel: string): Promise<DiskEntry[]>;
  mkdir(rel: string): Promise<unknown>;
  remove(rel: string): Promise<unknown>;
  take(rel: string, dest: string): Promise<{ left?: string }>;
  give(rel: string, dest: string): Promise<{ left?: string }>;
}

const fsp = fs.promises;
const touched = new Map<string, number>();
let changed: (p: string) => void = () => {};
export const onTouch = (fn: (p: string) => void) => void (changed = fn);
export const touch = (p: string) => (touched.set(pathKey(p), Date.now()), changed(p), p);
export function ownChange(p: string) {
  const now = Date.now(), k = pathKey(p);
  let own = false;
  for (const [q, when] of touched) {
    if (now - when > 2000) touched.delete(q);
    else if (k === q || k === q + '.tmp' || k.startsWith(q + path.sep)) own = true;
  }
  return own;
}

const plainPath = (p: string) => {
  const s = p.replace(/[. ]+(?=[\\/]|$)/g, '');
  return caseKey(s);
};
export async function realOf(p: string): Promise<string> {
  let rest = '';
  for (let q = p; ; ) {
    try {
      return path.join(await fsp.realpath(q), rest);
    } catch (e) {
      if (!['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code!)) throw e;
      if (await fsp.lstat(q).catch(() => null)) throw new HttpError(400, 'path outside root');
      const up = path.dirname(q);
      if (up === q) return p;
      rest = path.join(path.basename(q), rest);
      q = up;
    }
  }
}
export async function realInside(root: string, p: string, own = false) {
  const base = await realOf(root);
  const real = own && !samePath(p, root) ? path.join(await realOf(path.dirname(p)), path.basename(p)) : await realOf(p);
  if (!within(real, base)) throw new HttpError(400, 'path outside root');
  return { real, base };
}
export function nodeDisk(ROOT: string): Disk & { abs: (rel: string) => string; real: (rel: string, own?: boolean) => Promise<string> } {
  const hidden = (root: string, p: string) => [path.join(root, DOT, 'agents.json'), path.join(root, DOT, 'agents.json.tmp')].map(plainPath).includes(plainPath(p));
  const at = (rel: string) => {
    const p = path.resolve(ROOT, rel);
    const r = path.relative(ROOT, p);
    if (r.startsWith('..') || path.isAbsolute(r)) throw new HttpError(400, 'path outside root');
    if (hidden(ROOT, p)) throw new HttpError(400, 'hidden path');
    return p;
  };
  const real = async (rel: string, own = false) => {
    const p = at(rel);
    const { real, base } = await realInside(ROOT, p, own);
    if (hidden(base, real)) throw new HttpError(400, 'hidden path');
    return p;
  };
  return {
    caseless: WIN,
    abs: at,
    real,
    read: async (rel: string) => fsp.readFile(await real(rel), 'utf8').catch((e) => (e.code === 'ENOENT' ? null : Promise.reject(e))),
    async bytes(rel: string, n: number) {
      const fh = await fsp.open(await real(rel), 'r');
      try {
        const buf = Buffer.alloc(n);
        return buf.subarray(0, (await fh.read(buf, 0, n, 0)).bytesRead);
      } finally {
        await fh.close();
      }
    },
    async write(rel: string, text: string, { fresh = false, atomic = false } = {}) {
      const p = touch(await real(rel));
      await fsp.mkdir(path.dirname(p), { recursive: true });
      if (!atomic) return fsp.writeFile(p, text, fresh ? { flag: 'wx' } : undefined);
      await replace(p, text);
    },
    stat: (rel: string) => real(rel).then((p) => fsp.stat(p)).then((s) => ({ dir: s.isDirectory(), size: s.size, mtime: s.mtimeMs }), () => null),
    async statListed(rel: string) {
      const s = await fsp.lstat(at(rel)).catch(() => null);
      return s?.isFile() ? { dir: false, size: s.size, mtime: s.mtimeMs } : null;
    },
    async list(rel: string) {
      const p = await real(rel);
      return (await fsp.readdir(p, { withFileTypes: true })).filter((e) => !hidden(ROOT, path.join(p, e.name))).map((e) => ({ name: e.name, dir: e.isDirectory(), file: e.isFile() }));
    },
    async mkdir(rel: string) {
      const p = await real(rel);
      if (!(await fsp.stat(p).catch(() => null))) touch(p);
      const made = await fsp.mkdir(p, { recursive: true });
      if (made) touch(made);
    },
    move: async (rel: string, dest: string) => fsp.rename(touch(await real(rel, true)), touch(await real(dest, true))),
    remove: async (rel: string) => fsp.rm(touch(await real(rel, true)), { recursive: true, force: true }),
  };
}

export async function makeFolder(p: string) {
  if ((await exists(p)) && !(await isDir(p))) throw new HttpError(400, 'that is a file, not a folder');
  try {
    await fsp.mkdir(p, { recursive: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EPERM' || (e as NodeJS.ErrnoException).code === 'EACCES') throw new HttpError(403, `no permission to make a folder at ${p}, pick another place`);
    throw e;
  }
}
export const folderArg = (dir: unknown) => {
  if (typeof dir !== 'string' || !path.isAbsolute(dir.trim())) throw new HttpError(400, 'give the full folder path, e.g. D:\\Notes\\Work');
  return path.resolve(dir.trim());
};
