import os from 'os';
import type { Chat, Core, How } from './chat.ts';

const SPARES = 1, IDLE = 15 * 60e3;
let k: Core;
const spares: { c: Chat; agent: string; key: string; at: number }[] = [];
const wanted = new Map<string, string>([['claude', '']]);
let idle: NodeJS.Timeout | null = null, filling = false;
const stalled = new Set<string>();
const wire = (kit: Core) => void (k = kit);
const keyOf = (how: How) => JSON.stringify({ ...how, cfg: { ...how.cfg, ams: undefined } });
const normMode = (agent: string, mode?: string) => k.agentOf(agent)?.spareMode?.(mode) || '';
const spareKey = (agent: string, how: How | null, mode?: string) => {
  const base = k.agentOf(agent)?.spareKey(how) ?? null;
  if (!base) return null;
  const m = normMode(agent, mode);
  return m ? `${base}\0${m}` : base;
};
const howNow = (agent: string) => k.agentOf(agent).how?.(1) || null;
const any = () => spares.length > 0;
const isSpare = (c: Chat) => spares.some((x) => x.c === c);
const spareChats = () => spares.map((s) => s.c);
function want(agent?: string, mode?: string) {
  if (agent) {
    const m = mode === undefined && wanted.has(agent) ? wanted.get(agent)! : normMode(agent, mode);
    const key = spareKey(agent, howNow(agent), m);
    if (key) {
      const prev = wanted.get(agent);
      wanted.set(agent, m);
      if (prev !== undefined && prev !== m) {
        for (const sp of spares.filter((x) => x.agent === agent && x.key !== key)) {
          spares.splice(spares.indexOf(sp), 1);
          k.stop(sp.c, 'not needed');
        }
      }
    }
  }
  clearTimeout(idle!);
  idle = setTimeout(() => ((idle = null), clearSpares()), IDLE);
  idle!.unref();
  stalled.clear();
  fill();
}
async function fill() {
  if (filling || !idle) return;
  const pick = [...wanted].find(([x]) => !stalled.has(x) && spares.filter((s) => s.agent === x).length < SPARES);
  if (!pick) return;
  const [agent, mode] = pick;
  const a = k.agentOf(agent), how = howNow(agent), key = spareKey(agent, how, mode);
  if (!key) return void (stalled.add(agent), fill());
  filling = true;
  try {
    if (!(await k.installed(a))) return void stalled.add(agent);
    const liveMode = wanted.get(agent);
    if (liveMode === undefined || spares.filter((s) => s.agent === agent).length >= SPARES) return;
    const liveHow = howNow(agent), liveKey = spareKey(agent, liveHow, liveMode);
    if (!liveKey) return void stalled.add(agent);
    const c = k.newChat({ agent, quiet: true, cwd: os.tmpdir() });
    if (liveMode) a.applySpareMode?.(c, liveMode);
    const s = { c, agent, key: liveKey, at: Date.now() };
    spares.push(s);
    s.c.clients.add((ev) => {
      if (ev.type !== 'end' || !spares.includes(s)) return;
      spares.splice(spares.indexOf(s), 1);
      if (Date.now() - s.at < 10e3) stalled.add(agent);
      else fill();
    });
    s.c.booting = k.boot(s.c, a, liveHow);
    await s.c.booting.then(() => s.c.init).catch(() => {});
  } finally {
    filling = false;
  }
  fill();
}
function take(agent: string, how: How | null, mode?: string) {
  const m = normMode(agent, mode), key = spareKey(agent, how, m);
  if (!key || (k.agentOf(agent).how && key !== spareKey(agent, howNow(agent), m))) return null;
  const wantKey = wanted.has(agent) ? spareKey(agent, howNow(agent), wanted.get(agent)) : null;
  for (const s of spares.filter((x) => x.agent === agent)) {
    if (s.key === key && !s.c.ended) {
      spares.splice(spares.indexOf(s), 1);
      s.c.clients.clear();
      s.c.quiet = false;
      s.c.ahead = true;
      return s.c;
    }
    if (s.c.ended || s.key !== wantKey) {
      spares.splice(spares.indexOf(s), 1);
      k.stop(s.c, 'not needed');
    }
  }
  return null;
}
function clearSpares() {
  for (const s of spares.splice(0)) k.stop(s.c, 'not needed');
}
function dropSpares(agent: string) {
  for (const sp of spares.filter((x) => x.agent === agent)) spares.splice(spares.indexOf(sp), 1), k.stop(sp.c, 'not needed');
}

export { wire, keyOf, any, isSpare, spareChats, want, fill, take, clearSpares, dropSpares };
