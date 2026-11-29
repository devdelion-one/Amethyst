import fs from 'fs';
import path from 'path';
import { HttpError } from '../base/http.ts';
import { absOf, readBps, relOf } from './store.ts';

const SKIP_DIRS = new Set(['.git', '.amethyst', 'node_modules', 'Intermediate', 'Binaries', 'Saved', 'DerivedDataCache', 'Content', '.vs']);
function findFile(root: string, tail: string) {
  const want = '/' + tail.replace(/\\/g, '/').replace(/^\.?\//, '').toLowerCase();
  const hits: string[] = [];
  let dirs = 0;
  const walk = (dir: string, depth: number) => {
    if (depth < 0 || dirs++ > 4000 || hits.length > 5) return;
    let ents: fs.Dirent[];
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(p, depth - 1);
      } else if (('/' + path.relative(root, p).replace(/\\/g, '/').toLowerCase()).endsWith(want)) hits.push(p);
    }
  };
  walk(root, 10);
  return hits;
}

export function spot(root: string, word: unknown, cwd: unknown, known = false) {
  const m = /^(.+):(\d+)$/.exec(String(word ?? '').trim());
  if (!m) throw new HttpError(400, `where? give file:line, e.g. Source/Game/Pix.cpp:10 (got "${word ?? ''}")`);
  const f = m[1].trim(), line = Number(m[2]);
  if (path.isAbsolute(f)) return { abs: path.resolve(f), line };
  for (const base of [typeof cwd === 'string' && cwd ? cwd : '', root].filter(Boolean)) {
    const p = path.resolve(base, f);
    if (fs.existsSync(p)) return { abs: p, line };
  }
  const tail = '/' + f.replace(/\\/g, '/').toLowerCase();
  const stored = [...new Set(readBps(root).map((b) => absOf(root, b.file)).filter((a) => a.replace(/\\/g, '/').toLowerCase().endsWith(tail)))];
  if (known && stored.length === 1) return { abs: stored[0], line };
  const hits = findFile(root, f);
  if (hits.length === 1) return { abs: hits[0], line };
  if (hits.length > 1) throw new HttpError(400, `${f} is more than one file: ${hits.slice(0, 5).map((h) => relOf(root, h)).join(', ')}. Give more of its path.`);
  if (stored.length === 1) return { abs: stored[0], line };
  if (known) return { abs: path.resolve(root, f), line };
  throw new HttpError(404, `no file ${f} in the project`);
}
