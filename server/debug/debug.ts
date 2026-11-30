import fs from 'fs';
import path from 'path';
import { HttpError } from '../base/http.ts';
import { logErr } from '../base/util.ts';
import { startDap } from './dap.ts';
import { adapterCommand, engineState } from './engine.ts';
import { hasFakeDap } from './host.ts';
import { absOf, fold, readBps, setFile, writeBps } from './store.ts';
import { ps } from '../base/ps.ts';
import { setTimeout as sleep } from 'node:timers/promises';
import { explain } from './crash.ts';
import * as bps from './bps.ts';
import type { Config, Ev, Frame, Msg, Out, Session } from './types.ts';

const sessions = new Map<string, Session>();
const subs = new Map<string, Set<Out>>();
const KEEP_OUT = 2000;
const SEND_OUT = 300;
const keyOf = (root: string) => fold(root);
export const alive = (s: Session | undefined): s is Session => !!s && s.state !== 'ended';

const send = (key: string, e: Ev) => subs.get(key)?.forEach((out) => out(e));
bps.onTell(send);


function pub(s: Session | undefined) {
  if (!s) return null;
  const { name, kind, mode, note } = s.config;
  return { name, kind, mode, note: note || '', libs: s.config.libs || [], state: s.state, started: s.started, stop: s.stop, pid: s.pid, ended: s.ended, by: s.by, steps: s.steps, data: s.data.map(({ name, expr, old, hits }) => ({ name, expr, old, hits })) };
}

interface Prep {
  name: string;
  kind: string;
  text: string;
  by: string;
  started: number;
  cancel: () => unknown;
  ended?: string;
}
const preps = new Map<string, Prep>();
const keyWaiters = new Map<string, Set<() => void>>();
const prepPub = (p: Prep) => ({ name: p.name, kind: p.kind, mode: 'launch', note: p.text, state: p.ended ? 'ended' : 'building', started: p.started, stop: null, pid: 0, ended: p.ended ? { code: null, why: p.ended } : null, by: p.by, steps: 0 });
const shown = (key: string) => {
  const p = preps.get(key);
  return p ? prepPub(p) : pub(sessions.get(key));
};
const fireKey = (key: string) => keyWaiters.get(key)?.forEach((w) => w());
const tellKey = (key: string) => {
  send(key, { type: 'state', session: shown(key) });
  fireKey(key);
};

export function prepare(root: string, info: { name: string; kind: string; text: string; by: string; cancel: () => unknown } | null, failed = '') {
  const key = keyOf(root), p = preps.get(key);
  if (info) preps.set(key, { ...info, started: Date.now() });
  else if (failed && p) p.ended = failed;
  else if (failed) preps.set(key, { name: '', kind: '', text: '', by: 'you', started: Date.now(), cancel: () => {}, ended: failed });
  else preps.delete(key);
  tellKey(key);
}

export function bpsOf(root: string) {
  const s = sessions.get(keyOf(root));
  return bps.listOf(root, alive(s) ? s : undefined);
}

export const wakeStarting = (s: Session) => {
  if (s.state === 'starting' || !s.startWaiters?.size) return;
  for (const w of [...s.startWaiters]) w();
  s.startWaiters.clear();
};

const tellState = (s: Session) => {
  send(s.key, { type: 'state', session: pub(s) });
  if (s.state === 'stopped' || s.state === 'ended') for (const w of [...s.waiters]) w();
  wakeStarting(s);
  fireKey(s.key);
};
const tellBps = (s: Session | string, root?: string) => {
  const key = typeof s === 'string' ? s : s.key, r = typeof s === 'string' ? root! : s.root;
  send(key, { type: 'bps', bps: bpsOf(r) });
};

