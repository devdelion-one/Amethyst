import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathKey as key } from './paths.ts';
import { DOT } from './routes.ts';

const roam = () => process.env.APPDATA || os.homedir();
const named = (now: boolean) => (process.env.APPDATA ? (now ? 'Amethyst' : 'ProjectMind') : now ? '.amethyst' : '.projectmind');
export const roamDir = () => path.join(roam(), named(true));
export function appDir() {
  const now = roamDir(), old = path.join(roam(), named(false));
  return fs.existsSync(path.join(now, 'workspace')) || !fs.existsSync(path.join(old, 'workspace')) ? now : old;
}
export const localDir = () => (process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Amethyst') : path.join(os.homedir(), '.amethyst'));
export const serverFile = () => path.join(roamDir(), DOT, 'server.json');
let base = '', home = '';

export function initDataDir(o: { base: string; home: string }) {
  base = path.resolve(o.base);
  home = path.resolve(o.home);
}

export function dirFor(base: string, home: string, folder: string) {
  if (key(folder) === key(home)) return path.join(home, DOT);
  const full = path.resolve(folder);
  const name = (path.basename(full) || 'drive').replace(/[^\w.-]+/g, '-').slice(0, 40) || 'folder';
  return path.join(base, `${name}-${crypto.createHash('sha1').update(key(full)).digest('hex').slice(0, 8)}`);
}

export const dataDir = (folder: string) => dirFor(base, home, folder);

export const dataBase = () => base;

const MONTH = 30 * 24 * 3600e3;
export async function sweepUnused(now = Date.now()) {
  const dirs = [path.join(home, DOT), ...(await fs.promises.readdir(base).catch(() => [])).map((d) => path.join(base, d))];
  for (const d of dirs) {
    const un = path.join(d, 'images', 'unused');
    for (const f of await fs.promises.readdir(un).catch(() => [] as string[])) {
      const p = path.join(un, f), st = await fs.promises.stat(p).catch(() => null);
      if (st?.isFile() && now - st.mtimeMs > MONTH) await fs.promises.rm(p, { force: true }).catch(() => {});
    }
  }
}
