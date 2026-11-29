import fs from 'fs';
import path from 'path';
import { MAX_PATHS } from '../../public/base/files.ts';
import { samePath, within } from './paths.ts';
import { ownChange } from './disk.ts';
import { rootAt } from './workspaces.ts';
import type { Root } from './workspaces.ts';
import { channel } from './stream.ts';

type Out = (e: Record<string, unknown>) => void;
interface Watch {
  w: fs.FSWatcher | null;
  gw: fs.FSWatcher | null;
  cw: fs.FSWatcher | null;
  outs: Set<Out>;
  timer: ReturnType<typeof setTimeout> | 0;
  paths: Set<string>;
  all: boolean;
  git: boolean;
}
interface Git {
  touched: (root: string, out: Out) => unknown;
  dirOf: (root: string) => Promise<{ dir: string; common: string } | null | undefined>;
}

let git: Git = { touched: () => {}, dirOf: async () => null };
export const initWatch = (g: Git) => void (git = g);

const GIT_STATE = /^(HEAD|index|packed-refs|refs\/.+)$/;
const GIT_SHARED = /^(packed-refs|refs\/.+)$/;
const watched = new Map<string, Watch>();

export function watchFiles(R: Root, out: Out) {
  let x = watched.get(R.ROOT);
  if (!x) {
    x = { w: null, gw: null, cw: null, outs: new Set(), timer: 0, paths: new Set(), all: false, git: false };
    const ring = (rel: string | true | null | false) => {
      if (rel === true) x!.git = true;
      else if (rel !== false && (rel === null || x!.paths.add(rel).size > MAX_PATHS)) x!.all = true;
      x!.timer ||= setTimeout(() => {
        const quiet = !x!.all && !x!.git && !x!.paths.size;
        const e = x!.all ? { type: 'files', all: true } : { type: 'files', paths: [...x!.paths], ...(x!.git && { git: true }) };
        Object.assign(x!, { timer: 0, paths: new Set(), all: false, git: false });
        if (!quiet) for (const o of x!.outs) o(e);
        git.touched(R.ROOT, (g) => {
          for (const o of x!.outs) o(g);
        });
      }, 300);
    };
    const gitState = (rel: string, re = GIT_STATE) => re.test(rel) && !rel.endsWith('.lock') && (ring(true), true);
    try {
      x.w = fs.watch(R.ROOT, { recursive: true }, (_, name) => {
        if (!name) return R.tree.changed(null), R.rulesChanged(), R.search.touched(null);
        const rel = name.split(path.sep).join('/');
        if (!rel.includes('/') || !R.hiddenTop(rel)) R.tree.changed(rel);
        if (rel.startsWith('.git/') && gitState(rel.slice(5))) return;
        const rules = samePath(rel, '.gitignore');
        if (rules) R.rulesChanged();
        else if (R.hiddenTop(rel)) return;
        const skip = R.skips(rel).catch(() => true);
        R.search.touched(rel, skip);
        if (ownChange(path.join(R.ROOT, name))) return ring(false);
        if (rules) return ring(null);
        skip.then((s: boolean) => s || ring(rel));
      });
    } catch {
      return null;
    }
    x.w!.on('error', () => R.tree.stop());
    R.search.start();
    R.tree.start();
    R.rulesChanged();
    const outside = (d: string) => {
      const rel = path.relative(R.ROOT, d);
      return path.isAbsolute(rel) || rel.startsWith('..');
    };
    const watchGit = (d: string, re: RegExp) => {
      try {
        const w = fs.watch(d, { recursive: true }, (_, name) => name && gitState(name.split(path.sep).join('/'), re));
        w.on('error', () => {});
        return w;
      } catch {
        return null;
      }
    };
    git.dirOf(R.ROOT).then((g) => {
      if (!g || watched.get(R.ROOT) !== x) return;
      if (outside(g.dir)) x!.gw = watchGit(g.dir, GIT_STATE);
      if (g.common !== g.dir && outside(g.common)) x!.cw = watchGit(g.common, GIT_SHARED);
    });
    watched.set(R.ROOT, x);
  }
  x.outs.add(out);
  return () => {
    x!.outs.delete(out);
    if (x!.outs.size) return;
    x!.w!.close();
    R.search.stop();
    R.tree.stop();
    x!.gw?.close();
    x!.cw?.close();
    clearTimeout(x!.timer);
    watched.delete(R.ROOT);
  };
}

channel('files', (_, out, here) => watchFiles(rootAt(here.root()), out));

export function gitShow(dir: string, ev: Record<string, unknown>) {
  let sent = false;
  for (const [top, x] of watched) {
    if (!within(dir, top) || !x.outs.size) continue;
    for (const o of x.outs) o({ type: 'gitshow', ...ev, repo: path.relative(top, dir).replace(/\\/g, '/') });
    sent = true;
  }
  return sent;
}

export const shownRoots = () => [...watched].filter(([, x]) => x.outs.size).map(([top]) => top);
