import fs from 'fs';
import path from 'path';
import { handoff, lastSpoke } from './handoff.ts';
import { AGENT_FILES } from '../../public/base/text.ts';
import { logErr, replaceSync, stamp } from '../base/util.ts';
import { HttpError, raw } from '../base/http.ts';
import { dataDir } from '../base/datadir.ts';
import { CHAT_IMAGES, extOfMime, isImage, mimeOf } from '../base/mime.ts';
import type { Chat, ChatImage, Core } from './chat.ts';

const IMAGE_DIR = '.amethyst/images';
const MAX_IMAGE = 5 * 1024 * 1024;
const IMAGE_REL = /^\.amethyst\/images\/[\w\- ]+\.(png|jpe?g|gif|webp)$/i;
let k: Core;
const wire = (kit: Core) => void (k = kit);
const imageFile = (cwd: string, rel: string) => path.join(dataDir(cwd), 'images', path.basename(rel));
const handoffFile = (c: Chat, name: string) => path.join(dataDir(k.home(c)), 'handoffs', name);
function storeImage(cwd: string, im: any): ChatImage {
  const ext = extOfMime(im?.mimeType);
  if (!ext || typeof im.data !== 'string') throw new HttpError(400, 'images: png, jpeg, gif or webp only');
  const buf = Buffer.from(im.data, 'base64');
  if (buf.length > MAX_IMAGE) throw new HttpError(413, 'an image is bigger than 5 MB');
  const dir = path.join(dataDir(cwd), 'images');
  fs.mkdirSync(dir, { recursive: true });
  const base = String(im.name || '').replace(/\.[^.]*$/, '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'paste-' + stamp();
  let name = base + ext;
  for (let n = 2; fs.existsSync(path.join(dir, name)); n++) name = `${base}-${n}${ext}`;
  fs.writeFileSync(path.join(dir, name), buf, { flag: 'wx' });
  return { path: IMAGE_DIR + '/' + name, mimeType: im.mimeType, data: im.data };
}
function keepGenerated(cwd: string, from: unknown, id: string, pre = 'codex'): string | null {
  if (typeof from !== 'string' || !isImage(from, CHAT_IMAGES) || !fs.existsSync(from)) return null;
  const name = pre + '-' + String(id).replace(/[^\w-]+/g, '') + path.extname(from).toLowerCase(), to = path.join(dataDir(cwd), 'images', name);
  if (!fs.existsSync(to)) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    replaceSync(to, fs.readFileSync(from));
  }
  return IMAGE_DIR + '/' + name;
}
function saveImages(c: Chat, images: any): ChatImage[] {
  if (!Array.isArray(images) || !images.length) return [];
  const out: ChatImage[] = [];
  for (const im of images) {
    const file = typeof im?.path === 'string' && IMAGE_REL.test(im.path) ? imageFile(k.home(c), im.path) : null;
    if (file && fs.existsSync(file)) out.push({ path: im.path, mimeType: (isImage(file, CHAT_IMAGES) ? mimeOf(file) : undefined) as string, data: fs.readFileSync(file).toString('base64') });
    else if (typeof im?.data === 'string') out.push(storeImage(k.home(c), im));
  }
  for (const r of out) c.images.add(r.path);
  return out;
}
function unuseImage(cwd: string, rel: string) {
  const from = imageFile(cwd, rel), dir = path.join(dataDir(cwd), 'images', 'unused');
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(rel), base = path.basename(rel, ext);
  let name = base + ext;
  for (let n = 2; fs.existsSync(path.join(dir, name)); n++) name = `${base}-${n}${ext}`;
  fs.renameSync(from, path.join(dir, name));
  const now = new Date();
  fs.utimesSync(path.join(dir, name), now, now);
}
function dropImages(c: Chat) {
  if (!c.images?.size || !c.cwd) return;
  const kept = new Set<string>();
  for (const other of k.chats()) if (other !== c && k.home(other) === k.home(c)) for (const p of other.images) kept.add(p);
  for (const rel of c.images) {
    if (kept.has(rel)) continue;
    try { unuseImage(k.home(c), rel); } catch {}
  }
  c.images.clear();
}
function dropHandoffs(c: Chat) {
  if (!c.cwd) return;
  const dir = path.dirname(handoffFile(c, 'x'));
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) if (f.startsWith(c.id + '-') && f.endsWith('.md')) fs.rmSync(path.join(dir, f), { force: true });
}

const rulesFiles = (agent: string) => {
  const main = AGENT_FILES[agent]?.find((f) => !f.endsWith('/'));
  if (!main) return [];
  return agent === 'claude' ? [main, `.claude/${main}`] : [main];
};
function rulesFor(c: Chat, from: string, to: string) {
  const mine = rulesFiles(from), yours = rulesFiles(to);
  if (!mine.length || !yours.length || mine[0] === yours[0]) return null;
  const has = (f: string) => [k.home(c), c.cwd].some((d) => fs.existsSync(path.join(d, f)));
  if (yours.some(has)) return null;
  return mine.find(has) || null;
}
function handoffOf(c: Chat, to: string, o: { from?: string; since?: number; before?: number; all?: boolean; write?: boolean } = {}) {
  const from = o.from || c.agent;
  const since = o.since ?? lastSpoke(c.events, to, c.agent);
  const events = o.before ? c.events.filter((e) => (e.at || 0) < o.before!) : c.events;
  const n = events.filter((e) => e.type === 'switch').length;
  const at = handoffFile(c, `${c.id}-${n}.md`);
  const opts = { from, to, since: o.all ? 0 : since, cwd: c.cwd, wt: c.wt && !c.wt.gone ? c.wt : null, files: Object.keys(c.review?.files || {}), rules: rulesFor(c, from, to), saved: o.all ? null : at, imageAt: (rel: string) => imageFile(k.home(c), rel), budget: o.all ? Infinity : undefined, names: k.names() };
  let made = handoff(events, opts);
  if (o.write) {
    try {
      fs.mkdirSync(path.dirname(at), { recursive: true });
      fs.writeFileSync(at, made.full + '\n');
    } catch (e) {
      logErr('images.handoff', e);
      made = handoff(events, { ...opts, saved: null });
    }
  }
  return { ...made, from, since, k: n };
}
function saveWhole(c: Chat) {
  const n = 1 + c.events.filter((e) => e.type === 'shrink' && e.state === 'done').length;
  const at = handoffFile(c, `${c.id}-shrink-${n}.md`), file = at;
  try {
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, handoffOf(c, c.agent, { all: true }).full + '\n');
    return { file: file.split(path.sep).join('/'), at };
  } catch (e) {
    logErr('images.saveWhole', e);
    return null;
  }
}

const readImage = async (root: string, name: string) => {
  if (!/^[\w\- ]+\.\w+$/.test(name) || !isImage(name, CHAT_IMAGES)) throw new HttpError(400, 'bad image name');
  const dir = path.join(dataDir(root), 'images');
  let p = path.join(dir, name);
  if (!fs.existsSync(p)) p = path.join(dir, 'unused', name);
  return raw(await fs.promises.readFile(p), p, "default-src 'none'; img-src data:");
};

export { wire, imageFile, keepGenerated, storeImage, readImage, saveImages, dropImages, dropHandoffs, handoffOf, saveWhole };
