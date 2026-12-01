import type { FileInfo } from '../../public/base/types.ts';
import { BOARD_EXT, TEXT_EXT } from '../../public/base/files.ts';
import type { DiskEntry } from './disk.ts';

export const CODE_EXT = /\.(js|mjs|cjs|jsx|ts|tsx|json|jsonc|css|scss|less|html?|xml|ya?ml|toml|ini|cfg|conf|env|sh|bash|ps1|psm1|bat|cmd|py|rb|go|rs|java|kt|kts|swift|c|h|cc|cpp|hpp|cs|fs|php|lua|sql|r|dart|vue|svelte|astro|gradle|properties|csv|tsv|log|gitignore|gitattributes|editorconfig|dockerfile|makefile|lock|uproject|uplugin|ini)$/i;
export const BINARY_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|tiff?|psd|pdf|zip|7z|rar|gz|tgz|tar|exe|dll|so|dylib|bin|dat|pak|uasset|umap|fbx|obj|blend|wav|mp3|ogg|flac|mp4|mov|avi|mkv|webm|woff2?|ttf|otf|eot|db|sqlite|pdb|lib|a|o|class|jar|wasm)$/i;
export const MAX_TEXT = 2e6;
export const knownBinary = (name: string) => BINARY_EXT.test(name);

export const kindOf = (name: string) => (TEXT_EXT.test(name) ? 'code' : BOARD_EXT.test(name) ? 'board' : 'file');
export const titleOf = (name: string) => name.replace(BOARD_EXT, '');

export const baseName = (rel: string) => rel.slice(rel.lastIndexOf('/') + 1);
export const parentOf = (rel: string) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
export const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
export const extOf = (name: string) => {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i) : '';
};

export type CachedFile = { title: string; kind: FileInfo['kind']; size: number; mtime: number };
type CachedDir = { list?: DiskEntry[]; dirs: Map<string, CachedDir>; files: Map<string, CachedFile> };
const HOLD = 2000, MAX_HOLDS = 200;
export function treeCache(caseless: boolean) {
  const empty = (): CachedDir => ({ dirs: new Map(), files: new Map() });
  const key = (rel: string) => (caseless ? rel.toLowerCase() : rel);
  const holds = new Map<string, number>();
  let on = false, root = empty(), all = 0;
  const dirAt = (rel: string, make: boolean): CachedDir | null => {
    let d = root;
    if (rel)
      for (const n of key(rel).split('/')) {
        let k = d.dirs.get(n);
        if (!k) {
          if (!make) return null;
          d.dirs.set(n, (k = empty()));
        }
        d = k;
      }
    return d;
  };
  const held = (rel: string, listing: boolean) => {
    const now = Date.now(), k = key(rel);
    let hit = now - all < HOLD;
    for (const [h, at] of holds)
      if (now - at >= HOLD) holds.delete(h);
      else hit ||= h === k || k.startsWith(h + '/') || (listing && (!k || h.startsWith(k + '/')));
    return hit;
  };
  function changed(rel: string | null) {
    const now = Date.now();
    if (!rel) {
      root = empty();
      all = now;
      holds.clear();
      return;
    }
    if (holds.size >= MAX_HOLDS) {
      holds.clear();
      all = now;
    }
    const parts = key(rel).split('/');
    holds.set(parts.join('/'), now);
    let d: CachedDir | undefined = root;
    for (let i = 0; d && i < parts.length; i++) {
      d.list = undefined;
      if (i < parts.length - 1) d = d.dirs.get(parts[i]);
      else {
        d.dirs.delete(parts[i]);
        d.files.delete(parts[i]);
      }
    }
  }
  return {
    get on() {
      return on;
    },
    start: () => void (on = true),
    stop() {
      on = false;
      root = empty();
    },
    forget: () => void (root = empty()),
    changed,
    listed: (rel: string) => (on ? dirAt(rel, false)?.list : undefined),
    known: (rel: string) => (on ? dirAt(parentOf(rel), false)?.files.get(key(baseName(rel))) : undefined),
    async list(rel: string, read: () => Promise<DiskEntry[]>): Promise<DiskEntry[]> {
      if (!on) return read();
      const got = dirAt(rel, false)?.list;
      if (got) return got;
      const list = await read();
      if (on && !held(rel, true)) dirAt(rel, true)!.list = list;
      return list;
    },
    async file(rel: string, read: () => Promise<CachedFile | null>): Promise<CachedFile | null> {
      if (!on) return read();
      const name = key(baseName(rel)), dir = parentOf(rel);
      const got = dirAt(dir, false)?.files.get(name);
      if (got) return got;
      const info = await read();
      if (info && on && !held(rel, false)) dirAt(dir, true)!.files.set(name, info);
      return info;
    },
  };
}
