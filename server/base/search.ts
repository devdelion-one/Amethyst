import { TEXT_EXT } from '../../public/base/files.ts';
import { CODE_EXT, MAX_TEXT } from './tree.ts';
import type { Disk } from './disk.ts';

const MAX_INDEX = 64e6, MAX_DIRTY = 1000, LINES_PER_FILE = 3;
export const MAX_LINE_FILES = 40;

interface Walk {
  same: (a: string, b: string) => boolean;
  skips: (rel: string) => Promise<boolean>;
  walkFiles: (rel: string) => AsyncGenerator<string>;
}

export function searchIndex(disk: Disk, { same, skips, walkFiles }: Walk) {
  const index: { on: boolean; files: Map<string, string | false | null> | null; kept: number; dirty: Set<string>; waiting: Set<Promise<unknown>>; all: boolean; syncing: Promise<void> | null } = { on: false, files: null, kept: 0, dirty: new Set(), waiting: new Set(), all: true, syncing: null };
  const searched = (rel: string) => TEXT_EXT.test(rel) || CODE_EXT.test(rel);
  async function searchText(rel: string, room = Infinity): Promise<string | false | null> {
    if (!searched(rel)) return false;
    const st = await disk.stat(rel);
    if (!st || st.size > MAX_TEXT) return false;
    if (st.size > room) return null;
    return (await disk.read(rel))?.toLowerCase() ?? false;
  }
  async function keep(rel: string) {
    const t: string | false | null = await searchText(rel, MAX_INDEX - index.kept).catch(() => false);
    index.files!.set(rel, t);
    if (t) index.kept += t.length;
  }
  async function redo(rel: string) {
    for (const [r, t] of index.files!)
      if (same(r, rel) || (disk.caseless ? r.toLowerCase().startsWith(rel.toLowerCase() + '/') : r.startsWith(rel + '/'))) {
        index.files!.delete(r);
        if (t) index.kept -= t.length;
      }
    const st = await disk.stat(rel);
    if (!st || (await skips(rel))) return;
    if (st.dir) for await (const r of walkFiles(rel)) await keep(r);
    else await keep(rel);
  }
  function sync() {
    return (index.syncing ||= (async () => {
      while (index.waiting.size) await Promise.all(index.waiting);
      while (index.all || index.dirty.size) {
        if (index.all) {
          Object.assign(index, { all: false, files: new Map(), kept: 0 });
          index.dirty.clear();
          for await (const r of walkFiles('')) await keep(r);
          continue;
        }
        const list = [...index.dirty];
        index.dirty.clear();
        for (const r of list) await redo(r);
      }
    })()
      .catch((e) => {
        index.all = true;
        throw e;
      })
      .finally(() => {
        index.syncing = null;
        if (!index.on) drop();
      }));
  }
  const drop = () => index.syncing || Object.assign(index, { files: null, kept: 0 });
  const search = {
    start: () => (index.on = true),
    stop() {
      Object.assign(index, { on: false, all: true });
      index.dirty.clear();
      drop();
    },
    touched(rel: string | null, skip?: Promise<boolean>) {
      if (!index.on) return;
      if (rel == null || same(rel, '.gitignore')) return void (index.all = true);
      const p = (skip ?? skips(rel))
        .then((skip) => skip || (index.dirty.size >= MAX_DIRTY ? (index.all = true) : index.dirty.add(rel)), () => {})
        .finally(() => index.waiting.delete(p));
      index.waiting.add(p);
    },
    async query(needle: string, inText?: string[]) {
      const paths: string[] = [];
      const hit = async (rel: string, t: string | false | null) => {
        const named = rel.toLowerCase().includes(needle);
        if (named && !inText) return true;
        if (t === null) t = await searchText(rel).catch(() => false);
        const said = !!t && t.includes(needle);
        if (said) inText?.push(rel);
        return named || said;
      };
      if (index.on && (await sync().then(() => index.on, () => false))) {
        for (const [rel, t] of index.files!) if (await hit(rel, t)) paths.push(rel);
      } else for await (const rel of walkFiles('')) if (await hit(rel, null)) paths.push(rel);
      return paths;
    },
  };
  return search;
}

const clipLine = (l: string, at: number, len: number) => {
  const lead = l.length - l.trimStart().length;
  const from = at - lead > 50 ? at - 40 : lead;
  const to = Math.min(l.length, Math.max(from + 120, at + len + 20));
  const cut = from > lead ? 1 : 0;
  return { text: (cut ? '…' : '') + l.slice(from, to).trimEnd() + (to < l.length ? '…' : ''), at: at - from + cut };
};
export async function linesOf(disk: Disk, rel: string, needle: string) {
  const text = await disk.read(rel).catch(() => null);
  if (!text) return null;
  const re = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const lines: { line: number; text: string; at: number }[] = [];
  let more = 0, next = 0, n = 0;
  for (const l of text.split(/\r?\n/)) {
    n++;
    const m = re.exec(l);
    if (!m) continue;
    if (lines.length < LINES_PER_FILE) lines.push({ line: n, ...clipLine(l, m.index, m[0].length) });
    else if (!more++) next = n;
  }
  return lines.length ? { path: rel, lines, more, next } : null;
}

