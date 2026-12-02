import fs from 'fs';
import path from 'path';
import { grokDir } from './agentdirs.ts';
import { pathKey } from './paths.ts';
import type { Cache } from './sessionstore.ts';
import { headText, latestOf, MAX_TEXT, searchIn } from './sessionstore.ts';

type Summary = { id: string; cwd: string; at: number; dir: string; title: string };

const ID = /^[\w-]{8,80}$/;

const home = grokDir;
const texts: Cache = new Map();

async function summaries(): Promise<Summary[]> {
  const root = path.join(home(), 'sessions');
  const groups = await fs.promises.readdir(root, { withFileTypes: true }).catch(() => [] as fs.Dirent[]);
  const out: Summary[] = [];
  for (const g of groups) {
    if (!g.isDirectory()) continue;
    const gdir = path.join(root, g.name);
    const ids = await fs.promises.readdir(gdir, { withFileTypes: true }).catch(() => [] as fs.Dirent[]);
    const items = await Promise.all(
      ids.filter((e) => e.isDirectory() && ID.test(e.name)).map(async (e) => {
        const dir = path.join(gdir, e.name);
        const raw = await fs.promises.readFile(path.join(dir, 'summary.json'), 'utf8').catch(() => '');
        if (!raw) return null;
        try {
          const s = JSON.parse(raw);
          const cwd = String(s?.info?.cwd || '').trim();
          const id = String(s?.info?.id || e.name);
          if (!cwd) return null;
          const at = Date.parse(s?.updated_at || s?.last_active_at || s?.created_at || '') || 0;
          const title = String(s?.generated_title || s?.session_summary || '').trim();
          return { id, cwd, at, dir, title };
        } catch {
          return null;
        }
      }),
    );
    for (const x of items) if (x) out.push(x);
  }
  return out;
}

function textOf(s: Summary) {
  return headText(texts, s.id, path.join(s.dir, 'updates.jsonl'), s.title, (head) => {
    let text = s.title ? s.title + '\n' : '';
    for (const line of head.split('\n')) {
      if (!/"(user|agent)_message_chunk"/.test(line)) continue;
      try {
        const e = JSON.parse(line), u = e?.params?.update || e?.update || e;
        const t = u?.content?.text;
        if (typeof t === 'string' && t) text += t;
      } catch {}
      if (text.length > MAX_TEXT) break;
    }
    return text;
  });
}

export async function search(root: string, words: string[]) {
  const here = pathKey(root);
  const mine = (await summaries()).filter((s) => pathKey(s.cwd) === here);
  return searchIn(mine, words, textOf);
}

export async function folders() {
  return latestOf((await summaries()).map((s): [string, number] => [s.cwd, s.at]));
}
