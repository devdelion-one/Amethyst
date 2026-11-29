import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { HttpError } from './http.ts';
import { WIN } from './paths.ts';
import { readJson } from './util.ts';

export type Source = { url: string; sha256: string; bytes?: number };
export type FetchSay = {
  failed?: (host: string, why: string) => string;
  answered: (host: string, status: number, url: string) => string;
  broke?: (host: string, why: string) => string;
  wrong: (host: string, got: string) => string;
};
type FetchOpts = { say: FetchSay; timeout?: number; onSize?: (told: number) => void; onBytes?: (n: number) => void };

export const MARK = 'installed.json';
const TAR = () => (WIN ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar');

export const toolBase = (env: string, fallback: () => string) => () => process.env[env] || fallback();

export function sizeOf(dir: string): number {
  let n = 0;
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) n += e.isDirectory() ? sizeOf(path.join(dir, e.name)) : fs.lstatSync(path.join(dir, e.name)).size;
  } catch {}
  return n;
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

export async function fetchVerified(src: Source, file: string, { say, timeout, onSize, onBytes }: FetchOpts) {
  const host = hostOf(src.url);
  let r: Response;
  try {
    r = await fetch(src.url, { redirect: 'follow', headers: { 'user-agent': 'Amethyst' }, ...(timeout && { signal: AbortSignal.timeout(timeout) }) });
  } catch (e) {
    if (!say.failed) throw e;
    throw new HttpError(502, say.failed(host, (e as Error).message));
  }
  if (!r.ok || !r.body) throw new HttpError(502, say.answered(host, r.status, src.url));
  onSize?.(Number(r.headers.get('content-length')) || 0);
  const hash = crypto.createHash('sha256'), fh = await fs.promises.open(file, 'w');
  try {
    for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
      hash.update(c);
      await fh.write(c);
      onBytes?.(c.length);
    }
  } catch (e) {
    if (!say.broke) throw e;
    throw new HttpError(502, say.broke(host, (e as Error).message));
  } finally {
    await fh.close();
  }
  const got = hash.digest('hex');
  if (got !== src.sha256) throw new HttpError(502, say.wrong(host, got.slice(0, 12)));
}

export const unpack = (file: string, to: string) =>
  new Promise<void>((resolve, reject) =>
    execFile(TAR(), ['-xf', file, '-C', to], { windowsHide: true, timeout: 120e3, maxBuffer: 64e6 }, (err, _o, e) => (err ? reject(new Error(String(e || err.message).trim())) : resolve())),
  );

export async function inTemp(base: string, f: (tmp: string) => Promise<void>) {
  await fs.promises.mkdir(base, { recursive: true });
  const tmp = await fs.promises.mkdtemp(path.join(base, 'download-'));
  try {
    await f(tmp);
  } finally {
    await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

export async function swapIn(stage: string, dir: string) {
  await fs.promises.mkdir(path.dirname(dir), { recursive: true });
  await fs.promises.rm(dir, { recursive: true, force: true });
  await fs.promises.rename(stage, dir);
}

const markOf = (dir: string) => path.join(dir, MARK);
export const writeMark = (dir: string, mark: Record<string, unknown>) => fs.promises.writeFile(markOf(dir), JSON.stringify({ ...mark, at: Date.now() }, null, 1));
export const readMark = (dir: string) => readJson(markOf(dir), null);

export async function removeTool(env: string, dir: string, name: string, refuse: string) {
  if (!process.env[env] && path.basename(dir) !== name) throw new HttpError(500, refuse);
  await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
