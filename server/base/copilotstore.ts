import fs from 'fs';
import path from 'path';
import { copilotDir } from './agentdirs.ts';
import { pathKey } from './paths.ts';
import type { Cache } from './sessionstore.ts';
import { headText, latestOf, MAX_TEXT, searchIn } from './sessionstore.ts';

type Summary = { id: string; cwd: string; at: number; dir: string };

const ID = /^[\w-]{8,80}$/;

const home = copilotDir;
const texts: Cache = new Map();

function valueOf(yaml: string, name: string) {
  const m = new RegExp(`^${name}:[ \\t]*(.*)$`, 'm').exec(yaml);
  if (!m) return '';
  const v = m[1].trim();
  if (v.startsWith('"')) {
    try {
      return JSON.parse(v);
    } catch {
      return v.slice(1, -1);
    }
  }
  return v.startsWith("'") ? v.slice(1, -1).replace(/''/g, "'") : v;
}

async function summaries(): Promise<Summary[]> {
  const root = path.join(home(), 'session-state');
  const names = await fs.promises.readdir(root).catch(() => [] as string[]);
  const out = await Promise.all(
    names.filter((n) => ID.test(n)).map(async (id) => {
      const dir = path.join(root, id);
      const [yaml, st] = await Promise.all([fs.promises.readFile(path.join(dir, 'workspace.yaml'), 'utf8').catch(() => ''), fs.promises.stat(path.join(dir, 'events.jsonl')).catch(() => null)]);
      const cwd = valueOf(yaml, 'cwd');
      if (!cwd || !st || !st.size) return null;
      return { id, cwd, at: Date.parse(valueOf(yaml, 'updated_at')) || st.mtimeMs, dir };
    }),
  );
  return out.filter(Boolean) as Summary[];
}

function textOf(s: Summary) {
  return headText(texts, s.id, path.join(s.dir, 'events.jsonl'), '', (head) => {
    let text = '';
    for (const line of head.split('\n')) {
      if (!/"type":"(user|assistant)\.message"/.test(line)) continue;
      try {
        const e = JSON.parse(line), t = e?.data?.content;
        if (typeof t === 'string' && t.trim()) text += t.trim() + '\n';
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
