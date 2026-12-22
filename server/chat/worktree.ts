import path from 'path';
import { atWork } from './behind.ts';
import * as live from '../base/live.ts';
import * as review from './review.ts';
import { makeWorktree, removeWorktree } from '../base/worktrees.ts';
import type { StartFrom } from '../base/worktrees.ts';
import { overlaps, samePath, within } from '../base/paths.ts';
import { HttpError } from '../base/http.ts';
import type { Chat, Core } from './chat.ts';

let k: Core;
const wire = (kit: Core) => void (k = kit);
async function intoWorktree(c: Chat, start: StartFrom = {}) {
  const root = c.cwd;
  const step = (s: 'making' | 'starting') => (k.emit(c, { type: 'wtstep', step: s }, { pass: true }), live.set(c.id, { step: s }));
  step('making');
  let wt;
  try {
    wt = { ...(await makeWorktree(root, c.id, start)), root };
  } catch (e) {
    live.set(c.id, { step: '' });
    throw e;
  }
  step('starting');
  const old = { cwd: c.cwd, sessionId: c.sessionId }, was = k.setNow(c);
  c.cwd = wt.cwd;
  c.wt = wt;
  const a = k.agentOf(c.agent);
  try {
    if (a.protocol === 'codex') {
      const r = await k.rpc(c, 'thread/start', { cwd: c.cwd });
      if (!r?.thread?.id) throw new HttpError(502, 'Codex did not return a thread ID.');
      c.sessionId = r.thread.id;
    } else {
      let s = await k.rpc(c, 'session/new', { cwd: c.cwd, mcpServers: await k.mcpFor(c), _meta: k.sessionMeta(c) });
      c.sessionId = s.sessionId;
      a.opened?.(c, s, false);
      s = await k.setAsBefore(c, s, was);
      if (s?.configOptions) k.emit(c, { type: 'update', update: { sessionUpdate: 'config_option_update', configOptions: k.optionsOf(c, s.configOptions) } });
    }
  } catch (e: any) {
    Object.assign(c, old, { wt: null });
    live.set(c.id, { step: '' });
    await removeWorktree(root, wt.path).catch(() => {});
    throw new HttpError(502, `${a.name} couldn't start in the worktree: ${k.whyOf(e)}`);
  }
  live.set(c.id, { session: c.sessionId, wt: wt.path, wtBranch: wt.branch || null, step: '' });
  k.emit(c, { type: 'worktree', wt });
}
async function touchedIn(dir: string) {
  const d = path.resolve(dir);
  const out: { id: string; title: string; working: boolean; files: string[] }[] = [];
  for (const c of k.chats()) {
    if (c.ended) continue;
    const abs = await review.touched(c).catch(() => null);
    const files = (abs || []).filter((p) => within(p, d) && !samePath(p, d)).map((p) => path.relative(d, p).replace(/\\/g, '/'));
    const mine = !c.wt?.path && overlaps(c.cwd, d);
    if (!files.length && !(mine && atWork(c))) continue;
    out.push({ id: c.id, title: (live.get(c.id) as { title?: string } | undefined)?.title || '', working: mine && atWork(c), files });
  }
  return out;
}
async function napIn(dir: string) {
  const d = path.resolve(dir);
  const inside = (p: string) => !!p && within(p, d);
  const waits: Promise<unknown>[] = [];
  for (const c of k.chats()) {
    if (c.ended || c.asleep || !inside(c.cwd)) continue;
    const p = c.proc;
    if (p && p.exitCode == null) {
      waits.push(new Promise<void>((ok) => {
        const done = () => {
          clearTimeout(timer);
          p.off('exit', done);
          ok();
        };
        const timer = setTimeout(done, 5000);
        timer.unref?.();
        p.once('exit', done);
      }));
    }
    c.hydrated = true;
    k.nap(c);
  }
  await Promise.all(waits);
}

export { wire, intoWorktree, touchedIn, napIn };
