import fs from 'fs';
import path from 'path';
import { MAX_PATHS } from '../../public/base/files.ts';
import { within } from './paths.ts';
import { ownChange } from './disk.ts';
import { isDir } from './util.ts';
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
  away: Map<string, { path: string; w: fs.FSWatcher }>;
  look: ReturnType<typeof setInterval> | null;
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
const PLACES_EVERY = 4000;
const watched = new Map<string, Watch>();

export function watchFiles(R: Root, out: Out) {
  let x = watched.get(R.ROOT);
  if (!x) {
    x = { w: null, gw: null, cw: null, outs: new Set(), timer: 0, away: new Map(), look: null, paths: new Set(), all: false, git: false };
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
        if (rel === '.gitignore') return R.tree.changed(null), R.rulesChanged(), R.search.touched(null), ring(null);
        if (!rel.includes('/') || !R.hiddenTop(rel)) R.tree.changed(rel);
        if (rel.startsWith('.git/') && gitState(rel.slice(5))) return;
        if (R.hiddenTop(rel)) return;
        const skip = R.skips(rel).catch(() => true);
        R.search.touched(rel, skip);
        if (ownChange(path.join(R.ROOT, name))) return ring(false);
        skip.then((s: boolean) => s || ring(rel));
      });
    } catch {
      return null;
    }
    x.w!.on('error', () => R.tree.stop());
    R.search.start();
    R.tree.start();
    R.rulesChanged();
    const all = () => (R.tree.changed(null), R.rulesChanged(), R.search.touched(null), ring(null));
    const drop = (loc: string) => {
      x!.away.get(loc)?.w.close();
      x!.away.delete(loc);
    };
    const watchPlace = (loc: string, dir: string) => {
      try {
        const w = fs.watch(dir, { recursive: true }, (_, name) => {
          if (!name) return all();
          const rel = `${loc}/${name.split(path.sep).join('/')}`;
          if (/^[^/]+\/[^/]+\.uproject$/i.test(rel)) R.rulesChanged();
          if (R.hiddenTop(rel)) return;
          R.tree.changed(rel);
          const skip = R.skips(rel).catch(() => true);
          R.search.touched(rel, skip);
          if (ownChange(path.join(dir, name))) return ring(false);
          skip.then((s: boolean) => s || ring(rel));
        });
        w.on('error', () => (drop(loc), all()));
        x!.away.set(loc, { path: dir, w });
      } catch {}
    };
    let busy = false;
    const watchPlaces = async () => {
      if (busy) return;
      busy = true;
      try {
        const want = new Map(R.places().map((p) => [p.loc, p.path]));
        for (const [loc, a] of [...x!.away]) if (want.get(loc) !== a.path) drop(loc);
        let changed = false;
        for (const [loc, dir] of want) {
          const there = await isDir(dir), had = x!.away.has(loc);
          if (watched.get(R.ROOT) !== x || there === had) continue;
          if (there) watchPlace(loc, dir);
          else drop(loc);
          changed = true;
        }
        if (changed) all();
      } finally {
        busy = false;
      }
    };
    R.onPlaces(() => (all(), void watchPlaces()));
    x.look = setInterval(() => void watchPlaces(), PLACES_EVERY);
    x.look.unref();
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
    void watchPlaces();
  }
  x.outs.add(out);
  return () => {
    x!.outs.delete(out);
    if (x!.outs.size) return;
    x!.w!.close();
    if (x!.look) clearInterval(x!.look);
    R.onPlaces(() => {});
    for (const a of x!.away.values()) a.w.close();
    x!.away.clear();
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
