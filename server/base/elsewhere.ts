import fs from 'fs';
import path from 'path';
import { AWAY, inAway } from '../../public/base/files.ts';
import type { Place } from '../../public/base/types.ts';
import { moveAcross } from './archive.ts';
import { folderArg, nodeDisk, realOf } from './disk.ts';
import type { Disk } from './disk.ts';
import { HttpError } from './http.ts';
import { network } from './open.ts';
import { overlaps, pathKey, samePath, within } from './paths.ts';
import { isDir } from './util.ts';

interface Kept {
  [key: string]: unknown;
  elsewhere?: unknown;
  ue?: { uproject?: string };
}
const kept = new Map<string, () => Kept>();
export const keepFor = (root: string, meta: () => Kept) => void kept.set(pathKey(root), meta);
const MAX_PLACES = 50;

export function cleanPlaces(list: unknown): Place[] {
  const out: Place[] = [];
  for (const p of Array.isArray(list) ? list : []) {
    const loc = String(p?.loc || '');
    if (!inAway(loc) || loc.length < 2 || /[\\/]/.test(loc) || typeof p.path !== 'string' || !path.isAbsolute(p.path) || network(p.path)) continue;
    if (!out.some((o) => o.loc.toLowerCase() === loc.toLowerCase())) out.push({ loc, path: path.resolve(p.path) });
  }
  return out.slice(0, MAX_PLACES);
}
const cleaned = new WeakMap<object, Place[]>();
export function placesOf(root: string): Place[] {
  const list = kept.get(pathKey(root))?.().elsewhere;
  if (!Array.isArray(list) || !list.length) return [];
  const was = cleaned.get(list);
  if (was) return was;
  const now = cleanPlaces(list);
  cleaned.set(list, now);
  return now;
}
export const chosenUproject = (root: string): string => String(kept.get(pathKey(root))?.().ue?.uproject || '');

function split(root: string, rel: string) {
  if (!inAway(rel)) return { base: root, rest: rel };
  const i = rel.indexOf('/'), loc = i < 0 ? rel : rel.slice(0, i);
  const at = placesOf(root).find((p) => p.loc.toLowerCase() === loc.toLowerCase());
  if (!at) throw new HttpError(404, `${loc.slice(1)} is not in this explorer any more`);
  return { base: at.path, rest: i < 0 ? '' : rel.slice(i + 1) };
}
export function absIn(root: string, rel: string) {
  const { base, rest } = split(root, rel);
  return path.join(base, rest);
}
export const baseIn = (root: string, rel: string) => split(root, rel).base;
export function relIn(root: string, abs: string): string | null {
  const from = (base: string) => path.relative(base, abs).split(path.sep).join('/');
  if (within(abs, root)) return from(root);
  const p = placesOf(root).find((x) => within(abs, x.path));
  if (!p) return null;
  const rest = from(p.path);
  return rest ? `${p.loc}/${rest}` : p.loc;
}

export async function newPlace(root: string, dir: unknown, but = ''): Promise<string> {
  if (network(dir)) throw new HttpError(400, 'network folders cannot be added');
  const abs = folderArg(dir);
  if (!(await isDir(abs))) throw new HttpError(404, `folder not found: ${abs}`);
  if (samePath(abs, path.parse(abs).root)) throw new HttpError(400, 'pick a folder, not a whole drive');
  const real = await realOf(abs);
  if (overlaps(real, await realOf(root))) throw new HttpError(409, within(real, await realOf(root)) ? 'that folder is in this project already' : 'that folder holds this project');
  for (const p of placesOf(root)) {
    if (p.loc !== but && overlaps(real, await realOf(p.path).catch(() => p.path))) throw new HttpError(409, `that folder overlaps ${p.loc.slice(1)}, which is in the explorer already`);
  }
  if (!but && placesOf(root).length >= MAX_PLACES) throw new HttpError(400, `a project takes up to ${MAX_PLACES} folders from elsewhere`);
  return abs;
}
export function locFor(root: string, abs: string) {
  const name = path.basename(abs), used = new Set(placesOf(root).map((p) => p.loc.toLowerCase()));
  for (let i = 1; ; i++) {
    const loc = AWAY + (i === 1 ? name : `${name} (${i})`);
    if (!used.has(loc.toLowerCase())) return loc;
  }
}

export function projectDisk(root: string): Disk & { real: (rel: string, own?: boolean) => Promise<string> } {
  const own = nodeDisk(root);
  const at = (rel: string) => {
    if (!inAway(rel)) return { disk: own, rest: rel, base: root };
    const { base, rest } = split(root, rel);
    return { disk: nodeDisk(base), rest, base };
  };
  const there = async (rel: string) => {
    const x = at(rel);
    if (x.disk !== own && !(await isDir(x.base))) throw new HttpError(404, `folder not found: ${x.base}`);
    return x;
  };
  const inside = async (rel: string) => {
    const x = await there(rel);
    if (x.disk !== own && !x.rest) throw new HttpError(400, 'a folder from elsewhere stays where it is: remove it from the explorer instead');
    return x;
  };
  return {
    caseless: own.caseless,
    async real(rel, mine = false) {
      const x = mine ? await inside(rel) : at(rel);
      return x.disk.real(x.rest, mine);
    },
    async read(rel) {
      const x = at(rel);
      return x.disk.read(x.rest);
    },
    async bytes(rel, n) {
      const x = at(rel);
      return x.disk.bytes(x.rest, n);
    },
    async write(rel, text, opts) {
      const x = await inside(rel);
      return x.disk.write(x.rest, text, opts);
    },
    async stat(rel) {
      try {
        const x = at(rel);
        return await x.disk.stat(x.rest);
      } catch {
        return null;
      }
    },
    async statListed(rel) {
      try {
        const x = at(rel);
        return await x.disk.statListed(x.rest);
      } catch {
        return null;
      }
    },
    async list(rel) {
      if (rel) {
        const x = at(rel);
        return x.disk === own ? own.list(rel) : x.disk.list(x.rest).catch((e) => (x.rest ? Promise.reject(e) : []));
      }
      return [...(await own.list('')).filter((e) => !inAway(e.name)), ...placesOf(root).map((p) => ({ name: p.loc, dir: true, file: false }))];
    },
    async mkdir(rel) {
      const x = await there(rel);
      return x.disk.mkdir(x.rest);
    },
    async move(rel, dest) {
      const a = await inside(rel), b = await inside(dest);
      if (a.base === b.base) return a.disk.move(a.rest, b.rest);
      return moveAcross(await a.disk.real(a.rest, true), await b.disk.real(b.rest, true));
    },
    async remove(rel) {
      const x = await inside(rel);
      return x.disk.remove(x.rest);
    },
  };
}

const UNREAL_MADE = ['Binaries/', 'Intermediate/', '/Saved/', '/DerivedDataCache/'];
export async function hiddenAway(root: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const p of placesOf(root)) {
    const names = await fs.promises.readdir(p.path).catch(() => [] as string[]);
    out.set(p.loc, ['/.git', ...(names.some((n) => /\.uproject$/i.test(n)) ? UNREAL_MADE : [])].join('\n'));
  }
  return out;
}
