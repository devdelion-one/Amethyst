import { relIn } from '../base/links.ts';
import { api, levelKey, projectOf } from '../base/model.ts';
import { pref } from '../base/prefs.ts';
import { quietly } from '../base/util.ts';

export type SetupFile = { path: string; name: string; what: string; tag: string };
type Kept = { at: number; list: SetupFile[]; wait: Set<() => void> | null };

const FRESH = 10000;
const kept = new Map<string, Kept>();

const pathFrom = (abs: string, root: string | undefined): string => relIn(abs, root) ?? abs.replace(/\\/g, '/');
export const setupPath = (abs: string, pid: string): string => pathFrom(abs, projectOf(pid)?.path);

function listOf(i: any, root: string | undefined): SetupFile[] {
  const one = (abs: string, name: string, what: string, tag: string) => ({ path: pathFrom(abs, root), name, what, tag });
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
  const key = `${levelKey(undefined, pid)}|${agent}`, k = kept.get(key) || { at: 0, list: [], wait: null };
  kept.set(key, k);
  if (k.wait) k.wait.add(came);
  else if (Date.now() - k.at > FRESH) {
    const root = projectOf(pid)?.path, wait = (k.wait = new Set([came]));
    quietly(api('GET', '/api/setup?agent=' + encodeURIComponent(agent), undefined, pid).then((i) => listOf(i, root))).then((list) => {
      k.wait = null;
      if (!list) return;
      k.list = list;
      k.at = Date.now();
      for (const fn of wait) fn();
    });
  }
  return k.list;
}

export const setupHits = (list: SetupFile[], q: string, known: Set<string>): SetupFile[] =>
  !q ? [] : list.filter((f) => !known.has(f.path) && (f.name.toLowerCase().includes(q) || f.tag.startsWith(q) || f.what.startsWith(q)));
