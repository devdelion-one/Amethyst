import os from 'os';
import type { Chat, Core, How } from './chat.ts';

const SPARES = 1, IDLE = 15 * 60e3;
let k: Core;
const spares: { c: Chat; agent: string; key: string; at: number }[] = [];
const wanted = new Set<string>(['claude']);
let idle: NodeJS.Timeout | null = null, filling = false;
const stalled = new Set<string>();
const wire = (kit: Core) => void (k = kit);
const keyOf = (how: How) => JSON.stringify({ ...how, cfg: { ...how.cfg, ams: undefined } });
const spareKey = (agent: string, how: How | null) => k.agentOf(agent)?.spareKey(how) ?? null;
const howNow = (agent: string) => k.agentOf(agent).how?.(1) || null;
const any = () => spares.length > 0;
const isSpare = (c: Chat) => spares.some((x) => x.c === c);
const spareChats = () => spares.map((s) => s.c);
function want(agent?: string) {
  if (agent && spareKey(agent, howNow(agent))) wanted.add(agent);
  clearTimeout(idle!);
  idle = setTimeout(() => ((idle = null), clearSpares()), IDLE);
  idle!.unref();
  stalled.clear();
  fill();
}
async function fill() {
  if (filling || !idle) return;
  const agent = [...wanted].find((x) => !stalled.has(x) && spares.filter((s) => s.agent === x).length < SPARES);
  if (!agent) return;
  const a = k.agentOf(agent), how = howNow(agent), key = spareKey(agent, how);
  if (!key) return void (stalled.add(agent), fill());
  filling = true;
  try {
    if (!(await k.installed(a))) return void stalled.add(agent);
    const s = { c: k.newChat({ agent, quiet: true, cwd: os.tmpdir() }), agent, key, at: Date.now() };
    spares.push(s);
    s.c.clients.add((ev) => {
      if (ev.type !== 'end' || !spares.includes(s)) return;
      spares.splice(spares.indexOf(s), 1);
      if (Date.now() - s.at < 10e3) stalled.add(agent);
      else fill();
    });
    s.c.booting = k.boot(s.c, a, how);
    await s.c.booting.then(() => s.c.init).catch(() => {});
  } finally {
    filling = false;
  }
  fill();
}
function take(agent: string, how: How | null) {
  const key = spareKey(agent, how);
  if (!key || (k.agentOf(agent).how && key !== spareKey(agent, howNow(agent)))) return null;
  for (const s of spares.filter((x) => x.agent === agent)) {
    spares.splice(spares.indexOf(s), 1);
    if (s.key === key && !s.c.ended) {
      s.c.clients.clear();
      s.c.quiet = false;
      s.c.ahead = true;
      return s.c;
    }
    k.stop(s.c, 'not needed');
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
