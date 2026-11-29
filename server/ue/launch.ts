import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { HttpError } from '../base/http.ts';
import { unBom } from '../base/util.ts';
import { UE_CONFIGS as CONFIGS } from '../../public/ue/configs.ts';
import * as link from './link.ts';
import * as lcGuard from './guard.ts';
import * as editor from './editor.ts';
import { editorOpen } from './editor.ts';
import { debugConfig, exeOf } from './debug.ts';
import * as gate from '../base/runs.ts';
import type { Config } from './debug.ts';
import { askOk, editorTarget, find, findToRun, refuse, sayWhy } from './engines.ts';
import { cancel, keyOf, live, runs, start, UBT_LOG } from './runs.ts';
import { setTimeout as sleep } from 'node:timers/promises';

const LOG_TAIL = 2 * 1024 * 1024;

type Prep = { name: string; kind: string; text: string; by: string; cancel: () => unknown };
type Who = { agent: boolean; chat: string; root: string | null; outside: boolean };
type Debugger = {
  start: (root: string, config: Config, by: string) => Promise<Record<string, unknown>>;
  debugging: (root: string) => boolean;
  sessionOf: (root: string) => unknown;
  ready: () => Record<string, unknown> | null;
  prepare: (root: string, info: Prep | null, failed?: string) => void;
  who: (body: Record<string, unknown>, root: string | null) => Who;
  allow: (w: Who, what: string) => void;
};
let debug: Debugger = { start: async () => ({ why: 'no-debugger' }), debugging: () => false, sessionOf: () => null, ready: () => null, prepare: () => {}, who: (_b, root) => ({ agent: false, chat: '', root, outside: false }), allow: () => {} };
const init = (d?: Debugger) => {
  if (d) debug = d;
};

const linkArgs = () => ['-EnablePlugins=PythonScriptPlugin', `-ini:Engine:[/Script/PythonScriptPlugin.PythonScriptPluginSettings]:+StartupScripts=${link.launch().script}`];

async function openEditor(root: string | null, body: { uproject?: string; engine?: string; plain?: boolean }) {
  const f = await findToRun(root, body);
  if (f.why && f.why !== 'no-targets') return { why: f.why };
  if (await editorOpen(f.path)) return { open: true };
  const exe = path.join(f.engine!.dir, 'Engine', 'Binaries', 'Win64', 'UnrealEditor.exe');
  const args = [f.path, ...(body.plain ? [] : linkArgs())];
  const env = body.plain ? process.env : { ...process.env, AMETHYST_UE_LINK: link.launch().file };
  const k = keyOf(root!);
  const ready = (pid: number) => lcGuard.rebase(k, path.dirname(f.path), pid).then(() => (editor.opened(k, pid), editor.recheck(k))).catch(() => {});
  if (process.env.MIND_FAKE_EXPLORER) {
    await fs.promises.appendFile(process.env.MIND_FAKE_EXPLORER, `ue-editor:${f.path}\n${JSON.stringify({ exe, args, link: body.plain ? '' : env.AMETHYST_UE_LINK })}\n`);
    await ready(editor.fakePid());
    return { ok: true, linked: !body.plain };
  }
  if (!fs.existsSync(exe)) throw new HttpError(404, `no UnrealEditor.exe in ${path.dirname(exe)}`);
  const p = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false, env });
  p.on('error', () => {});
  p.unref();
  await ready(p.pid || 0);
  return { ok: true, linked: !body.plain };
}

async function startDebug(root: string | null, body: any = {}) {
  const f = await findToRun(root, body);
  if (!root || !f.engine || (f.why && f.why !== 'no-targets')) return { why: f.why || 'none', ...(['unlisted', 'unconfirmed'].includes(f.why || '') ? { detail: sayWhy(f) } : {}) };
  if (debug.debugging(root)) return { why: 'debugging', session: debug.sessionOf(root) };
  let mode: 'editor' | 'game' | 'attach' = body.mode === 'game' ? 'game' : body.mode === 'attach' ? 'attach' : 'editor';
  const t = editorTarget(f, body.target);
  if (!t) return { why: 'no-editor-target' };
  const config = (CONFIGS as Record<string, string[]>)[t.type].includes(body.config) ? body.config : 'DebugGame';
  let pid = 0, running = '';
  if (mode !== 'game') {
    const p = await editor.editorProc(f.path);
    if (p.open) {
      if (body.agent === true && body.pid && Number(body.pid) !== p.pid) return { why: 'not-yours', detail: `an agent attaches only to this project's own Unreal Editor (pid ${p.pid}), not to process ${body.pid}` };
      mode = 'attach';
      pid = Number(body.pid) || p.pid;
      running = await exeOf(pid);
    } else if (mode === 'attach') return { why: 'no-editor', detail: `Unreal Editor isn't running ${f.name}` };
  }
  const by = body.by === 'agent' ? 'agent' : 'you', engine = f.engine;
  const missing = debug.ready();
  if (missing) return { why: 'engine', engine: missing };
  const go = async () => {
    const r = await debugConfig({ engineDir: engine.dir, uproject: f.path, name: f.name, target: t, config, mode, pid, running });
    if (!r.config) return { why: r.why, detail: r.detail || '', target: t.name, config };
    r.config.exceptions = [...(body.ensure === false ? [] : ['ensure']), ...(body.cpp === true ? ['cpp'] : [])];
    const out = await debug.start(root, r.config, by);
    return { ...out, why: out.why || null, attached: mode === 'attach', target: t.name, config };
  };
  if (mode === 'attach' || body.build === false) return go();
  const b = await start(root, { action: 'build', target: t.name, config, uproject: body.uproject, engine: body.engine });
  if (b.why) return { why: b.why };
  const run = runs.get(keyOf(root));
  if (!run || !live(run)) return go();
  const name = `${f.name} · ${mode === 'game' ? 'game' : 'Unreal Editor'}`;
  debug.prepare(root, { name, kind: mode, text: `building ${t.name} ${config}`, by, cancel: () => cancel(root) });
  run.ended.push((done) => {
    if (done.state !== 'ok') {
      const errors = done.problems.filter((x) => x.sev === 'error').length;
      return debug.prepare(root, null, done.state === 'cancelled' || run.cancelled ? 'the build was cancelled' : `the build failed${errors ? `: ${errors} error${errors === 1 ? '' : 's'}, in the build window` : ''}`);
    }
    go()
      .then((r) => r.why && r.why !== 'debugging' && debug.prepare(root, null, String((r as { detail?: string }).detail || r.why)))
      .catch((e) => debug.prepare(root, null, (e as Error).message));
  });
  return { ok: true, building: true, target: t.name, config, attached: false };
}

