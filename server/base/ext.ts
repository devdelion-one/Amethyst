import fs from 'fs';
import path from 'path';
import type { Routes } from './http.ts';
import { HttpError, raw } from './http.ts';
import { DOT, samePath, within } from './paths.ts';
import { exists } from './util.ts';
import { isImage, PICTURES } from './mime.ts';
import { MAX_TEXT, knownBinary } from './tree.ts';
import { realInside, touch } from './disk.ts';
import { absIn, baseIn, relIn } from './elsewhere.ts';
import { moveAcross } from './archive.ts';
import { network } from './open.ts';
import { projectRoot } from './workspaces.ts';
import type { Ws } from './workspaces.ts';
import { channel } from './stream.ts';

const fsp = fs.promises;
type Out = (e: Record<string, unknown>) => void;

async function extFile(p: unknown) {
  if (network(p)) throw new HttpError(400, 'network paths are not opened');
  if (typeof p !== 'string' || !path.isAbsolute(p)) throw new HttpError(400, 'give the full path');
  const abs = path.normalize(p);
  const st = await fsp.stat(abs).catch((e) => {
    throw e.code === 'ENOENT' ? new HttpError(404, `not on the disk: ${abs}`) : e;
  });
  if (st.isDirectory()) throw new HttpError(400, 'that is a folder, not a file');
  if (!st.isFile()) throw new HttpError(415, 'not a file');
  return { abs, st };
}

async function extText(abs: string, size: number): Promise<{ text?: string; bom?: boolean; crlf?: boolean; why?: string }> {
  if (size > MAX_TEXT) return { why: 'too big to edit here' };
  if (knownBinary(abs)) return { why: 'not a text file' };
  const bytes = await fsp.readFile(abs);
  if (bytes.includes(0)) return { why: 'not a text file' };
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    const bom = text.startsWith('\ufeff'), crlf = (text.match(/\r\n/g) || []).length;
    return { text: bom ? text.slice(1) : text, bom, crlf: crlf > 0 && crlf >= (text.match(/\n/g) || []).length - crlf };
  } catch {
    return { why: 'not saved as UTF-8' };
  }
}

function watchExt(p: unknown, out: Out) {
  if (typeof p !== 'string' || !path.isAbsolute(p) || network(p)) return null;
  const abs = path.normalize(p), name = path.basename(abs);
  let timer: any = 0, w: fs.FSWatcher;
  const ring = () => {
    clearTimeout(timer);
    timer = setTimeout(() => fsp.stat(abs).then((s) => s.mtimeMs, () => null).then((mtime) => out({ type: 'ext', mtime })), 300);
  };
  try {
    w = fs.watch(path.dirname(abs), (_, n) => (!n || samePath(n, name)) && ring());
  } catch {
    return null;
  }
  w.on('error', () => {});
  return () => {
    clearTimeout(timer);
    w.close();
  };
}

channel('path', (file, out) => watchExt(file, out));

async function intoProject(W: Ws, project: unknown, dir: unknown) {
  if (!project) throw new HttpError(400, 'which project?');
  const R = projectRoot(W, String(project));
  const base = baseIn(R.ROOT, String(dir)), into = absIn(R.ROOT, String(dir)), top = path.relative(base, into).split(path.sep)[0];
  if (path.isAbsolute(String(dir)) || !within(into, base) || top === DOT || top === '.git') throw new HttpError(400, 'outside the project');
  await realInside(base, into);
  if (!(await fsp.stat(into).catch(() => null))?.isDirectory()) throw new HttpError(404, 'no such folder');
  return { R, into };
}

async function freeName(into: string, src: string) {
  const { name, ext } = path.parse(src);
  let to = path.join(into, name + ext);
  for (let i = 2; await exists(to); i++) to = path.join(into, `${name} (${i})${ext}`);
  return to;
}

