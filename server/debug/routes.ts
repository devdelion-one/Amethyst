import { HttpError } from '../base/http.ts';
import { logErr } from '../base/util.ts';
import { isUser } from '../base/user.ts';
import * as runs from '../base/runs.ts';
import type { Routes } from '../../public/base/types.ts';
import { engineState, install, uninstall } from './engine.ts';
import { absOf, fold, readBps, relOf } from './store.ts';
import { placeOf, sayBps, sayScopes, sayStack, sayState, sayVars } from './say.ts';
import { allow, changes, whoOf } from './who.ts';
import { spot } from './find.ts';
import { alive, bpsOf, breakpoints, evaluate, frameAt, gotoLine, inUse, leave, need, pause, resume, runTo, scopes, sessionAt, sessionOf, setValue, stack, tellAll, threads, vars, wait, watchpoint } from './debug.ts';
import type { Msg, Who } from './types.ts';

const stopped = async (root: string | null, w: Who, ms = 10e3) => {
  if (!w.outside || !root) return '';
  const r = (await wait(root, { ms })) as { session: Msg | null; timedOut: boolean };
  return r.timedOut ? `still running after ${ms / 1000} s. debug wait returns at the next stop.` : sayState(root, r.session, bpsOf(root));
};

export const ROUTES: Routes = {
  'POST /api/debug/state': async (body, __, root: string | null) => {
    root = whoOf(body, root).root;
    const s = root ? sessionAt(root) : undefined, session = root ? sessionOf(root) : null, bps = root ? bpsOf(root) : [], engine = engineState();
    const text = engine.ready || session ? sayState(root || '', session, bps) : `the debugger isn't downloaded: the user downloads it in Settings → Unreal → debugger (about 17 MB, with Microsoft's licence to accept).`;
    return { session, bps, engine, frames: alive(s) && s.state === 'stopped' ? s.frames : [], text };
  },
  'POST /api/debug/engine': async () => engineState(),
  'POST /api/debug/install': async (body) => {
    if (!isUser()) throw new HttpError(403, "only the user downloads the debugger: it comes with Microsoft's licence to accept (Settings → Unreal → debugger)");
    const r = await install(body || {});
    tellAll({ type: 'engine', engine: r });
    return r;
  },
  'POST /api/debug/uninstall': async (_body) => {
    if (!isUser()) throw new HttpError(403, 'only the user removes the debugger (Settings → Unreal → debugger)');
    const busy = inUse();
    if (busy) throw new HttpError(409, `stop debugging ${busy.config.name} first: the debugger is in use`);
    const r = await uninstall();
    tellAll({ type: 'engine', engine: r });
    return r;
  },
  'POST /api/debug/breakpoints': async (body, _, root: string | null) => {
    const w = whoOf(body, root), b: Msg = { ...(body || {}) }, r0 = w.root;
    if (!r0) throw new HttpError(400, 'no project');
    let said = '';
    if (typeof b.at === 'string' && b.at) {
      const p = spot(r0, b.at, b.cwd);
      b.file = p.abs;
      b.add = { line: p.line, ...(b.if ? { cond: String(b.if) } : {}) };
      said = `set ${relOf(r0, p.abs)}:${p.line}${b.if ? ` if ${b.if}` : ''}.`;
    }
    if (typeof b.remove === 'string' && !(typeof b.file === 'string' && b.file) && /:\d+$/.test(b.remove)) {
      const p = spot(r0, b.remove, b.cwd, true);
      const had = readBps(r0).some((x) => fold(absOf(r0, x.file)) === fold(p.abs) && x.line === p.line);
      if (!had) throw new HttpError(404, `no breakpoint at ${relOf(r0, p.abs)}:${p.line}. ${sayBps(r0, bpsOf(r0))}`);
      b.file = p.abs;
      b.remove = p.line;
      said = `removed ${relOf(r0, p.abs)}:${p.line}.`;
    }
    if (b.clear || (typeof b.file === 'string' && b.file && (Array.isArray(b.lines) || b.add || b.remove))) allow(w, 'Setting or removing breakpoints');
    const r = await breakpoints(r0, { ...b, by: w.agent ? 'agent' : 'you' });
    return { ...r, text: `${said ? said + '\n' : ''}${sayBps(r0, r.bps)}` };
  },
  'POST /api/debug/continue': async (body, _, root: string | null) => {
    const w = whoOf(body, root);
    allow(w, 'Continuing');
    return { ...(await resume(w.root, 'continue', w.agent ? 'agent' : 'you')), text: 'it runs. debug wait returns at the next stop; debug pause stops it now.' };
  },
  'POST /api/debug/step': async (body, _, root: string | null) => {
    const w = whoOf(body, root);
    allow(w, 'Stepping');
    const r = await resume(w.root, String(body?.how || 'over'), w.agent ? 'agent' : 'you');
    return { ...r, text: await stopped(w.root, w) };
  },
  'POST /api/debug/watchpoint': async (body, _, root: string | null) => {
    const w = whoOf(body, root);
    allow(w, 'Watching a value');
    return watchpoint(w.root, body || {});
  },
  'POST /api/debug/runto': async (body, _, root: string | null) => {
    const w = whoOf(body, root), b: Msg = { ...(body || {}) };
    allow(w, 'Running to a line');
    if (typeof b.at === 'string' && b.at && w.root) {
      const p = spot(w.root, b.at, b.cwd);
      b.file = p.abs;
      b.line = p.line;
    }
    const r = await runTo(w.root, { ...b, by: w.agent ? 'agent' : 'you' });
    return { ...r, text: `it runs to ${w.root ? relOf(w.root, absOf(w.root, String(b.file))) : b.file}:${b.line}. debug wait returns when it gets there, or stops anywhere else first.` };
  },
  'POST /api/debug/goto': async (body, _, root: string | null) => {
    const w = whoOf(body, root), b: Msg = { ...(body || {}) };
    allow(w, 'Setting the next statement');
    if (typeof b.at === 'string' && b.at && w.root) {
      const p = spot(w.root, b.at, b.cwd);
      b.file = p.abs;
      b.line = p.line;
    }
    const r: Msg = await gotoLine(w.root, { ...b, by: w.agent ? 'agent' : 'you' });
    if (r.error && w.outside) throw new HttpError(409, r.error);
    return { ...r, text: r.error || `the next statement is line ${r.line}: it runs from there, and nothing that was skipped or repeated is undone.` };
  },
  'POST /api/debug/pause': async (body, _, root: string | null) => {
    const w = whoOf(body, root);
    allow(w, 'Pausing');
    const r = await pause(w.root, w.agent ? 'agent' : 'you');
    return { ...r, text: await stopped(w.root, w, 5e3) };
  },
  'POST /api/debug/stop': async (body, _, root: string | null) => {
    const w = whoOf(body, root), endIt = body?.end === true;
    allow(w, endIt ? 'Ending the program' : 'Stopping the debugger', endIt ? ' Ending it would lose any unsaved work in Unreal Editor.' : '');
    const s = w.root ? sessionAt(w.root) : undefined, name = alive(s) ? s.config.name : '';
    const r: Msg = await leave(w.root, endIt);
    const text = r.cancelled ? 'the build was cancelled; nothing started.' : r.already ? 'not debugging.' : endIt ? `${name}: the program was ended. Unsaved work in Unreal Editor is lost.` : `detached from ${name}: the program keeps running.`;
    return { ...r, text };
  },
  'POST /api/debug/threads': async (body, _, root: string | null) => threads(whoOf(body, root).root),
  'POST /api/debug/stack': async (body, _, root: string | null) => {
    const w = whoOf(body, root), b = body || {};
    const r = await stack(w.root, { ...b, threadId: b.threadId ?? b.thread });
    return { ...r, text: sayStack(w.root || '', r.frames, b.all === true) };
  },
  'POST /api/debug/scopes': async (body, _, root: string | null) => {
    const w = whoOf(body, root), b = body || {};
    const frameId = b.frameId || (await frameAt(w.root, b.frame));
    const r = await scopes(w.root, { frameId, depth: b.depth ?? (w.outside ? 2 : 0) }, w.outside);
    const f = sessionAt(w.root!)?.frames.find((x) => x.id === r.frameId);
    return { ...r, text: sayScopes(r.scopes, f ? `${f.bp ? `Blueprint ${f.blueprint}${f.fn ? ` · ${f.fn}` : ''}` : f.name.replace(/\+0x[0-9a-f]+$/i, '')}${f.file ? ` (${placeOf(w.root || '', f, true)})` : ''}` : `frame ${r.frameId}`) };
  },
  'POST /api/debug/vars': async (body, _, root: string | null) => {
    const w = whoOf(body, root), r = await vars(w.root, body || {});
    return { ...r, text: sayVars(r.vars, '').join('\n') || '(none)' };
  },
  'POST /api/debug/eval': async (body, _, root: string | null) => {
    const w = whoOf(body, root), b = { ...(body || {}) }, e = String(b.expr ?? '').trim();
    if (changes(e)) {
      allow(w, 'An evaluate with a call or an assignment', ' It could change the program.');
      const call = /\(/.test(e);
      await runs.mayRun(body, (who) => ({ title: `Allow ${call ? 'a call' : 'a change'} in the program you're debugging?`, text: `${who} wants to evaluate this, which ${call ? 'calls a function' : 'changes a value'}.`, code: e }));
    }
    if (w.agent) b.context = 'watch';
    if (b.frame != null && !b.frameId) b.frameId = await frameAt(w.root, b.frame);
    const r = await evaluate(w.root, b);
    if (!r.ok && w.outside) throw new HttpError(400, `${e}: ${r.error}`);
    if (!r.ok) return { ...r, text: `${e}: ${r.error}` };
    const head = `${e} = ${r.value}${r.type ? `  · ${r.type}` : ''}`;
    if (!w.outside || !r.ref) return { ...r, text: head };
    const kids = await vars(w.root, { ref: r.ref, depth: Math.min(Number(b.depth) || 0, 3) }).catch(() => ({ vars: [] }));
    return { ...r, text: [head, ...sayVars(kids.vars)].join('\n') };
  },
  'POST /api/debug/set': async (body, _, root: string | null) => {
    const w = whoOf(body, root);
    allow(w, 'Changing a value');
    return setValue(w.root, body || {});
  },
  'POST /api/debug/wait': async (body, _, root: string | null) => {
    const w = whoOf(body, root), r = (await wait(w.root, body || {})) as { session: Msg | null; timedOut: boolean };
    const ms = Math.max(100, Math.min(Number(body?.ms) || 30e3, 900e3));
    const now = sayState(w.root || '', r.session, w.root ? bpsOf(w.root) : []);
    return { ...r, text: r.timedOut ? `still ${r.session?.state || 'running'} after ${Math.round(ms / 100) / 10} s: call debug wait again to keep waiting.\n${now}` : now };
  },
  'POST /api/debug/exceptions': async (body, _, root: string | null) => {
    const w = whoOf(body, root), { ensure, cpp } = body || {};
    allow(w, 'Changing what the debugger stops on');
    root = w.root;
    const s = need(root);
    const filters = [...(ensure === false ? [] : ['ensure']), ...(cpp === true ? ['cpp'] : [])];
    try {
      await s.dap.req('setExceptionBreakpoints', { filters });
    } catch (e) {
      logErr('debug.exceptions', e);
      throw new HttpError(500, `could not set exception breakpoints: ${(e as Error).message}`);
    }
    s.config.exceptions = filters;
    return { ok: true, filters };
  },
};