function mapPath(s: Session, p: string) {
  if (!p) return '';
  if (fs.existsSync(p)) return path.resolve(p);
  for (const m of s.config.map || []) {
    const i = p.toLowerCase().replace(/\//g, '\\').indexOf(m.marker.toLowerCase());
    if (i < 0) continue;
    const to = path.join(m.to, p.slice(i + m.marker.length));
    if (fs.existsSync(to)) return to;
  }
  return path.resolve(p);
}
const marked = (s: Session, raw: string) => (s.config.map || []).some((m) => raw.toLowerCase().replace(/\//g, '\\').includes(m.marker.toLowerCase()));
const isLib = (s: Session, file: string, raw: string) => !!file && ((s.config.libs || []).some((d) => fold(file).startsWith(fold(d) + '/')) || marked(s, raw));

function frameOf(s: Session, f: Msg): Frame {
  if (f.source?.origin === 'Blueprint' || f.moduleId === 'Blueprint') {
    const name = String(f.name || '?'), dot = name.indexOf(' · ');
    return { id: f.id, name: name.replace(' · ', ': '), module: 'Blueprint', file: '', line: 0, col: 0, lib: false, source: false, bp: true, blueprint: dot > 0 ? name.slice(0, dot) : name, fn: dot > 0 ? name.slice(dot + 3) : '', object: String(f.source?.name || '') };
  }
  const raw = String(f.source?.path || ''), file = mapPath(s, raw);
  const name = String(f.name || '?'), bang = name.indexOf('!');
  return { id: f.id, name: bang > 0 ? name.slice(bang + 1) : name, module: bang > 0 ? name.slice(0, bang) : '', file, line: Number(f.line) || 0, col: Number(f.column) || 0, lib: !file || isLib(s, file, raw), source: !!file && fs.existsSync(file) };
}

async function fetchFrames(s: Session, threadId: number, levels = 64) {
  const r = await s.dap.req('stackTrace', { threadId, startFrame: 0, levels }, 20e3);
  return ((r.body?.stackFrames || []) as Msg[]).map((f) => frameOf(s, f));
}

function addOutput(s: Session, text: string, cat = 'console') {
  if (!text) return;
  const lines = text.replace(/\r/g, '').split('\n');
  if (lines.at(-1) === '') lines.pop();
  s.output.push(...lines);
  if (s.output.length > KEEP_OUT) s.output.splice(0, s.output.length - KEEP_OUT);
  send(s.key, { type: 'output', lines, cat });
}

async function onStopped(s: Session, body: Msg) {
  const threadId = Number(body.threadId) || s.thread;
  if (threadId) s.thread = threadId;
  const hit = ((body.hitBreakpointIds || []) as number[]).filter((n) => typeof n === 'number');
  for (const id of hit) {
    const l = s.live.get(s.ids.get(id) || '');
    if (l) l.hits++;
  }
  s.state = 'stopped';
  s.frames = [];
  s.framesOf = threadId;
  const temp = s.temp;
  if (temp) {
    s.temp = null;
    if (temp.id != null && hit.includes(temp.id)) body = { ...body, reason: 'cursor', description: 'Ran to the cursor.' };
  }
  s.stop = { reason: String(body.reason || 'pause'), text: String(body.description || body.text || ''), threadId, hit, at: Date.now(), by: s.by, where: null, mine: -1, kind: '', change: null, exception: null, nulls: [], line: '' };
  try {
    if (threadId) s.frames = await fetchFrames(s, threadId);
    if (s.stop?.reason === 'pause' && /^DbgBreakPoint/.test(s.frames[0]?.name || '') && s.frames[0]?.module === 'ntdll') {
      const r = await s.dap.req('threads', {}, 10e3);
      const list = (r.body?.threads || []) as Msg[];
      const main = list.find((t) => /^GameThread\b/.test(String(t.name))) || list.find((t) => t.id !== threadId);
      if (main && s.stop) {
        s.stop.threadId = Number(main.id);
        s.framesOf = s.stop.threadId;
        s.frames = await fetchFrames(s, s.stop.threadId);
      }
    }
  } catch {}
  if (s.stop && s.state === 'stopped') {
    const st = s.stop;
    st.where = s.frames.find((f) => f.source) || s.frames.find((f) => !f.bp) || s.frames[0] || null;
    st.mine = s.frames.findIndex((f) => f.source && !f.lib);
    if (st.reason === 'exception') await explain(s, st, kids).catch(() => {});
    const d = s.data.find((x) => x.id != null && st.hit.includes(x.id)) || (/data/i.test(st.reason) && s.data.length === 1 ? s.data[0] : undefined);
    if (d) {
      d.hits++;
      st.kind = 'data';
      const now = await s.dap.req('evaluate', { expression: d.expr || d.name, frameId: st.where?.id, context: 'watch' }, 10e3).then((r) => String(r.body?.result ?? ''), () => '');
      st.change = { name: d.expr || d.name, old: d.old, now };
      if (now) d.old = now;
    }
  }
  tellState(s);
  if (hit.length) tellBps(s);
  if (temp) await bps.sendFile(s, temp.abs).catch(() => {});
}

function end(s: Session, code: number | null, why: string) {
  if (s.state === 'ended') return;
  s.state = 'ended';
  s.stop = null;
  s.ended = { code, why };
  s.frames = [];
  tellState(s);
  tellBps(s);
  setTimeout(() => s.dap.kill(), 3000).unref();
}

function findChild(s: Session) {
  if (process.platform !== 'win32' || !s.dap.pid() || hasFakeDap()) return;
  const script = `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${s.dap.pid()}" | Where-Object { $_.Name -ne 'conhost.exe' } | Select-Object -First 1).ProcessId`;
  ps(script, { timeout: 15e3 }).then(({ out }) => {
    const pid = Number(out.trim());
    if (pid > 0 && !s.pid && s.state !== 'ended') {
      s.pid = pid;
      tellState(s);
    }
  });
}

export async function settleAttach(s: Session, timeoutMs = 2000) {
  if (s.state === 'starting') {
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        s.startWaiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      timer.unref?.();
      s.startWaiters.add(done);
    });
  }
  if (s.state !== 'stopped' || !s.stop || s.stop.reason !== 'pause' || !/attach/i.test(s.stop.text)) return;
  const was = s.stop;
  await s.dap.req('continue', { threadId: was.threadId || s.thread }, 15e3).catch(() => {});
  if (s.state === 'stopped' && s.stop === was) {
    s.state = 'running';
    s.stop = null;
    s.frames = [];
    tellState(s);
  }
}

export async function start(root: string, config: Config, by = 'you') {
  const key = keyOf(root);
  const old = sessions.get(key);
  if (alive(old)) throw new HttpError(409, `already debugging ${old.config.name}`);
  preps.delete(key);
  const eng = engineState();
  if (!eng.ready) return { why: 'engine', engine: eng };
  const { exe, args } = adapterCommand();
  const dap = startDap(exe, args, path.dirname(exe));
  const s: Session = { key, root, dap, config, state: 'starting', started: Date.now(), stop: null, pid: config.pid || 0, output: [], ended: null, ids: new Map(), live: new Map(), by, thread: 0, leaving: false, waiters: new Set(), startWaiters: new Set(), frames: [], framesOf: 0, steps: 0, temp: null, data: [], caps: {} };
  sessions.set(key, s);
  dap.on((event, body) => {
    if (event === 'stopped') onStopped(s, body);
    else if (event === 'continued') {
      if (s.state === 'ended') return;
      s.state = 'running';
      s.stop = null;
      s.frames = [];
      tellState(s);
    } else if (event === 'output') addOutput(s, String(body.output || ''), String(body.category || 'console'));
    else if (event === 'breakpoint') bps.onBreakpoint(s, body.breakpoint || {}, () => tellBps(s));
    else if (event === 'process' && body.systemProcessId) s.pid = Number(body.systemProcessId);
    else if (event === 'thread' && body.reason === 'started' && !s.thread) s.thread = Number(body.threadId) || 0;
    else if (event === 'exited') s.ended = { code: Number(body.exitCode), why: 'exited' };
    else if (event === 'terminated') end(s, s.ended?.code ?? null, s.leaving ? s.ended?.why || 'detached' : s.ended?.why || 'ended');
  });
  dap.onExit((code, why) => end(s, s.ended?.code ?? null, s.leaving ? s.ended?.why || 'detached' : why || (s.ended ? s.ended.why : `the debug adapter stopped (exit code ${code})`)));
  tellState(s);
  tellBps(s);
  const initialized = new Promise<void>((resolve) => dap.on((e) => e === 'initialized' && resolve()));
  try {
    const init = await dap.req('initialize', { clientID: 'amethyst', clientName: 'Amethyst', adapterID: 'dbgeng', linesStartAt1: true, columnsStartAt1: true, pathFormat: 'path', supportsVariableType: true, supportsRunInTerminalRequest: false, locale: 'en' }, 30e3);
    s.caps = init.body || {};
    const common = { symbolPath: config.symbolPath || [], sources: config.sources || [], sourceModules: config.sourceModules || [] };
    const go = config.mode === 'attach'
      ? dap.req('attach', { processId: config.pid, ...common }, 300e3)
      : dap.req('launch', { program: config.program, args: config.args || [], cwd: config.cwd || path.dirname(config.program || root), stopAtEntry: false, ...common }, 300e3);
    go.catch(() => {});
    let readyTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        initialized,
        go.then(() => initialized),
        new Promise((_, no) => {
          readyTimer = setTimeout(() => no(new Error('the debug adapter did not get ready in 2 minutes')), 120e3);
          readyTimer.unref();
        }),
      ]);
    } finally {
      if (readyTimer) clearTimeout(readyTimer);
    }
    await bps.sendAll(s);
    await dap.req('setExceptionBreakpoints', { filters: config.exceptions || [] }).catch((e) => {
      logErr('debug.setExceptionBreakpoints', e);
      addOutput(s, `debugger: could not set exception breakpoints: ${(e as Error).message}`, 'stderr');
    });
    await dap.req('configurationDone', {}, 30e3);
    await go;
    if (config.mode === 'attach') await settleAttach(s);
    else if (!s.pid) findChild(s);
    if (s.state === 'starting') {
      s.state = 'running';
      tellState(s);
    }
    tellBps(s);
    return { ok: true, session: pub(s) };
  } catch (e) {
    const why = (e as Error).message;
    addOutput(s, `debugger: ${why}`, 'stderr');
    end(s, null, why);
    try {
      dap.kill();
    } catch {}
    throw new HttpError(500, why);
  }
}