export const ROUTES: Routes = {
  'GET /api/ext/raw': async (_, q) => {
    const { abs } = await extFile(q!.get('path'));
    if (!isImage(abs, PICTURES)) throw new HttpError(415, 'not an image');
    return raw(await fsp.readFile(abs), abs, "default-src 'none'", { 'cross-origin-resource-policy': 'same-origin' });
  },
  'GET /api/ext': async (_, q) => {
    const { abs, st } = await extFile(q!.get('path'));
    const r = { path: abs, name: path.basename(abs), size: st.size, mtime: st.mtimeMs };
    if (q!.get('peek')) return r;
    if (isImage(abs, PICTURES)) return { ...r, kind: 'image' };
    const { text, why } = await extText(abs, st.size);
    return text == null ? { ...r, kind: 'file', why } : { ...r, kind: 'text', content: text };
  },

  'PUT /api/ext': async ({ path: p, content, mtime }) => {
    const { abs, st } = await extFile(p);
    if (Number.isFinite(mtime) && Math.abs(st.mtimeMs - mtime) >= 2) throw new HttpError(409, 'changed on disk');
    const old = await extText(abs, st.size);
    if (old.text == null) throw new HttpError(415, `it can not be saved from Amethyst: ${old.why}`);
    let text = String(content ?? '');
    if (old.crlf) text = text.replace(/\r?\n/g, '\r\n');
    try {
      await fsp.writeFile(touch(abs), (old.bom ? '\ufeff' : '') + text);
    } catch (e) {
      throw (e as NodeJS.ErrnoException).code === 'EPERM' || (e as NodeJS.ErrnoException).code === 'EACCES' ? new HttpError(403, `no permission to write ${abs}`) : e;
    }
    return { ok: true, mtime: (await fsp.stat(abs)).mtimeMs };
  },
};

export const WS_ROUTES: Routes = {
  'POST /api/ext/move': async ({ path: p, project }, _, W: Ws) => {
    if (!project) throw new HttpError(400, 'which project?');
    const { abs } = await extFile(p);
    const R = projectRoot(W, String(project));
    if (relIn(R.ROOT, abs) != null) throw new HttpError(400, 'it is in that project already');
    const to = await freeName(R.ROOT, abs);
    const { left } = await moveAcross(abs, to);
    return { path: path.basename(to), left };
  },
  'POST /api/ext/copy': async ({ path: p, project, dir = '' }, _, W: Ws) => {
    if (!project) throw new HttpError(400, 'which project?');
    const { abs } = await extFile(p);
    const { R, into } = await intoProject(W, project, dir);
    const to = await freeName(into, abs);
    await fsp.copyFile(abs, touch(to), fs.constants.COPYFILE_EXCL);
    return { path: relIn(R.ROOT, to) };
  },

  'POST /api/paste': async ({ items = [], abs = [], project, dir = '', cut = false }, _, W: Ws) => {
    const { R, into } = await intoProject(W, project, dir);
    if (cut && abs.length) throw new HttpError(400, 'only files of a project are cut');
    const sources: { src: string; from?: ReturnType<typeof projectRoot> }[] = [];
    for (const it of items) {
      const from = projectRoot(W, String(it.project)), rel = String(it.path), root = baseIn(from.ROOT, rel), src = absIn(from.ROOT, rel);
      const first = path.relative(root, src).split(path.sep)[0];
      if (!it.path || path.isAbsolute(rel) || samePath(src, root) || !within(src, root) || first === DOT || first === '.git') throw new HttpError(400, 'outside the project');
      sources.push({ src, from });
    }
    for (const p of abs) {
      if (typeof p !== 'string' || !path.isAbsolute(p)) throw new HttpError(400, 'give the full path');
      if (network(p)) throw new HttpError(400, 'network paths are not copied');
      sources.push({ src: path.normalize(p) });
    }
    const made: string[] = [], left: string[] = [];
    for (const { src, from } of sources) {
      if (!(await fsp.stat(src).catch(() => null))) throw new HttpError(404, `not on the disk: ${src}`);
      if (within(into, src)) throw new HttpError(400, `can't copy “${path.basename(src)}” into itself`);
      const to = await freeName(into, src);
      if (cut && from) {
        const r = await moveAcross(src, to);
        if (r.left) left.push(r.left);
        await R.takeMeta(relIn(R.ROOT, to)!, await from.giveMeta(relIn(from.ROOT, src)!));
      } else await fsp.cp(src, touch(to), { recursive: true, errorOnExist: true, force: false });
      made.push(relIn(R.ROOT, to)!);
    }
    return { paths: made, ...(left.length ? { left: left.join(', ') } : {}) };
  },
};
