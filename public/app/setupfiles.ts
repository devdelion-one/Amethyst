import { relIn } from '../base/links.ts';
import { api, levelKey, projectOf } from '../base/model.ts';
import { pref } from '../base/prefs.ts';
import { quietly } from '../base/util.ts';

export type SetupFile = { path: string; name: string; what: string; tag: string };
type Kept = { at: number; list: SetupFile[]; load: Promise<unknown> | null };

const FRESH = 10000;
const kept = new Map<string, Kept>();

export const setupPath = (abs: string, pid: string): string => relIn(abs, projectOf(pid)?.path) ?? abs.replace(/\\/g, '/');

function listOf(i: any, pid: string): SetupFile[] {
  const one = (abs: string, name: string, what: string, tag: string) => ({ path: setupPath(abs, pid), name, what, tag });
  const named = (list: any[] | undefined, what: string, tag: string) => (list || []).map((f) => one(f.abs, f.name, what, tag));
  const both = (k: 'skills' | 'agents', what: string) => ['global', 'project'].flatMap((w) => named(i[k]?.[w]?.list, what, w));
  return [
    ...i.instructions.filter((f: any) => f.exists).map((f: any) => one(f.abs, f.abs.split(/[\\/]/).pop(), 'instructions', f.which)),
    ...named(i.rules, 'rule', 'global'),
    ...named(i.projectRules, 'rule', 'project'),
    ...named(i.memory?.files, '', 'memory'),
    ...both('skills', 'skill'),
    ...both('agents', 'agent'),
  ];
}

export function setupFiles(agent: string, pid: string, came: () => void): SetupFile[] {
  if (!pref('chat:setupAt')) return [];
  const key = `${levelKey(undefined, pid)}|${agent}`, k = kept.get(key) || { at: 0, list: [], load: null };
  kept.set(key, k);
  if (!k.load && Date.now() - k.at > FRESH) {
    k.load = quietly(api('GET', '/api/setup?agent=' + encodeURIComponent(agent), undefined, pid).then((i) => void (k.list = listOf(i, pid)))).then(() => {
      k.at = Date.now();
      k.load = null;
      came();
    });
  }
  return k.list;
}

export const setupHits = (list: SetupFile[], q: string, known: Set<string>): SetupFile[] =>
  !q ? [] : list.filter((f) => !known.has(f.path) && (f.name.toLowerCase().includes(q) || f.tag.startsWith(q) || f.what.startsWith(q)));
