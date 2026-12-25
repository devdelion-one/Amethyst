import { AM, store } from './util.ts';

interface Limit {
  agent: string;
  key: string;
  name: string;
  pct: number;
  resets: number;
  at: number;
}
const KINDS: Record<string, { key: string; name: string }> = { five_hour: { key: 'session', name: 'session' }, seven_day: { key: 'week', name: 'weekly' } };
const KNOWN = 'limits.known' + (AM > 1 ? ':' + AM : '');
const known: Record<string, Limit> = structuredClone(store.get(KNOWN, {}));
let claudeAcct: string | null = store.get(KNOWN + ':acct', null);
let watcher: (() => void) | null = null;
export const allLimits = (): Limit[] => Object.values(known);
export const watchLimits = (fn: () => void) => (watcher = fn);

const limit = (agent: string, key: string, name: string, pct: number, resets: number, at = Date.now()): Limit => ({ agent, key, name, pct, resets, at });
function setLimit(...a: Parameters<typeof limit>) {
  const l = limit(...a);
  known[l.agent + ':' + l.key] = l;
}
function limitsChanged() {
  store.set(KNOWN, known);
  watcher?.();
}

export function limitUpdate(info: any, at = Date.now()) {
  if (info?.account && claudeAcct && info.account !== claudeAcct) return;
  const windows = { ...info?.unifiedWindows };
  if (info?.status === 'rejected' || info?.utilization != null) windows[info.rateLimitType] = info;
  let changed = false;
  for (const [type, w] of Object.entries<any>(windows)) {
    const kind = KINDS[type], rejected = w?.status === 'rejected';
    if (!kind || (!rejected && w?.utilization == null) || known['claude:' + kind.key]?.at > at) continue;
    const pct = rejected ? 100 : Math.min(100, Math.round(w.utilization * 100));
    setLimit('claude', kind.key, kind.name, pct, w.resetsAt ? (w.resetsAt < 1e12 ? w.resetsAt * 1000 : w.resetsAt) : 0, at);
    changed = true;
  }
  if (changed) limitsChanged();
}

export const limitsOf = (agent: string, list: { mins: number; label?: string; pct: number; resets?: number }[]): Limit[] => list.map((l) => {
  const span = l.mins === 300 ? 'session' : l.mins === 10080 ? 'week' : `${l.mins}m`;
  const name = l.mins === 300 ? 'session' : l.mins === 10080 ? 'weekly' : l.mins >= 40000 ? 'monthly' : `${Math.round(l.mins / 60)}-hour`;
  const pre = l.label ? l.label + ' ' : '';
  return limit(agent, pre + span, pre + name, Math.min(100, Math.round(l.pct)), l.resets ? l.resets * 1000 : 0);
});
export function clearLimits(agent: string) {
  let changed = false;
  for (const id of Object.keys(known)) {
    if (known[id].agent === agent) {
      delete known[id];
      changed = true;
    }
  }
  if (changed) limitsChanged();
}
export function limitsRead(agent: string, list: { mins: number; label?: string; pct: number; resets?: number }[], account?: string | null) {
  if (agent === 'claude' && account !== undefined && account !== claudeAcct) store.set(KNOWN + ':acct', (claudeAcct = account));
  for (const id of Object.keys(known)) if (known[id].agent === agent) delete known[id];
  for (const l of limitsOf(agent, list)) known[agent + ':' + l.key] = l;
  limitsChanged();
}
