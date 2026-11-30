import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { spawn } from 'child_process';
import { killTree } from '../base/proc.ts';
import { HttpError } from '../base/http.ts';
import { UE_CONFIGS as CONFIGS } from '../../public/ue/configs.ts';
import * as editor from './editor.ts';
import { editorOpen } from './editor.ts';
import { stopUht, uht } from './uht.ts';
import * as assets from './assets.ts';
import { bat, find, findToRun } from './engines.ts';
import { fakeUbt } from './host.ts';
import type { Found, Target } from './engines.ts';
import type { ChildProcessWithoutNullStreams } from 'child_process';

interface Problem {
  sev: string;
  file: string;
  line: number;
  col: number;
  code: string;
  text: string;
  n?: number;
}
interface Run {
  id: number;
  action: string;
  target: string;
  config: string;
  state: string;
  phase: string;
  started: number;
  ms: number;
  code: number | null;
  hint: string;
  lines: string[];
  dropped: number;
  problems: Problem[];
  pending: string[];
  timer: ReturnType<typeof setTimeout> | null;
  child: ChildProcessWithoutNullStreams | null;
  cancelled: boolean;
  halt: (() => void) | null;
  ended: ((run: Run) => void)[];
}
type Out = (e: Record<string, unknown>) => void;

const ACTIONS = ['build', 'rebuild', 'clean', 'generate'];
const MAX_LINES = 50000;
const MAX_PROBLEMS = 5000;
const SEND_LINES = 20000;
const CALM = 100;
const CMD_BAD = /["%^&|<>!\r\n]/;

let uhtLog = '';
const init = (dataDir: string) => void (uhtLog = path.join(dataDir, 'ue-uht-missed.log'));
let openEditor: (root: string | null, body: { uproject?: string; engine?: string; plain?: boolean }) => Promise<unknown> = async () => ({});
const onReopen = (fn: typeof openEditor) => void (openEditor = fn);

function parse(s: string): Problem | null {
  s = String(s).trim();
  let m = /^(.+?)\((\d+)(?:,(\d+))?\)\s*:\s*(fatal error|error|warning)\s*([A-Z]+\d+)?\s*:\s*(.*)$/i.exec(s);
  if (m) return { sev: /error/i.test(m[4]) ? 'error' : 'warning', file: m[1], line: +m[2], col: m[3] ? +m[3] : 0, code: m[5] || '', text: m[6] };
  m = /^([A-Za-z]:[\\/][^:]+|\/[^:]+):(\d+):(\d+):\s*(fatal error|error|warning):\s*(.*)$/.exec(s);
  if (m) return { sev: /error/.test(m[4]) ? 'error' : 'warning', file: m[1], line: +m[2], col: +m[3], code: '', text: m[5] };
  m = /^(.+?)\s*:\s*(fatal error|error|warning)\s+(LNK\d+)\s*:\s*(.*)$/i.exec(s);
  if (m) return { sev: /error/i.test(m[2]) ? 'error' : 'warning', file: '', line: 0, col: 0, code: m[3], text: /^LINK$/i.test(m[1]) ? m[4] : `${m[1]}: ${m[4]}` };
  m = /^ERROR:\s*(.*)$/.exec(s);
  if (m) return { sev: 'error', file: '', line: 0, col: 0, code: '', text: m[1] };
  return null;
}

const runs = new Map<string, Run>();
const subs = new Map<string, Set<Out>>();
const keyOf = (root: string) => path.normalize(root).toLowerCase();
const tell = (k: string, e: Record<string, unknown>) => subs.get(k)?.forEach((out) => out(e));

const counts = (run: Run) => ({ errors: run.problems.filter((p) => p.sev === 'error').length, warnings: run.problems.filter((p) => p.sev === 'warning').length });
const pub = (run: Run | undefined) => run && { id: run.id, action: run.action, target: run.target, config: run.config, state: run.state, started: run.started, ms: run.ms, code: run.code, hint: run.hint, phase: run.phase, dropped: run.dropped, ...counts(run) };

function flush(k: string, run: Run) {
  clearTimeout(run.timer!);
  run.timer = null;
  if (!run.pending.length) return;
  const lines = run.pending;
  run.pending = [];
  tell(k, { type: 'lines', id: run.id, lines });
}

function onLine(k: string, run: Run, text: string) {
  text = String(text).replace(/\x1b\[[\d;]*m/g, '');
  run.lines.push(text);
  if (run.lines.length > MAX_LINES + 5000) {
    run.lines.splice(0, 5000);
    run.dropped += 5000;
  }
  run.pending.push(text);
  const n = run.dropped + run.lines.length - 1;
  const p = parse(text);
  if (p && run.problems.length < MAX_PROBLEMS) {
    p.n = n;
    if (p.code === 'LNK1104' && /\.dll/i.test(p.text)) run.hint ||= 'dll-locked';
    run.problems.push(p);
    flush(k, run);
    tell(k, { type: 'problem', id: run.id, p });
  }
  let hint = run.hint, state = run.state;
  if (/Unable to build while Live Coding is active/i.test(text)) hint = 'livecoding';
  if (/already running, waiting for|waiting for .*(mutex|other|instance|to finish)/i.test(text)) state = 'waiting';
  else if (state === 'waiting') state = 'running';
  if (hint !== run.hint || state !== run.state) {
    Object.assign(run, { hint, state });
    flush(k, run);
    tell(k, { type: 'state', run: pub(run) });
  } else if (!run.timer) run.timer = setTimeout(() => flush(k, run), CALM);
}

const UBT_LOG = () => path.join(process.env.LOCALAPPDATA || '', 'UnrealBuildTool', 'Log.txt');
const live = (run: Run | undefined) => !!run && (run.state === 'running' || run.state === 'waiting');
const reopen = new Map<string, { root: string; body: any }>();

function argsOf(f: Found, action: string, t: Target, config: string) {
  if (action === 'generate') return ['-projectfiles', `-project=${f.path}`, '-game', fs.existsSync(path.join(f.engine!.dir, 'Engine', 'Build', 'InstalledBuild.txt')) ? '-rocket' : '-engine', '-progress'];
  return [t.name, 'Win64', config, `-Project=${f.path}`, '-WaitMutex', '-FromMsBuild', ...(action === 'rebuild' ? ['-Rebuild'] : action === 'clean' ? ['-Clean'] : [])];
}

function spawnUbt(f: Found, args: string[]) {
  const fake = fakeUbt();
  const b = bat(f.engine!.dir), bad = [b, ...args].find((a) => CMD_BAD.test(a));
  if (bad) throw new HttpError(400, `a path or name here has a character cmd would read (" % ^ & | < > !): ${bad}`);
  try {
    if (fake) return spawn(process.execPath, [fake, ...args], { cwd: path.dirname(f.path), windowsHide: true });
    const line = [`"${b}"`, ...args.map((a) => (/\s/.test(a) ? a.replace(/^(-\w+=)?(.*)$/, (_m: string, k: string, v: string) => `${k || ''}"${v}"`) : a))].join(' ');
    return spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], { cwd: path.dirname(f.path), windowsHide: true, windowsVerbatimArguments: true, env: { ...process.env, NoDefaultCurrentDirectoryInExePath: '1' } });
  } catch (e) {
    throw new HttpError(500, `the build could not start: ${(e as Error).message}`);
  }
}

