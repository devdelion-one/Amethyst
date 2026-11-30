import fs from 'fs';
import path from 'path';
import { killTree } from '../base/proc.ts';
import { HttpError } from '../base/http.ts';
import { isEnoent, logErr } from '../base/util.ts';
import { UE_CONFIGS as CONFIGS } from '../../public/ue/configs.ts';
import * as link from './link.ts';
import * as lcGuard from './guard.ts';
import * as editor from './editor.ts';
import { editorOpen } from './editor.ts';
import { editorTarget, find, findToRun } from './engines.ts';
import { argsOf, finish, keyOf, live, newRun, onLine, parse, pipe, pub, reopen, runs, setPhase, spawnUbt, UBT_LOG } from './runs.ts';
import type { Run } from './runs.ts';
import { openEditor } from './launch.ts';
import { hasFakeEditor } from './host.ts';
import type { ChildProcessWithoutNullStreams } from 'child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const LC_END: [RegExp, string, string][] = [
  [/^Live coding succeeded, no code changes detected/, 'ok', 'nochanges'],
  [/^Live coding succeeded, data type changes/, 'ok', 'restart'],
  [/^Live coding succeeded/, 'ok', ''],
  [/^Live coding failed/, 'failed', ''],
  [/^Live coding canceled/, 'cancelled', ''],
  [/^Unable to start live coding session/, 'failed', ''],
];

async function ubtProblems(k: string, run: Run, since: number) {
  try {
    const st = await fs.promises.stat(UBT_LOG());
    if (st.mtimeMs < since - 2000) return;
    const text = await fs.promises.readFile(UBT_LOG(), 'utf8');
    for (const l of text.split(/\r?\n/)) if (parse(l) || /^Result: /.test(l)) onLine(k, run, l);
  } catch {}
}

async function liveCoding(root: string | null, body: any = {}) {
  if (!root) throw new HttpError(400, 'Live Coding runs inside a project');
  const k = keyOf(root), was = runs.get(k);
  if (live(was)) return { running: true, run: pub(was) };
  const f = await find(root, body);
  if (f.why) return { why: f.why };
  const dir = path.dirname(f.path);
  if (!(await link.state(dir)).linked) return { why: (await editorOpen(f.path)) ? 'unlinked' : 'closed' };
  if (!body.anyway) {
    const proc = await editor.editorProc(f.path);
    await lcGuard.ensure(k, dir, proc.started, proc.pid);
    const risks = await lcGuard.risks(k, dir);
    if (risks.length) return { refused: 'restart', files: risks };
  }
  const file = editor.logFile(f), since = Date.now();
  let off = await fs.promises.stat(file).then((s) => s.size, () => 0);
  const run = newRun(k, 'livecoding', editorTarget(f)?.name || f.name, '');
  onLine(k, run, `Live Coding ${f.name} in the open Unreal Editor`);
  let timer: ReturnType<typeof setTimeout> | null = null, prev: editor.Row | null = null, lastPollErr = '';
  const stopAt = Date.now() + 10 * 60e3;
  const end = async (state: string, why = '') => {
    if (timer) clearTimeout(timer);
    if (!live(run)) return;
    await ubtProblems(k, run, since);
    if (state === 'ok') await lcGuard.rebase(k, dir).then(() => editor.recheck(k)).catch(() => {});
    finish(k, run, state, state === 'ok' ? 0 : 1, why);
  };
  run.halt = () => {
    end('cancelled', 'Amethyst stopped following this Live Coding compile (Unreal has no way to cancel it from outside).');
  };
  const poll = async () => {
    timer = null;
    if (!live(run)) return;
    try {
      const st = await fs.promises.stat(file);
      if (st.size < off) off = 0;
      if (st.size > off) {
        const fh = await fs.promises.open(file, 'r');
        const buf = Buffer.alloc(st.size - off);
        await fh.read(buf, 0, buf.length, off).finally(() => fh.close());
        const cut = buf.lastIndexOf(10);
        const show = (r: editor.Row) => {
          const lines = r.x.split('\n');
          onLine(k, run, (r.c ? `${r.c}: ${r.v === 'Log' ? '' : r.v + ': '}` : '') + lines[0]);
          for (const l of lines.slice(1)) onLine(k, run, l);
        };
        const result = (r: editor.Row) => (r.c === 'LogLiveCoding' ? LC_END.find(([re]) => re.test(r.x)) : undefined);
        const stopWith = (hit: [RegExp, string, string]) => {
          if (hit[2]) run.hint = hit[2];
          return end(hit[1]);
        };
        if (cut >= 0) {
          off += cut + 1;
          for (const r of editor.parseLines(buf.subarray(0, cut).toString('utf8'), prev, 0)) {
            prev = r;
            if (r.c && r.c !== 'LogLiveCoding' && !/Re-instancing|^Reload/.test(r.x)) continue;
            show(r);
            const hit = result(r);
            if (hit) return stopWith(hit);
          }
        }
        const last = editor.parseLines(buf.subarray(cut + 1).toString('utf8'), null, 0)[0];
        const hit = last && result(last);
        if (hit) {
          show(last);
          return stopWith(hit);
        }
      }
      lastPollErr = '';
    } catch (e) {
      if (!isEnoent(e)) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg !== lastPollErr) {
          lastPollErr = msg;
          logErr('ue.livecoding.poll', e);
        }
      }
    }
    if (Date.now() > stopAt) return end('failed', 'No answer from Live Coding in 10 minutes.');
    timer = setTimeout(poll, 250);
  };
  try {
    await link.liveCompile(dir);
  } catch (e) {
    await end('failed', `Live Coding could not start: ${(e as Error).message}`);
    return { ok: false, run: pub(run), problems: run.problems };
  }
  const done = new Promise((r) => run.ended.push(r));
  poll();
  if (!body.wait) return { ok: true, run: pub(run) };
  await done;
  return { ok: run.state === 'ok', run: pub(run), problems: run.problems };
}

