import fs from 'fs';
import path from 'path';

type Opts = { skip: Set<string>; depth: number; keep: (name: string) => boolean; cap?: number };

export async function filesUnder(dir: string, o: Opts, out: string[] = [], depth = 0): Promise<string[]> {
  if (depth > o.depth || (o.cap != null && out.length > o.cap)) return out;
  for (const e of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [] as fs.Dirent[])) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!o.skip.has(e.name.toLowerCase())) await filesUnder(full, o, out, depth + 1);
    } else if (o.keep(e.name)) out.push(full);
  }
  return out;
}