const startWaiters = new Map<string, Set<(run: Run) => void>>();

function waitStart(k: string, ms = 2000): Promise<Run | undefined> {
  const cur = runs.get(k);
  if (live(cur)) return Promise.resolve(cur);
  return new Promise<Run | undefined>((res) => {
    let set = startWaiters.get(k);
    if (!set) startWaiters.set(k, (set = new Set()));
    const onRun = (run: Run) => {
      clearTimeout(timer);
      res(run);
    };
    const timer = setTimeout(() => {
      set!.delete(onRun);
      if (!set!.size && startWaiters.get(k) === set) startWaiters.delete(k);
      res(runs.get(k));
    }, ms);
    timer.unref?.();
    set.add(onRun);
  });
}

function newRun(k: string, action: string, target: string, config: string) {
  const run: Run = { id: Date.now(), action, target, config, state: 'running', phase: '', started: Date.now(), ms: 0, code: null, hint: '', lines: [], dropped: 0, problems: [], pending: [], timer: null, child: null, cancelled: false, halt: null, ended: [] };
  runs.set(k, run);
  const set = startWaiters.get(k);
  if (set) {
    startWaiters.delete(k);
    for (const fn of set) fn(run);
  }
  tell(k, { type: 'all', run: pub(run), lines: [], problems: [] });
  return run;
}

function finish(k: string, run: Run, state: string, code: number | null = null, why = '') {
  if (!live(run)) return;
  if (why) onLine(k, run, why);
  flush(k, run);
  Object.assign(run, { code, ms: Date.now() - run.started, state: run.cancelled ? 'cancelled' : state, child: null, halt: null, phase: '' });
  tell(k, { type: 'state', run: pub(run) });
  for (const fn of run.ended.splice(0)) fn(run);
}

function setPhase(k: string, run: Run, phase: string, line = '') {
  if (line) onLine(k, run, line);
  run.phase = phase;
  flush(k, run);
  tell(k, { type: 'state', run: pub(run) });
}