function need(root: string | null): Session {
  const s = root ? sessions.get(keyOf(root)) : undefined;
  if (!alive(s)) throw new HttpError(409, 'not debugging');
  return s;
}
const needStopped = (root: string | null) => {
  const s = need(root);
  if (s.state !== 'stopped') throw new HttpError(409, s.state === 'running' ? 'the program is running: pause it first' : `the debugger is ${s.state}`);
  return s;
};

async function resume(root: string | null, how: string, by: string) {
  const s = needStopped(root);
  const cmd = ({ continue: 'continue', over: 'next', into: 'stepIn', out: 'stepOut' } as Record<string, string>)[how];
  if (!cmd) throw new HttpError(400, 'step how? over, into or out');
  s.by = by;
  if (cmd !== 'continue') s.steps++;
  const was = s.stop!;
  await s.dap.req(cmd, { threadId: was.threadId || s.thread }, 30e3);
  if (s.state === 'stopped' && s.stop === was) {
    s.state = 'running';
    s.stop = null;
    s.frames = [];
    tellState(s);
  }
  return { ok: true };
}

async function sendData(s: Session) {
  const r = await s.dap.req('setDataBreakpoints', { breakpoints: s.data.map((d) => ({ dataId: d.dataId, accessType: 'write' })) }, 15e3);
  const got = (r.body?.breakpoints || []) as Msg[];
  s.data.forEach((d, i) => (d.id = typeof got[i]?.id === 'number' ? got[i].id : null));
  const bad = got.findIndex((g) => g && g.verified === false);
  if (bad >= 0) {
    const why = String(got[bad].message || "the processor couldn't watch it");
    s.data.splice(bad, 1);
    await s.dap.req('setDataBreakpoints', { breakpoints: s.data.map((d) => ({ dataId: d.dataId, accessType: 'write' })) }, 15e3).catch(() => {});
    throw new HttpError(400, why);
  }
}

