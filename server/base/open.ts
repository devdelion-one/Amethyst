import fs from 'fs';
import os from 'os';
import path from 'path';
import url from 'url';
import { execFile } from 'child_process';
import { sortOf, SAFE_OPEN } from '../../public/base/files.ts';
import type { Routes } from '../../public/base/types.ts';
import { HttpError } from './http.ts';
import { within } from './paths.ts';

let browserCmd = () => 'msedge';
const exes = new Map<string, string>();

const onDisk = (full: string) => fs.promises.stat(full).catch((e) => Promise.reject(e.code === 'ENOENT' ? new HttpError(404, `not on the disk: ${full}`) : e));

async function show(full: string) {
  const st = await onDisk(full);
  if (process.env.MIND_FAKE_EXPLORER) return fs.promises.appendFile(process.env.MIND_FAKE_EXPLORER, full + '\n').then(() => ({ ok: true }));
  const [cmd, args]: [string, string[]] = process.platform === 'win32' ? ['explorer.exe', st.isDirectory() ? [full] : ['/select,', full]]
    : process.platform === 'darwin' ? ['open', st.isDirectory() ? [full] : ['-R', full]] : ['xdg-open', [st.isDirectory() ? full : path.dirname(full)]];
  execFile(cmd, args, { windowsHide: false }, () => {});
  return { ok: true };
}

function launch(exe: string, args: string[], what: string) {
  if (process.env.MIND_FAKE_EXPLORER) return fs.promises.appendFile(process.env.MIND_FAKE_EXPLORER, `${what}\n${JSON.stringify({ exe, args })}\n`).then(() => ({ ok: true }));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve({ ok: true }), 3000);
    execFile(exe, args, { windowsHide: false }, (err, _, stderr) => {
      clearTimeout(timer);
      if (!err) return resolve({ ok: true });
      reject(new HttpError(500, `could not open ${args.at(-1)} with ${exe}: ${String(stderr || err.message).trim()}`));
    });
  });
}

const regValue = (key: string) =>
  new Promise<string | null>((resolve) =>
    execFile('reg', ['query', key, '/ve'], { windowsHide: true }, (err, out) => {
      const v = !err && /REG_(?:EXPAND_)?SZ\s+(.+)/.exec(out)?.[1].trim().replace(/^"(.*)"$/, '$1');
      resolve(v ? v.replace(/%(\w+)%/g, (m, k) => process.env[k] ?? m) : null);
    }),
  );

async function exeOf(b: string) {
  if (path.isAbsolute(b)) return b;
  const name = b.replace(/\.exe$/i, '');
  if (!exes.has(name)) {
    const key = `SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${name}.exe`;
    const exe = /^[\w.-]+$/.test(name) && ((await regValue('HKLM\\' + key)) || (await regValue('HKCU\\' + key)));
    if (!exe) return null;
    exes.set(name, exe);
  }
  return exes.get(name)!;
}
async function browserExe() {
  const b = browserCmd(), exe = await exeOf(b);
  if (!exe) throw new HttpError(400, `no browser named ${b} on this PC: give its full path in settings`);
  return exe;
}
const browserFound = async (b: string) => process.platform !== 'win32' || (path.isAbsolute(b) ? fs.existsSync(b) : !!(await exeOf(b)));

async function openDefault(full: string) {
  const st = await onDisk(full);
  if (st.isDirectory() || !SAFE_OPEN.test(full)) throw new HttpError(400, 'this file is not opened from Amethyst: it would run. Show it in the file manager instead');
  if (process.env.MIND_FAKE_EXPLORER) return fs.promises.appendFile(process.env.MIND_FAKE_EXPLORER, `default:${full}\n`).then(() => ({ ok: true }));
  execFile(process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open', [full], { windowsHide: false }, () => {});
  return { ok: true };
}

async function openInBrowser(t: string) {
  const b = browserCmd();
  const [exe, args]: [string, string[]] = process.platform === 'win32' ? [await browserExe(), [t]] : process.platform === 'darwin' ? ['open', b ? ['-a', b, t] : [t]] : [b || 'xdg-open', [t]];
  return launch(exe, args, 'open:' + t);
}

function openMail(t: string) {
  t = t.replace(/[\s"]/g, encodeURIComponent);
  const [exe, args]: [string, string[]] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', t]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [t]];
  return launch(exe, args, 'mail:' + t);
}

async function outside(t: string | null | undefined, root: string | null) {
  t = String(t || '').trim();
  if (/^https?:\/\//i.test(t)) return openInBrowser(t);
  if (/^mailto:/i.test(t)) return openMail(t);
  if (/^[a-z][a-z\d+.-]+:/i.test(t) && !/^file:/i.test(t)) throw new HttpError(400, `not opened outside Amethyst: ${t.split(':')[0]}: links`);
  const full = cleanPath(t, root);
  const st = await onDisk(full);
  return st.isDirectory() || sortOf(full) === 'other' ? show(full) : openInBrowser(full);
}

const network = (p: unknown) => /^[\\/]{2}/.test(String(p || ''));

function cleanPath(p: string | null | undefined, root: string | null) {
  p = String(p || '').replace(/(#L\d+(-L?\d+)?|:\d+(-\d+|:\d+)?)$/, '');
  if (/^file:\/\//i.test(p)) p = url.fileURLToPath(p);
  p = p.replace(/^~(?=[\\/]|$)/, () => os.homedir());
  if (network(p) && !(root && within(path.normalize(p), root))) throw new HttpError(400, 'network paths are not opened');
  if (!path.isAbsolute(p)) throw new HttpError(400, 'not a full path');
  return path.normalize(p);
}

const realPath = async (p: string | null | undefined, root: string | null) => {
  try {
    const full = cleanPath(p, root);
    const st = await fs.promises.stat(full);
    return { full, dir: st.isDirectory(), mtime: st.mtimeMs };
  } catch {
    return null;
  }
};

const ROUTES: Routes = {
  'POST /api/show-path': async ({ path: p }, _, root: string | null) => show(cleanPath(p, root)),
  'POST /api/open-default': async ({ path: p }, _, root: string | null) => openDefault(cleanPath(p, root)),
  'POST /api/paths': async ({ paths }, _, root: string | null) => {
    const real = await Promise.all((paths || []).map((p: string | null) => realPath(p, root)));
    return { paths: real.map((r: { full: string; dir: boolean } | null) => r?.full ?? null), dirs: real.map((r: { full: string; dir: boolean } | null) => r?.dir ?? null), times: real.map((r: { mtime: number } | null) => r?.mtime ?? null) };
  },
  'POST /api/open-outside': async ({ target }, _, root: string | null) => outside(target, root),
};

const setBrowser = (fn: () => string) => {
  browserCmd = fn;
};
export { ROUTES, show, network, browserFound, setBrowser };
