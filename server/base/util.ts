import fs from 'fs';
import path from 'path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathKey, WIN } from './paths.ts';

const fsp = fs.promises;
export const CALM = 300;
export const TAIL = 4000;

export const exists = (p: string): Promise<boolean> => fsp.access(p).then(() => true, () => false);
export const isDir = (p: string): Promise<boolean> => fsp.stat(p).then((s) => s.isDirectory(), () => false);

export const isEnoent = (err: unknown): boolean => (err as NodeJS.ErrnoException)?.code === 'ENOENT';
export const logErr = (where: string, err: unknown): void => {
  console.error(`[${where}]`, err instanceof Error ? err.message : String(err));
};

export const unBom = (s: string): string => s.replace(/^\uFEFF/, '');

export function readJson<T = any>(file: string, fallback: NoInfer<T>): T {
  try {
    return JSON.parse(unBom(fs.readFileSync(file, 'utf8'))) ?? fallback;
  } catch {
    return fallback;
  }
}

let cachedVersion: string | null = null;
export function appVersion(): string {
  if (cachedVersion === null) {
    const pkg = readJson<{ version?: string }>(path.join(import.meta.dirname, '..', '..', 'desktop', 'package.json'), {});
    cachedVersion = String(pkg.version || process.env.AMETHYST_VERSION || '0.0.0');
  }
  return cachedVersion;
}

export function readOwn<T>(file: string): { got: T | null; bad: string } {
  try {
    return { got: JSON.parse(unBom(fs.readFileSync(file, 'utf8'))), bad: '' };
  } catch (e) {
    return { got: null, bad: isEnoent(e) ? '' : `${file} can't be read (${(e as Error).message}), so nothing was saved over it: fix that file or delete it, then try again` };
  }
}

export async function readJsonAsync<T = any>(file: string, fallback: NoInfer<T>): Promise<T> {
  try {
    return JSON.parse(unBom(await fsp.readFile(file, 'utf8'))) ?? fallback;
  } catch {
    return fallback;
  }
}

export async function readSpan(file: string, from: number, max: number) {
  let fh: fs.promises.FileHandle;
  try {
    fh = await fsp.open(file, 'r');
  } catch {
    return null;
  }
  try {
    const st = await fh.stat();
    const at = from < 0 ? Math.max(0, st.size + from) : from;
    const buf = Buffer.alloc(Math.max(0, Math.min(st.size - at, max)));
    if (buf.length) await fh.read(buf, 0, buf.length, at);
    return { buf, at, size: st.size, ino: st.ino, mtimeMs: st.mtimeMs };
  } finally {
    await fh.close();
  }
}

const two =(n: number) => String(n).padStart(2, '0');
export const stamp = (d = new Date()): string => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}`;

export const firstLine = (s: unknown, n = 140): string => String(s || '').split('\n').map((l) => l.trim()).find(Boolean)?.slice(0, n) || '';

const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);
const TRIES = 6;
const busy = (e: unknown, i: number) => WIN && i < TRIES - 1 && BUSY.has((e as NodeJS.ErrnoException).code || '');
const pause = new Int32Array(new SharedArrayBuffer(4));
type Opts = { mode?: number; tmp?: string };

export function replaceSync(file: string, text: string | Uint8Array, opts: Opts = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = opts.tmp || file + '.tmp';
  try {
    fs.writeFileSync(tmp, text, { mode: opts.mode });
    for (let i = 0; ; i++) {
      try {
        return fs.renameSync(tmp, file);
      } catch (e) {
        if (!busy(e, i)) throw e;
        Atomics.wait(pause, 0, 0, 20 * (i + 1));
      }
    }
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

const queue = new Map<string, Promise<unknown>>();
async function put(file: string, text: string | Uint8Array, opts: Opts) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = opts.tmp || file + '.tmp';
  try {
    await fsp.writeFile(tmp, text, { mode: opts.mode });
    for (let i = 0; ; i++) {
      try {
        return await fsp.rename(tmp, file);
      } catch (e) {
        if (!busy(e, i)) throw e;
        await sleep(20 * (i + 1));
      }
    }
  } catch (e) {
    await fsp.rm(tmp, { force: true });
    throw e;
  }
}
export function replace(file: string, text: string | Uint8Array, opts: Opts = {}): Promise<void> {
  const key = pathKey(file);
  const run = (queue.get(key) || Promise.resolve()).catch(() => {}).then(() => put(file, text, opts));
  queue.set(key, run);
  run.finally(() => queue.get(key) === run && queue.delete(key)).catch(() => {});
  return run;
}
