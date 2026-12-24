import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { HttpError } from './http.ts';
import { samePath, WIN } from './paths.ts';
import { exists } from './util.ts';
import { fakeExdev, fakeLeft } from './host.ts';
import { makeFolder, nodeDisk, touch } from './disk.ts';
import type { ArchiveStore } from './disk.ts';
import type { RootMeta } from './meta.ts';

const fsp = fs.promises;
interface Home {
  meta: RootMeta;
  saveMeta: () => Promise<unknown>;
}
let fallback = '';
let home: () => Home = () => {
  throw new Error('the archive is not set up');
};
export function initArchive(dir: string, at: () => Home) {
  fallback = dir;
  home = at;
}
export const archiveDefault = () => fallback;

const held = (e: any, a: string) => (['EBUSY', 'EPERM', 'EACCES'].includes(e.code) ? new HttpError(409, `“${path.basename(a)}” can not be moved: another program has it open (or a terminal stands in it), or it is read-only`) : e);
export async function moveAcross(a: string, b: string): Promise<{ left?: string }> {
  touch(a), touch(b);
  if (await exists(b)) throw new HttpError(409, `there is a “${path.basename(b)}” in ${path.dirname(b)} already`);
  await fsp.mkdir(path.dirname(b), { recursive: true });
  try {
    if (fakeExdev()) throw Object.assign(new Error('another drive (a test)'), { code: 'EXDEV' });
    await fsp.rename(a, b);
    return {};
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw held(e, a);
  }
  let spare = a + '.moving';
  for (let i = 2; await exists(spare); i++) spare = `${a}.moving${i}`;
  await fsp.rename(a, touch(spare)).catch((e) => Promise.reject(held(e, a)));
  try {
    await fsp.cp(spare, b, { recursive: true, errorOnExist: true, force: false });
  } catch (e) {
    await fsp.rm(touch(b), { recursive: true, force: true }).catch(() => {});
    await fsp.rename(spare, touch(a)).catch(() => Promise.reject(new HttpError(500, `${(e as Error).message}; the original is at ${spare}`)));
    throw e;
  }
  try {
    if (fakeLeft()) throw new Error('held (a test)');
    await fsp.rm(touch(spare), { recursive: true, force: true });
    return {};
  } catch {
    return { left: spare };
  }
}

export const archiveDir = () => {
  const { archive, archiveFolder: a = archive } = home().meta;
  return typeof a === 'string' && path.isAbsolute(a) ? path.resolve(a) : fallback;
};
export const archiveTo = () => {
  const t = home().meta.archiveTo;
  return typeof t === 'string' && path.isAbsolute(t) ? path.resolve(t) : null;
};
let busy = false;
export const ARCHIVE_BUSY = 'the archive folder is being moved: try again when it is done';
export const archiveBusy = () => busy;
export function archiveAt(sub: string) {
  if (busy) throw new HttpError(409, ARCHIVE_BUSY);
  const to = archiveTo();
  return to && fs.existsSync(path.join(to, sub)) ? path.join(to, sub) : path.join(archiveDir(), sub);
}
const ARCHIVE_SUB = /(^agent setup| [0-9a-f]{8})(\.moving\d*)?$/;
export function archiveStore(dir: string, own: { real: (rel: string, own?: boolean) => Promise<string> } = nodeDisk(dir)): ArchiveStore {
  const sub = `${path.basename(dir) || 'root'} ${crypto.createHash('sha1').update(WIN ? dir.toLowerCase() : dir).digest('hex').slice(0, 8)}`;
  const at = () => nodeDisk(archiveAt(sub));
  return {
    abs: (r: string) => at().abs(r),
    read: (r: string) => at().read(r),
    stat: (r: string) => at().stat(r),
    list: (r: string) => at().list(r),
    mkdir: (r: string) => at().mkdir(r),
    remove: (r: string) => at().remove(r),
    take: async (r: string, dest: string) => moveAcross(await own.real(r, true), at().abs(dest)),
    give: async (r: string, dest: string) => moveAcross(at().abs(r), await own.real(dest, true)),
  };
}

export async function moveArchive(from: string, to: string) {
  const names = await fsp.readdir(from).catch(() => []), there = await fsp.readdir(to).catch(() => []);
  const both = there.find((n) => names.some((m) => samePath(m, n)));
  if (both) throw new HttpError(409, `“${both}” is in both ${from} and ${to}: keep one of them, then try again`);
  if (!there.every((n) => ARCHIVE_SUB.test(n))) throw new HttpError(409, 'pick an empty folder, or a new one');
  await makeFolder(to);
  try {
    await fsp.access(to, fs.constants.W_OK);
  } catch {
    throw new HttpError(403, `no permission to write in ${to}, pick another place`);
  }
  if (busy) throw new HttpError(409, ARCHIVE_BUSY);
  busy = true;
  const left: string[] = [];
  const H = home();
  try {
    H.meta.archiveTo = to;
    await H.saveMeta();
    for (const name of names) {
      const base = /^(.*)\.moving\d*$/.exec(name)?.[1];
      if (base && there.some((n) => samePath(n, base))) left.push(path.join(from, name));
      else {
        const r = await moveAcross(path.join(from, name), path.join(to, name));
        if (r.left) left.push(r.left);
      }
    }
    if (typeof H.meta.archive === 'string') delete H.meta.archive;
    if (samePath(to, fallback)) delete H.meta.archiveFolder;
    else H.meta.archiveFolder = to;
    delete H.meta.archiveTo;
    await H.saveMeta();
  } finally {
    busy = false;
  }
  return { archive: to, left: left.join(', ') || undefined };
}