const START_WHY: Record<string, string> = {
  engine: "the debugger isn't downloaded: the user downloads it in Settings → Unreal → debugger (about 17 MB, with Microsoft's licence to accept)",
  'no-editor-target': 'this project has no Editor target (Source/<Name>Editor.Target.cs)',
  'no-editor': "Unreal Editor isn't running this project: debug start without --attach starts it",
  os: 'debugging Unreal is on Windows only for now',
  none: 'this project has no .uproject',
};
function sayStart(r: Record<string, any>, mode: string) {
  if (r.why === 'debugging') return 'already debugging: debug status says where it is; debug stop first to start again';
  if (r.why) return `${r.detail || START_WHY[r.why] || r.why}${r.why === 'not-built' ? `: build ${r.target} ${r.config} first (or debug start without --no-build)` : ''}`;
  const what = mode === 'game' ? 'the game (Unreal Editor with -game)' : 'Unreal Editor';
  if (r.building) return `building ${r.target} ${r.config}, then ${what} starts under the debugger. debug wait returns when it stops at a breakpoint, or says why it didn't start.`;
  if (r.attached) return `attached to the open Unreal Editor (it runs on). debug wait returns at the next stop.`;
  return `started ${what} under the debugger (${r.target} ${r.config}). debug wait returns at the first stop.`;
}

async function play(root: string | null, body: any = {}) {
  const f = await find(root, body);
  if (!f.path || f.why === 'os') return { why: f.why || 'none' };
  const dir = path.dirname(f.path);
  if (!(await link.state(dir)).linked) return { why: (await editorOpen(f.path)) ? 'unlinked' : 'closed' };
  await (body.stop ? link.stop(dir) : link.play(dir));
  for (let i = 0; i < 20; i++) {
    const on = await link.isPlaying(dir).catch(() => !body.stop);
    if (on === !body.stop) return { ok: true, playing: on };
    await sleep(250);
  }
  return { ok: true, playing: await link.isPlaying(dir).catch(() => false) };
}

async function readLog(root: string | null, { which, uproject, engine, category, verbosity, since, lines, rows }: any = {}) {
  let file: string;
  if (which === 'ubt') file = UBT_LOG();
  else if (which === 'editor') {
    const f = await find(root, { uproject, engine });
    if (!f.path) return { why: f.why || 'none' };
    if (rows || category || verbosity || since || lines) return editor.readRows({ root: root!, path: f.path, name: f.name }, { category, verbosity, since: Number(since) || 0, lines: Number(lines) || 0 });
    file = editor.logFile(f);
  } else throw new HttpError(400, 'which log?');
  let fh;
  try {
    fh = await fs.promises.open(file, 'r');
  } catch {
    return { path: file, missing: true };
  }
  try {
    const { size, mtimeMs } = await fh.stat();
    const from = Math.max(0, size - LOG_TAIL), buf = Buffer.alloc(size - from);
    await fh.read(buf, 0, buf.length, from);
    return { path: file, text: unBom(buf.toString('utf8')), cut: from > 0, mtime: mtimeMs };
  } finally {
    await fh.close();
  }
}

async function debugRoute(body: any, root: string | null) {
    const w = debug.who(body || {}, root);
    debug.allow(w, 'Starting the debugger');
    const mode = body?.mode || (body?.attach === true ? 'attach' : body?.game === true ? 'game' : 'editor');
    if (w.outside || !gate.free(body)) {
      const pre = await findToRun(w.root, body || {});
      const f = await askOk(w.root, body || {}, pre, `Allow debugging ${pre.name || 'this project'}?`);
      if (f.why === 'refused' || f.why === 'unconfirmed' || f.why?.startsWith('run-')) refuse(f);
    }
    const r: Record<string, any> = await startDebug(w.root, { ...(body || {}), mode, by: w.agent ? 'agent' : 'you', agent: w.agent });
    if (!w.outside) return r;
    const text = sayStart(r, mode);
    if (r.why) throw new HttpError(r.why === 'debugging' ? 409 : 400, text);
    return { ...r, text };
}

export type { Debugger };
export { init, openEditor, startDebug, debugRoute, play, readLog };