async function watchpoint(root: string | null, { ref, name, expr, value, remove }: Msg) {
  const s = need(root);
  if (remove != null) {
    s.data = s.data.filter((d) => d.name !== String(remove) && d.expr !== String(remove));
    await sendData(s);
    tellState(s);
    return { data: pub(s)!.data };
  }
  if (s.state !== 'stopped') throw new HttpError(409, 'it has to be stopped to pick a variable');
  if (s.data.length >= 4) throw new HttpError(409, 'the processor can watch 4 places at once: remove one first');
  const info = await s.dap.req('dataBreakpointInfo', { variablesReference: Number(ref) || undefined, name: String(name || expr || '') }, 15e3);
  const dataId = info.body?.dataId;
  if (!dataId) throw new HttpError(400, String(info.body?.description || `can't watch ${name}`));
  if (s.data.some((d) => d.dataId === dataId)) return { data: pub(s)!.data };
  s.data.push({ dataId: String(dataId), name: String(name || expr), expr: String(expr || name || ''), old: String(value ?? ''), id: null, hits: 0 });
  await sendData(s);
  tellState(s);
  return { data: pub(s)!.data };
}

async function runTo(root: string | null, { file, line, by }: Msg) {
  const s = needStopped(root);
  const n = Math.floor(Number(line));
  if (typeof file !== 'string' || !file || !(n >= 1)) throw new HttpError(400, 'run to where? give file and line');
  s.temp = { abs: absOf(s.root, file), line: n };
  await bps.sendFile(s, s.temp.abs);
  return resume(root, 'continue', by === 'agent' ? 'agent' : 'you');
}

