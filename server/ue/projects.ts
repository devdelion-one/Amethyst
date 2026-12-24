import fs from 'fs';
import path from 'path';
import { placesOf } from '../base/elsewhere.ts';

const SKIP = new Set(['node_modules', 'binaries', 'intermediate', 'saved', 'deriveddatacache', 'content', 'source', 'plugins', 'engine', 'templates', 'samples', 'featurepacks']);
const DEPTH = 3, MAX_DIRS = 1500, MAX_FOUND = 50;
const UPROJECT = /\.uproject$/i;

async function under(base: string, prefix: string): Promise<string[]> {
  const out: string[] = [];
  let level = [{ dir: base, rel: prefix }], seen = 0;
  for (let depth = 0; level.length && depth <= DEPTH; depth++) {
    const next: typeof level = [];
    for (const { dir, rel } of level) {
      if (seen++ >= MAX_DIRS || out.length >= MAX_FOUND) return out;
      const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [] as fs.Dirent[]);
      const at = (name: string) => (rel ? `${rel}/${name}` : name);
      const mine = entries.filter((e) => e.isFile() && UPROJECT.test(e.name));
      out.push(...mine.map((e) => at(e.name)));
      if (mine.length) continue;
      for (const e of entries) if (e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name.toLowerCase())) next.push({ dir: path.join(dir, e.name), rel: at(e.name) });
    }
    level = next;
  }
  return out;
}

export async function unrealProjects(root: string): Promise<string[]> {
  const lists = await Promise.all([under(root, ''), ...placesOf(root).map((p) => under(p.path, p.loc))]);
  return lists.flat();
}
