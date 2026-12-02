import fs from 'fs';

type Found = { id: string; at: number; title?: string };
export type Cache = Map<string, { at: number; text: string }>;

const MAX_FILES = 300;
const MAX_READ = 8e6;
export const MAX_TEXT = 2e6;

export function snipOf(text: string, words: string[]) {
  const low = text.toLowerCase();
  const at = low.indexOf(words[0]);
  const from = Math.max(0, at - 60), to = Math.min(text.length, at + words[0].length + 100);
  return ((from ? '…' : '') + text.slice(from, to) + (to < text.length ? '…' : '')).replace(/\s+/g, ' ').trim();
}

export async function searchIn<S extends Found>(mine: S[], words: string[], textOf: (s: S) => Promise<string>) {
  const hits: { id: string; snip: string; title?: string; at: number }[] = [];
  for (const s of mine.sort((a, b) => b.at - a.at).slice(0, MAX_FILES)) {
    const text = await textOf(s);
    const low = text.toLowerCase();
    if (text && words.every((w) => low.includes(w))) hits.push({ id: s.id, snip: snipOf(text, words), ...('title' in s ? { title: s.title } : {}), at: s.at });
  }
  return hits;
}

export function latestOf(pairs: [string, number][]) {
  const out = new Map<string, number>();
  for (const [f, at] of pairs) out.set(f, Math.max(out.get(f) || 0, at));
  return out;
}

export async function headText(texts: Cache, id: string, file: string, gone: string, read: (head: string) => string) {
  let at = 0, size = 0;
  try {
    const st = await fs.promises.stat(file);
    at = st.mtimeMs;
    size = st.size;
  } catch {
    return gone;
  }
  const had = texts.get(id);
  if (had?.at === at) return had.text;
  let text: string;
  try {
    const fd = await fs.promises.open(file, 'r');
    const buf = Buffer.alloc(Math.min(size, MAX_READ));
    await fd.read(buf, 0, buf.length, 0).finally(() => fd.close());
    text = read(buf.toString('utf8'));
  } catch {
    text = gone;
  }
  texts.set(id, { at, text });
  return text;
}
