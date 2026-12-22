import fs from 'fs';
import path from 'path';
import { subagentsDir, transcriptsDir } from './transcripts.ts';
import { changedUsage, fileSteps, reportOf, sizeOf, snapshotUsage, usageOf, usageStep } from './subfile.ts';
import { readJson } from '../base/util.ts';
import { updateOf } from './chatlog.ts';
import type { Tail } from './subfile.ts';
import type { AgentUpdate, ChatEvent } from '../../public/base/types.ts';
import type { SubUsage } from '../../public/chat/subagents.ts';

type U = Record<string, any>;
type End = 'done' | 'stopped';
const EVERY = 1000;
const META = /^agent-[\w-]+\.meta\.json$/;

interface Bg {
  id: string;
  tail: Tail;
  meta: string | null;
  usageOnly?: boolean;
  held?: boolean;
}
interface Ends {
  open: Map<string, Bg>;
  timer: ReturnType<typeof setInterval> | null;
  out: ((us: AgentUpdate[]) => void) | null;
}
interface EndChat {
  subend?: Ends;
  cwd?: string;
  sessionId?: string | null;
  ended?: boolean;
}

const of = (c: EndChat): Ends => (c.subend ||= { open: new Map(), timer: null, out: null });
const dirOf = (c: EndChat, session = c.sessionId) => (c.cwd && session ? subagentsDir(c.cwd, session) : null);
const fileOf = (meta: string) => meta.replace(/\.meta\.json$/, '.jsonl');
const mtime = (file: string) => {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};
const stepMeta = (id: string) => () => ({ sub: { parent: id } });
const usageUpdate = (id: string, usage: SubUsage): AgentUpdate => ({ sessionUpdate: 'tool_call_update', toolCallId: id, _meta: { sub: { agent: true, usage } } });
const endUpdate = (id: string, end: End, result: string, endAt: number, usage?: SubUsage | null): AgentUpdate => ({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', _meta: { sub: Object.fromEntries(Object.entries({ agent: true, end, result, endAt: endAt || undefined, usage: usage || undefined }).filter(([, v]) => v !== undefined && v !== '')) } });

function metasIn(dir: string | null) {
  if (!dir) return [];
  try {
    return fs.readdirSync(dir).filter((n) => META.test(n)).map((n) => path.join(dir, n));
  } catch {
    return [];
  }
}
function find(dirs: (string | null)[], ids: Set<string>) {
  const got = new Map<string, string>();
  for (const d of dirs) {
    for (const m of metasIn(d)) {
      const id = readJson(m, null)?.toolUseId;
      if (typeof id === 'string' && ids.has(id) && !got.has(id)) got.set(id, m);
    }
    if (got.size === ids.size) break;
  }
  return got;
}
function ended(meta: string): End | null {
  const m = readJson(meta, null);
  return m?.finished ? 'done' : m?.stoppedByUser ? 'stopped' : null;
}
function close(b: Bg, end: End): AgentUpdate {
  const file = b.meta ? fileOf(b.meta) : '';
  const usage = snapshotUsage(b.tail.usage) || (file ? usageOf(file) : null);
  return endUpdate(b.id, end, end === 'done' && file ? reportOf(file) : '', b.meta ? Math.max(mtime(b.meta), mtime(file)) : 0, usage);
}

function poll(c: EndChat) {
  const E = of(c);
  if (c.ended || !E.open.size) return halt(E);
  const want = new Set([...E.open.values()].filter((b) => !b.meta).map((b) => b.id));
  if (want.size) for (const [id, m] of find([dirOf(c)], want)) E.open.get(id)!.meta = m;
  const out: AgentUpdate[] = [];
  for (const b of [...E.open.values()]) {
    if (!b.meta) continue;
    const file = fileOf(b.meta);
    if (b.usageOnly) {
      const u = usageStep(file, b.tail);
      if (u) out.push(usageUpdate(b.id, u));
      if (ended(b.meta)) E.open.delete(b.id);
      continue;
    }
    out.push(...fileSteps(file, b.tail, stepMeta(b.id)));
    const u = changedUsage(b.tail);
    if (u) out.push(usageUpdate(b.id, u));
    const end = b.held ? null : ended(b.meta);
    if (!end) continue;
    out.push(...fileSteps(file, b.tail, stepMeta(b.id)), close(b, end));
    E.open.delete(b.id);
  }
  if (out.length) E.out?.(out);
  if (!E.open.size) halt(E);
}
function halt(E: Ends) {
  if (E.timer) clearInterval(E.timer);
  E.timer = null;
}
function watch(c: EndChat, id: string, out: (us: AgentUpdate[]) => void, opts?: { usageOnly?: boolean }) {
  const E = of(c);
  E.out = out;
  const cur = E.open.get(id);
  if (cur) {
    if (!opts?.usageOnly && cur.usageOnly) (cur.usageOnly = false), (cur.tail.at = 0);
    return;
  }
  E.open.set(id, { id, tail: { at: 0, cwd: c.cwd || '' }, meta: null, usageOnly: !!opts?.usageOnly });
  E.timer ||= setInterval(() => poll(c), EVERY);
}
function again(c: EndChat, id: string, out: (us: AgentUpdate[]) => void) {
  const E = of(c), cur = E.open.get(id);
  E.out = out;
  if (cur) return void (cur.held = true);
  const meta = find([dirOf(c)], new Set([id])).get(id) || null;
  E.open.set(id, { id, tail: { at: meta ? sizeOf(fileOf(meta)) : 0, cwd: c.cwd || '' }, meta, held: true });
  E.timer ||= setInterval(() => poll(c), EVERY);
}
function left(c: EndChat, id: string) {
  const b = c.subend?.open.get(id);
  if (b) b.held = false;
}
function finishUsage(c: EndChat, id: string, out: (us: AgentUpdate[]) => void) {
  const E = c.subend, b = E?.open.get(id);
  if (b && !b.usageOnly) return;
  const meta = b?.meta || find([dirOf(c)], new Set([id])).get(id) || null;
  if (b && E) {
    E.open.delete(id);
    if (!E.open.size) halt(E);
  }
  if (!meta) return;
  const u = b ? usageStep(fileOf(meta), b.tail) : usageOf(fileOf(meta));
  if (u) out([usageUpdate(id, u)]);
}
function stopAll(c: EndChat): AgentUpdate[] {
  const E = c.subend;
  if (!E) return [];
  halt(E);
  const out = [...E.open.values()].filter((b) => !b.usageOnly).map((b) => close(b, b.meta ? ended(b.meta) || 'stopped' : 'stopped'));
  E.open.clear();
  return out;
}

function leftover(c: EndChat, events: ChatEvent[], at = Date.now()): ChatEvent[] {
  const open = new Set<string>(), had = new Set<string>(), subs = new Set<string>(), hasUsage = new Set<string>();
  for (const ev of events) {
    const u = updateOf(ev), s = u?._meta?.sub;
    if (!s || !u?.toolCallId) continue;
    if (s.parent) had.add(u.toolCallId);
    if (!s.agent || u._meta?.workflow) continue;
    subs.add(u.toolCallId);
    if (s.usage) hasUsage.add(u.toolCallId);
    if (s.end) open.delete(u.toolCallId);
    else if (s.bg) open.add(u.toolCallId);
  }
  const needUsage = [...subs].filter((id) => !open.has(id) && !hasUsage.has(id));
  if (!open.size && !needUsage.length) return [];
  let sessions: string[] = [];
  try {
    sessions = fs.readdirSync(transcriptsDir(c.cwd || ''));
  } catch {}
  const metas = find([dirOf(c), ...sessions.filter((s) => s !== c.sessionId).map((s) => dirOf(c, s))], new Set([...open, ...needUsage]));
  const out: ChatEvent[] = [];
  for (const id of open) {
    const b: Bg = { id, tail: { at: 0, cwd: c.cwd || '' }, meta: metas.get(id) || null };
    const end = b.meta ? ended(b.meta) || 'stopped' : 'stopped', u = close(b, end), when = (u._meta as U).sub.endAt || at;
    if (b.meta) for (const s of fileSteps(fileOf(b.meta), b.tail, stepMeta(id))) if (!had.has(s.toolCallId!)) out.push({ type: 'update', update: s, at: when });
    out.push({ type: 'update', update: u, at: when });
  }
  for (const id of needUsage) {
    const meta = metas.get(id);
    if (!meta) continue;
    const u = usageOf(fileOf(meta));
    if (u) out.push({ type: 'update', update: usageUpdate(id, u), at });
  }
  return out;
}

export { watch, again, left, finishUsage, stopAll, leftover };