async function restart(root: string | null, body: any = {}) {
  if (!root) throw new HttpError(400, 'a restart runs inside a project');
  const k = keyOf(root), was = runs.get(k);
  if (live(was)) return { running: true, run: pub(was) };
  const f = await findToRun(root, body);
  if (f.why) return { why: f.why };
  const t = editorTarget(f, body.target);
  if (!t) throw new HttpError(400, 'no Editor target to build');
  const config = CONFIGS.Editor.includes(body.config) ? body.config : 'Development';
  const dir = path.dirname(f.path);
  const again = { uproject: body.uproject, engine: body.engine, plain: body.plain };
  reopen.delete(k);
  const run = newRun(k, 'restart', t.name, config);
  const pidAlive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'EPERM';
    }
  };
  const flow = async () => {
    const proc = await editor.editorProc(f.path);
    if (proc.open) {
      let wait = 10 * 60e3;
      if ((await link.state(dir)).linked) {
        setPhase(k, run, 'saving', 'Saving: Unreal shows its save dialog if anything is unsaved.');
        let saved = false;
        try {
          saved = await link.save(dir);
        } catch (e) {
          return finish(k, run, 'failed', 1, `Could not save: ${(e as Error).message}. The editor stays open.`);
        }
        if (!live(run)) return;
        if (!saved) {
          run.hint = 'notsaved';
          return finish(k, run, 'failed', 1, 'Nothing was closed: the save dialog was cancelled, or a save failed. The editor stays open.');
        }
        setPhase(k, run, 'closing', 'Closing Unreal Editor…');
        await link.quit(dir).catch(() => {});
        wait = 90e3;
      } else setPhase(k, run, 'waiting', "Close Unreal Editor yourself: Amethyst can't reach it (it wasn't opened from Amethyst). The build starts when it's closed.");
      const usePid = proc.pid > 0 && !hasFakeEditor();
      let delay = 1000;
      for (const end = Date.now() + wait; ; ) {
        const stillOpen = usePid ? pidAlive(proc.pid) || (await editorOpen(f.path)) : await editorOpen(f.path);
        if (!stillOpen) break;
        if (!live(run)) return;
        if (Date.now() > end) return finish(k, run, 'failed', 1, 'Unreal Editor did not close.');
        await sleep(hasFakeEditor() ? 100 : delay);
        delay = delay < 2000 ? 2000 : 5000;
      }
    }
    if (!live(run)) return;
    setPhase(k, run, 'building', `Building ${t.name} · ${config}`);
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawnUbt(f, argsOf(f, 'build', t, config));
    } catch (e) {
      return finish(k, run, 'failed', -1, (e as Error).message);
    }
    pipe(k, run, child, async (code) => {
      if (code !== 0 || run.cancelled) {
        if (!run.cancelled) reopen.set(k, { root, body: again });
        return finish(k, run, 'failed', code, run.cancelled ? '' : 'The build failed: fix the errors and build again; the editor opens when a build succeeds.');
      }
      setPhase(k, run, 'opening', 'Opening Unreal Editor…');
      const r: any = await openEditor(root, again).catch((e: Error) => ({ error: e.message }));
      finish(k, run, 'ok', 0, r.error ? `Built, but the editor did not open: ${r.error}` : '');
    });
  };
  run.halt = () => {
    reopen.delete(k);
    if (run.child) killTree(run.child);
    else finish(k, run, 'cancelled');
  };
  const done = new Promise((r) => run.ended.push(r));
  flow().catch((e) => finish(k, run, 'failed', 1, (e as Error).message));
  if (!body.wait) return { ok: true, run: pub(run) };
  await done;
  return { ok: run.state === 'ok', run: pub(run), problems: run.problems };
}

export { liveCoding, restart };