function pipe(k: string, run: Run, child: ChildProcessWithoutNullStreams, then: (code: number) => void) {
  run.child = child;
  for (const s of [child.stdout, child.stderr]) readline.createInterface({ input: s, crlfDelay: Infinity }).on('line', (l) => onLine(k, run, l));
  let done = false;
  const end = (code: number, why?: string) => {
    if (done) return;
    done = true;
    run.child = null;
    if (why) onLine(k, run, why);
    then(code);
  };
  child.on('error', (e) => end(-1, `the build could not start: ${e.message}`));
  child.on('close', (code) => end(code ?? -1));
}

async function start(root: string | null, { action, target, config, force, uproject, engine }: any = {}) {
  if (!root) throw new HttpError(400, 'a build runs inside a project');
  if (!ACTIONS.includes(action)) throw new HttpError(400, 'no such action');
  const k = keyOf(root), was = runs.get(k);
  if (live(was)) return { running: true, run: pub(was) };
  const f = await findToRun(root, { uproject, engine });
  if (f.why) return { why: f.why };
  const t = f.targets.find((x) => x.name === target) || (action === 'generate' ? f.targets[0] : null);
  if (!t) throw new HttpError(400, 'no such target');
  if (action !== 'generate' && !(CONFIGS as Record<string, string[]>)[t.type].includes(config)) throw new HttpError(400, 'no such configuration');
  if (!force && t.type === 'Editor' && (action === 'build' || action === 'rebuild') && (await editorOpen(f.path))) return { editor: true };
  const child = spawnUbt(f, argsOf(f, action, t, config));
  const run = newRun(k, action, t.name, action === 'generate' ? '' : config);
  pipe(k, run, child, (code) => finish(k, run, code === 0 ? 'ok' : 'failed', code));
  const again = reopen.get(k);
  if (again && t.type === 'Editor' && (action === 'build' || action === 'rebuild'))
    run.ended.push((r) => {
      if (r.state !== 'ok' || reopen.get(k) !== again) return;
      reopen.delete(k);
      openEditor(root, again.body).catch(() => {});
    });
  return { ok: true, run: pub(run) };
}

function cancel(root: string | null) {
  const k = keyOf(root || ''), run = runs.get(k);
  reopen.delete(k);
  if (!run || !live(run)) return { ok: true };
  run.cancelled = true;
  if (run.halt) run.halt();
  else killTree(run.child);
  return { ok: true };
}

function stopAll() {
  for (const run of runs.values()) if (run.child) killTree(run.child, { sync: true });
  editor.stopAll();
  stopUht();
  assets.stopAll();
}

async function headerTool(root: string | null, body: any = {}) {
  if (!root) return { state: 'off', why: 'none', last: null };
  const f = await findToRun(root, { uproject: body.uproject, engine: body.engine });
  if (!f.engine || !f.path || (f.why && f.why !== 'no-targets')) return { state: 'off', why: f.why || 'none', last: null };
  const k = keyOf(root);
  return uht({ key: k, root: path.dirname(f.path), uproject: f.path, engine: f.engine.dir, busy: () => live(runs.get(k)), parse, tell: (e) => tell(k, e), log: uhtLog }, { run: !!body.run, soon: !!body.soon });
}

function follow(root: string | null, out: Out) {
  if (!root) return null;
  const k = keyOf(root), run = runs.get(k);
  if (run) flush(k, run);
  headerTool(root).then((v) => v.state !== 'off' && out({ type: 'uht', ...v })).catch(() => {});
  out({ type: 'all', run: pub(run) || null, lines: run ? run.lines.slice(-SEND_LINES) : [], skipped: run ? run.dropped + Math.max(0, run.lines.length - SEND_LINES) : 0, problems: run ? run.problems : [] });
  if (!subs.has(k)) subs.set(k, new Set());
  subs.get(k)!.add(out);
  let stopEd: (() => void) | null = null, gone = false;
  find(root)
    .then(async (f) => {
      if (gone || !f.path || f.why === 'os') return;
      const s = await editor.watch(k, { root, path: f.path, name: f.name }, out);
      if (gone) s();
      else stopEd = s;
    })
    .catch(() => {});
  return () => {
    gone = true;
    stopEd?.();
    subs.get(k)?.delete(out);
  };
}

function waitEnd(run: Run, timeout: number) {
  if (!live(run)) return Promise.resolve(true);
  return new Promise<boolean>((res) => {
    const t = timeout > 0 ? setTimeout(() => res(false), timeout * 1000) : null;
    run.ended.push(() => {
      if (t) clearTimeout(t);
      res(true);
    });
  });
}

export type { Problem, Run, Out };
export { init, onReopen, parse, runs, keyOf, counts, pub, onLine, newRun, finish, setPhase, pipe, live, reopen, UBT_LOG, argsOf, spawnUbt, start, cancel, stopAll, headerTool, follow, waitEnd, waitStart };