async function gotoLine(root: string | null, { file, line, by }: Msg) {
  const s = needStopped(root);
  const n = Math.floor(Number(line));
  if (typeof file !== 'string' || !file || !(n >= 1)) throw new HttpError(400, 'move to where? give file and line');
  if (!s.caps.supportsGotoTargetsRequest) return { error: "This debugger can't set the next statement." };
  const abs = absOf(s.root, file), threadId = s.stop!.threadId || s.thread;
  let target: Msg;
  try {
    const r = await s.dap.req('gotoTargets', { source: { path: abs, name: path.basename(abs) }, line: n, threadId }, 15e3);
    target = r.body?.targets?.[0];
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (!target) return { error: `No code on line ${n}.` };
  s.by = by === 'agent' ? 'agent' : 'you';
  const was = s.stop;
  let done = () => {};
  const moved = new Promise<void>((resolve) => {
    const t = setTimeout(() => done(), 10e3);
    done = () => (clearTimeout(t), s.waiters.delete(check), resolve());
    const check = () => (s.stop !== was || s.state === 'ended') && done();
    s.waiters.add(check);
  });
  try {
    await s.dap.req('goto', { threadId, targetId: target.id }, 15e3);
  } catch (e) {
    done();
    return { error: (e as Error).message };
  }
  await moved;
  return { ok: true, line: Number(target.line) || n };
}

async function pause(root: string | null, by: string) {
  const s = need(root);
  if (s.state === 'stopped') return { ok: true, already: true };
  if (s.state !== 'running') throw new HttpError(409, `the debugger is ${s.state}`);
  s.by = by;
  let t = s.thread;
  if (!t) {
    const r = await s.dap.req('threads', {}, 10e3).catch(() => null);
    t = r?.body?.threads?.[0]?.id || 0;
  }
  await s.dap.req('pause', { threadId: t }, 15e3);
  return { ok: true };
}

async function leave(root: string | null, endIt = false) {
  const p = root ? preps.get(keyOf(root)) : undefined;
  if (p && !p.ended) {
    await p.cancel();
    return { ok: true, cancelled: true };
  }
  const s = root ? sessions.get(keyOf(root)) : undefined;
  if (!alive(s)) return { ok: true, already: true };
  s.leaving = true;
  s.ended = { code: null, why: endIt ? 'ended' : 'detached' };
  await s.dap.req('disconnect', { terminateDebuggee: endIt, restart: false }, endIt ? 15e3 : 8e3).catch(() => {});
  end(s, null, endIt ? 'ended' : 'detached');
  return { ok: true };
}

export async function detachAll(ms = 2000) {
  const live = [...sessions.values()].filter(alive);
  if (!live.length) return;
  await Promise.race([Promise.all(live.map((s) => leave(s.root).catch(() => {}))), sleep(ms)]);
  for (const s of live) s.dap.kill();
}

async function threads(root: string | null) {
  const s = needStopped(root);
  const r = await s.dap.req('threads', {}, 15e3);
  return { threads: ((r.body?.threads || []) as Msg[]).map((t) => ({ id: t.id, name: String(t.name || `Thread ${t.id}`) })), current: s.stop?.threadId || s.thread };
}

async function stack(root: string | null, { threadId, levels }: Msg) {
  const s = needStopped(root);
  const t = Number(threadId) || s.stop!.threadId;
  if (t === s.framesOf && s.frames.length && !levels) return { threadId: t, frames: s.frames };
  const frames = await fetchFrames(s, t, Math.min(Number(levels) || 64, 400));
  if (t === s.stop!.threadId) {
    s.frames = frames;
    s.framesOf = t;
  }
  return { threadId: t, frames };
}

const varOf = (v: Msg) => ({ name: String(v.name), value: String(v.value ?? ''), type: String(v.type || ''), ref: Number(v.variablesReference) || 0, expr: String(v.evaluateName || ''), kids: Number(v.namedVariables || v.indexedVariables || 0) });

async function kids(s: Session, ref: number) {
  const r = await s.dap.req('variables', { variablesReference: ref }, 30e3);
  return ((r.body?.variables || []) as Msg[]).map(varOf);
}

async function grow(s: Session, list: ReturnType<typeof varOf>[], depth: number, budget: { n: number }): Promise<any[]> {
  const out = [];
  for (const v of list) {
    if (depth > 0 && v.ref && budget.n > 0 && v.name !== '[Raw View]') {
      const k = await kids(s, v.ref).catch(() => []);
      budget.n -= k.length;
      out.push({ ...v, children: await grow(s, k, depth - 1, budget) });
    } else out.push(v);
  }
  return out;
}

async function scopes(root: string | null, { frameId, depth }: Msg, cheap = false) {
  const s = needStopped(root);
  const id = Number(frameId) || s.stop!.where?.id || s.frames[0]?.id;
  if (!id) throw new HttpError(400, 'which frame?');
  const r = await s.dap.req('scopes', { frameId: id }, 60e3);
  const list = ((r.body?.scopes || []) as Msg[]).map((x) => ({ name: String(x.name), ref: Number(x.variablesReference) || 0, expensive: !!x.expensive })).filter((x) => !cheap || !x.expensive);
  const d = Math.max(0, Math.min(Number(depth) || 0, 4));
  if (!d) return { frameId: id, scopes: list };
  const budget = { n: 600 };
  const out = [];
  for (const sc of list) out.push({ ...sc, vars: await grow(s, await kids(s, sc.ref).catch(() => []), d - 1, budget) });
  return { frameId: id, scopes: out };
}

async function frameAt(root: string | null, n: unknown) {
  if (n == null || n === '') return 0;
  const i = Math.floor(Number(n));
  const { frames } = await stack(root, {});
  if (!(i >= 0) || i >= frames.length) throw new HttpError(400, `no frame #${n}: the stack has #0–#${frames.length - 1} (debug stack)`);
  return frames[i].id;
}

async function vars(root: string | null, { ref, depth }: Msg) {
  const s = needStopped(root);
  const n = Number(ref);
  if (!n) throw new HttpError(400, 'which variables? give ref');
  const d = Math.max(0, Math.min(Number(depth) || 0, 4));
  const list = await kids(s, n);
  return { vars: d ? await grow(s, list, d, { n: 600 }) : list };
}

async function evaluate(root: string | null, { expr, frameId, context }: Msg) {
  const s = needStopped(root);
  const e = String(expr || '').trim();
  if (!e) throw new HttpError(400, 'evaluate what?');
  const ctx = ['watch', 'hover', 'repl', 'clipboard'].includes(context) ? context : 'watch';
  const id = Number(frameId) || s.stop!.where?.id || s.frames[0]?.id;
  try {
    const r = await s.dap.req('evaluate', { expression: e.slice(0, 4000), frameId: id, context: ctx }, ctx === 'repl' ? 60e3 : 20e3);
    return { ok: true, value: String(r.body?.result ?? ''), type: String(r.body?.type || ''), ref: Number(r.body?.variablesReference) || 0 };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

async function setValue(root: string | null, { ref, name, value }: Msg) {
  const s = needStopped(root);
  const r = await s.dap.req('setVariable', { variablesReference: Number(ref), name: String(name), value: String(value) }, 20e3);
  return { value: String(r.body?.value ?? ''), type: String(r.body?.type || '') };
}

function wait(root: string | null, { ms }: Msg) {
  if (!root) return Promise.resolve({ session: null, timedOut: false });
  const key = keyOf(root);
  const settled = () => {
    const st = shown(key);
    return !st || st.state === 'stopped' || st.state === 'ended';
  };
  if (settled()) return Promise.resolve({ session: shown(key), timedOut: false });
  const limit = Math.max(100, Math.min(Number(ms) || 30e3, 900e3));
  return new Promise((resolve) => {
    if (!keyWaiters.has(key)) keyWaiters.set(key, new Set());
    const done = (timedOut: boolean) => {
      clearTimeout(t);
      keyWaiters.get(key)?.delete(fire);
      resolve({ session: shown(key), timedOut });
    };
    const fire = () => settled() && done(false);
    const t = setTimeout(() => done(true), limit);
    keyWaiters.get(key)!.add(fire);
  });
}

async function breakpoints(root: string | null, { file, lines, add, remove, by, clear }: Msg) {
  if (!root) throw new HttpError(400, 'no project');
  const who = by === 'agent' ? 'agent' : 'you';
  const s = sessions.get(keyOf(root));
  const touched = new Set<string>();
  if (clear) {
    for (const b of readBps(root)) touched.add(absOf(root, b.file));
    await writeBps(root, []);
  }
  if (typeof file === 'string' && file) {
    const abs = absOf(root, file);
    const now = readBps(root).filter((b) => fold(absOf(root, b.file)) === fold(abs));
    let next: { line: number; cond?: string; off?: boolean; by?: string }[] | null = null;
    if (Array.isArray(lines)) next = lines.map((l: any) => (typeof l === 'number' ? { line: l } : { line: Number(l?.line), cond: l?.cond, off: !!l?.off, by: l?.by }));
    else if (add || remove) {
      next = now.map((b) => ({ line: b.line, cond: b.cond, off: b.off, by: b.by }));
      if (remove) next = next.filter((b) => b.line !== Number(remove));
      if (add) next = [...next.filter((b) => b.line !== Number(add.line ?? add)), { line: Number(add.line ?? add), cond: add.cond, off: !!add.off, by: who }];
    }
    if (next) {
      await setFile(root, abs, next.filter((l) => l.line >= 1), who);
      touched.add(abs);
    }
  }
  if (alive(s)) for (const abs of touched) await bps.sendFile(s, abs);
  const out = bpsOf(root);
  send(keyOf(root), { type: 'bps', bps: out });
  return { bps: out };
}

function follow(root: string | null, out: Out) {
  if (!root) return null;
  const key = keyOf(root), s = sessions.get(key);
  out({ type: 'all', session: shown(key), bps: bpsOf(root), output: s ? s.output.slice(-SEND_OUT) : [], engine: engineState() });
  if (!subs.has(key)) subs.set(key, new Set());
  subs.get(key)!.add(out);
  return () => subs.get(key)?.delete(out);
}

export const engineMissing = () => {
  const e = engineState();
  return e.ready ? null : (e as unknown as Record<string, unknown>);
};
export const debugging = (root: string) => alive(sessions.get(keyOf(root))) || (preps.has(keyOf(root)) && !preps.get(keyOf(root))!.ended);
export const sessionOf = (root: string) => shown(keyOf(root));
export const sessionAt = (root: string) => sessions.get(keyOf(root));
export const inUse = () => [...sessions.values()].find(alive);
export const tellAll = (e: Ev) => {
  for (const [key] of subs) send(key, e);
};

export { follow, need, resume, watchpoint, runTo, gotoLine, pause, leave, threads, stack, frameAt, scopes, vars, evaluate, setValue, wait, breakpoints };
