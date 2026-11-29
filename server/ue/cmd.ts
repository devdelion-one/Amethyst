import fs from 'fs';
import path from 'path';
import { guard } from '../base/routes.ts';
import { HttpError } from '../base/http.ts';
import { samePath as sameDir } from '../base/paths.ts';
import { UE_CONFIGS as CONFIGS } from '../../public/ue/configs.ts';
import { network } from '../base/live.ts';
import * as nameIndex from './nameindex.ts';
import * as make from './make.ts';
import * as link from './link.ts';
import * as editor from './editor.ts';
import { editorOpen } from './editor.ts';
import * as screenshot from './screenshot.ts';
import * as asks from './ask.ts';
import * as assets from './assets.ts';
import * as gate from '../base/runs.ts';
import { isUser } from '../base/user.ts';
import { keepOutDir } from '../base/agentfiles.ts';
import type { Routes } from '../../public/base/types.ts';
import { askOk, chosenDir, editorTarget, engines, find, findToRun, refuse } from './engines.ts';
import type { Found } from './engines.ts';
import { cancel, counts, keyOf, live, pub, runs, start, waitEnd } from './runs.ts';
import type { Run } from './runs.ts';
import { openEditor, readLog } from './launch.ts';
import { setTimeout as sleep } from 'node:timers/promises';

type ProjectHooks = {
  resolveWorkspace: (a: { workspace?: unknown; by?: unknown; key?: unknown; pid?: string; wid?: string; cwd?: unknown; targetDir?: string }) => { id: string; name: string };
  validateProjectDir: (dir: string, wid: string | null, opts: { nonUser: boolean }) => Promise<string>;
  registerProject: (dir: string, opts: { wid: string; name?: unknown }) => Promise<{ id: string; name: string; path: string }>;
};
let projects!: ProjectHooks;
let findProject: assets.FindProject = () => null;
const init = ({ projects: p, findProject: fp }: { projects: ProjectHooks; findProject?: assets.FindProject }) => {
  projects = p;
  if (fp) findProject = fp;
};

const secs = (ms: number) => `${Math.round(ms / 1000)} s`;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const relTo = (root: string, f: string) => {
  const r = path.relative(root, f);
  return !f || !path.isAbsolute(f) || r.startsWith('..') || path.isAbsolute(r) ? f : r.replace(/\\/g, '/');
};

const HINTS: Record<string, string> = {
  livecoding: 'Live Coding is on in the open Unreal Editor, so the build was refused: close the editor and build again',
  'dll-locked': 'a .dll is locked, most likely by the open Unreal Editor: close it and build again',
};
function sayRun(root: string, run: Run, done: boolean) {
  const what = run.action === 'generate' ? 'generate project files' : `${run.action} ${run.target} ${run.config}`;
  if (!done) return `${what}: still running after ${secs(Date.now() - run.started)}. amethyst ue wait returns when it ends; amethyst ue cancel stops it.`;
  const { errors, warnings } = counts(run);
  const head = run.state === 'ok' ? `${what}: succeeded in ${secs(run.ms)}` : run.state === 'cancelled' ? `${what}: cancelled` : `${what}: failed after ${secs(run.ms)}${run.code != null ? ` (exit code ${run.code})` : ''}`;
  const out = [`${head}, ${plural(errors, 'error')}, ${plural(warnings, 'warning')}.`];
  if (run.hint && HINTS[run.hint]) out.push(HINTS[run.hint] + '.');
  const shown = [...run.problems.filter((p) => p.sev === 'error'), ...run.problems.filter((p) => p.sev !== 'error')].slice(0, 40);
  for (const p of shown) out.push(`${p.sev}${p.code ? ' ' + p.code : ''}: ${p.file ? `${relTo(root, p.file)}${p.line ? ':' + p.line + (p.col ? ':' + p.col : '') : ''}: ` : ''}${p.text}`);
  if (run.problems.length > shown.length) out.push(`and ${run.problems.length - shown.length} more`);
  if (run.state === 'failed' && !errors) out.push('Its last lines:', ...run.lines.slice(-30));
  return out.join('\n');
}

async function cmdRun(root: string | null, body: any, action: string) {
  if (!root) throw new HttpError(400, 'run it inside an Unreal project folder');
  const pre = await findToRun(root, body);
  const f = await askOk(root, body, pre, `Allow ${action === 'generate' ? 'project files for' : action === 'clean' ? 'a clean of' : action === 'rebuild' ? 'a rebuild of' : 'a build of'} ${pre.name || 'this project'}?`);
  if (f.why) refuse(f);
  let target = '', config = '';
  if (action !== 'generate') {
    const t = body.target ? f.targets.find((x) => x.name.toLowerCase() === String(body.target).toLowerCase()) : editorTarget(f) || f.targets[0];
    if (!t) throw new HttpError(400, `no target ${body.target}: this project has ${f.targets.map((x) => x.name).join(', ')}`);
    const all = (CONFIGS as Record<string, string[]>)[t.type];
    config = body.config ? all.find((c) => c.toLowerCase() === String(body.config).toLowerCase()) || '' : 'Development';
    if (!config) throw new HttpError(400, `no configuration ${body.config} for ${t.name}: it has ${all.join(', ')}`);
    target = t.name;
  }
  const k = keyOf(root);
  const r: any = await start(root, { action, target, config, force: !!body.force, uproject: body.uproject, engine: body.engine });
  if (r.why) refuse(r);
  if (r.editor) throw new HttpError(409, `Unreal Editor is open on ${f.name}, and building ${target} while it runs fails on its locked files: close the editor first, or pass --force to build anyway`);
  const run = runs.get(k)!;
  if (r.running) throw new HttpError(409, `another build is running here: ${sayRun(root, run, false)}`);
  const done = await waitEnd(run, body.timeout == null ? 300 : Number(body.timeout) || 0);
  return { text: sayRun(root, run, done), run: pub(run), problems: run.problems };
}

const editorBuilt = (f: Found) => (fs.existsSync(path.join(path.dirname(f.path), 'Binaries', 'Win64')) ? fs.readdirSync(path.join(path.dirname(f.path), 'Binaries', 'Win64'), { withFileTypes: true }) : []).some((d) => /^UnrealEditor-.+\.dll$/i.test(d.name));

async function newestEngine(want: string) {
  const all = await engines();
  if (want) {
    const byId = all.find((e) => e.id.toLowerCase() === want.toLowerCase());
    if (byId) return byId;
    if (path.isAbsolute(want)) {
      const dir = chosenDir(want), same = all.find((e) => sameDir(e.dir, dir));
      if (same) return same;
      throw new HttpError(400, `Amethyst doesn't know the engine in ${dir}: add it in Amethyst's Unreal settings first`);
    }
    throw new HttpError(400, `no engine ${want}: Amethyst knows ${all.map((e) => e.id).join(', ') || 'none'}`);
  }
  const v = (id: string) => id.split('.').map((n) => Number(n) || 0);
  const ver = all.filter((e) => /^\d+\.\d+$/.test(e.id)).sort((a, b) => v(b.id)[0] - v(a.id)[0] || v(b.id)[1] - v(a.id)[1]);
  if (!ver[0]) throw new HttpError(400, "Amethyst knows no Unreal Engine on this PC: install one, or add it in Amethyst's Unreal settings, or pass --engine");
  return ver[0];
}

function sayMade(r: any) {
  const made: string[] = r.made || [r.header, r.source].filter(Boolean);
  const out = made.map((m) => `made ${m}`);
  for (const e of r.edits || []) out.push(`changed ${e.path}`);
  if (r.manual) out.push(`still to do by hand: ${r.manual}`);
  return out;
}

async function requireLinkedEditor(f: Found, hintWindow = false) {
  const dir = path.dirname(f.path);
  const proc = await editor.editorProc(f.path);
  if (!proc.open || proc.pid <= 0) {
    throw new HttpError(409, `Unreal Editor is not open on ${f.name}: open it with amethyst ue editor first`);
  }
  const node = await link.verifyNode(dir, proc.pid);
  if (!node) {
    const extra = hintWindow ? ', or pass --window to capture the editor window directly' : '';
    throw new HttpError(
      409,
      `Unreal Editor on ${f.name} wasn't opened from Amethyst, so Amethyst can't reach it: close it and open it with amethyst ue editor${extra}`,
    );
  }
  return { dir, proc, node };
}

function formatPyOutput(r: link.Result, evalMode: boolean) {
  const lines: string[] = [];
  for (const o of r.output || []) {
    const txt = String(o?.output ?? '').replace(/\r?\n$/, '');
    if (!txt) continue;
    const kind = String(o?.type || '');
    lines.push(kind === 'Warning' || kind === 'Error' ? `${kind}: ${txt}` : txt);
  }
  const res = String(r.result ?? '').trim();
  if (res && res !== 'None' && (evalMode || !lines.length)) lines.push(res);
  return lines.join('\n') || (r.success ? '(no output)' : 'Python execution failed');
}

interface ModuleEntry {
  name: string;
  file: string;
  loaded: boolean;
  scope: 'project' | 'plugin' | 'engine';
}

const MODULE_LINE = /(?:^|:\s+)\s*([^\s\[\]:]+)\s+\[File:\s*(.*?)\]\s+\[Loaded:\s*(Yes|No)\]/i;

function parseModuleList(lines: string[], projDir: string): ModuleEntry[] {
  const normProj = path.resolve(projDir).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const out: ModuleEntry[] = [];
  for (const line of lines) {
    const m = MODULE_LINE.exec(line);
    if (!m) continue;
    const name = m[1];
    const file = m[2].trim();
    const loaded = /^yes$/i.test(m[3]);
    const normFile = file.replace(/\\/g, '/').toLowerCase();
    const scope: 'project' | 'plugin' | 'engine' = normFile.startsWith(normProj + '/plugins/')
      ? 'plugin'
      : normFile.startsWith(normProj + '/')
        ? 'project'
        : 'engine';
    out.push({ name, file, loaded, scope });
  }
  return out;
}

const CMD_ROUTES: Routes = {
  'POST /api/ue/cmd/build': async (body, _, root: string | null) => cmdRun(root, body || {}, body?.clean ? 'clean' : body?.rebuild ? 'rebuild' : 'build'),
  'POST /api/ue/cmd/generate': async (body, _, root: string | null) => cmdRun(root, body || {}, 'generate'),
  'POST /api/ue/cmd/wait': async (body, _, root: string | null) => {
    const secs = body?.timeout == null ? 300 : Number(body.timeout) || 0;
    const f = root ? await find(root, body || {}) : null, a = f?.path ? asks.pendingIn(path.dirname(f.path)) : null;
    if (a) {
      if (!(await asks.whenEnded(a, secs))) return { text: `${f!.name} still waits for the user's OK in Amethyst; amethyst ue wait waits on` };
      for (let i = 0; i < 20 && !live(runs.get(keyOf(root!))); i++) await sleep(100);
    }
    const run = root ? runs.get(keyOf(root)) : undefined;
    if (!run) return { text: a ? 'the OK ended without a build: the waiting command says why' : 'nothing has been built here since Amethyst started' };
    const done = await waitEnd(run, secs);
    return { text: sayRun(root!, run, done), run: pub(run), problems: run.problems };
  },
  'POST /api/ue/cmd/cancel': async (_, __, root: string | null) => {
    const run = root ? runs.get(keyOf(root)) : undefined;
    if (!run || !live(run)) return { text: 'nothing is building here' };
    cancel(root);
    await waitEnd(run, 30);
    return { text: sayRun(root!, run, !live(run)) };
  },
  'POST /api/ue/cmd/editor': async (body, _, root: string | null) => {
    if (body?.close) {
      const f = await find(root, body || {});
      if (!f.path || f.why === 'os') refuse(f);
      await gate.mayRun(
        body,
        (who) => ({
          title: `Allow closing Unreal Editor on ${f.name}?`,
          text: `${who} asks to close Unreal Editor on ${f.name}.`,
          warn: 'Unsaved work in Unreal Editor may prompt to save before closing.',
        }),
        300,
      );
      const wait = body?.timeout == null ? 15 : Number(body.timeout) || 0;
      const r = await editor.closeEditor(f.path, wait);
      if (!r.open && !r.closed) return { ok: true, open: false, closed: false, text: `Unreal Editor is not open on ${f.name}` };
      if (r.closed) return { ok: true, open: false, closed: true, pid: r.pid, text: `Closed Unreal Editor on ${f.name}` };
      if (r.why === 'nowindow') throw new HttpError(409, `Unreal Editor on ${f.name} has no main window to close yet (it may still be starting): wait for it to finish loading or close it yourself`);
      if (r.why === 'error') throw new HttpError(500, `could not ask Unreal Editor on ${f.name} to close`);
      throw new HttpError(409, `Unreal Editor on ${f.name} is still open after ${wait} s: it may be waiting on a Save dialog for unsaved changes. Save or close it in Unreal Editor before building.`);
    }
    const pre = await findToRun(root, body || {});
    const f = await askOk(root, body || {}, pre, `Allow opening Unreal Editor on ${pre.name || 'this project'}?`);
    if (f.why) refuse(f);
    if (!(await editorOpen(f.path)) && !body?.force && fs.existsSync(path.join(path.dirname(f.path), 'Source')) && !editorBuilt(f)) {
      const t = editorTarget(f);
      throw new HttpError(400, `${t?.name || 'the Editor target'} isn't built yet, so Unreal would stop at a dialog asking to build it: run amethyst ue build first (or pass --force)`);
    }
    const r: any = await openEditor(root, { uproject: body?.uproject, engine: body?.engine });
    if (r.why) refuse(r);
    if (r.open) return { ...r, text: `Unreal Editor is already open on ${f.name}` };
    return { ...r, text: `Unreal Editor is starting on ${f.name}. It takes a while: amethyst ue log --lines 50 shows how far it got.` };
  },
  'POST /api/ue/cmd/log': async (body, _, root: string | null) => {
    const b = body || {}, which = String(b.which || 'editor'), n = Number(b.lines) || 100;
    if (which === 'ubt') {
      const r: any = await readLog(root, { which });
      if (r.missing) return { ...r, text: `no UnrealBuildTool log yet at ${r.path}` };
      const lines = String(r.text).split(/\r?\n/).filter((l) => l.trim()).slice(-n);
      return { path: r.path, text: [`${r.path}, its last ${plural(lines.length, 'line')}:`, ...lines].join('\n') };
    }
    if (which !== 'editor') throw new HttpError(400, 'which log: editor (the default) or ubt');
    const since = Number(b.since) > 0 ? Date.now() - Number(b.since) * 1000 : 0;
    const r: any = await readLog(root, { which, uproject: b.uproject, engine: b.engine, category: b.category, verbosity: b.verbosity, since, lines: n, rows: true });
    if (r.why) refuse(r);
    if (r.missing) return { ...r, text: `no editor log yet at ${r.path}: Unreal Editor writes it when it starts` };
    const rows = r.rows as editor.Row[];
    const line = (x: editor.Row) => `${x.t ? x.t + ' ' : ''}${x.c ? x.c + ': ' : ''}${x.v !== 'Log' && x.v !== 'Display' ? x.v + ': ' : ''}${x.x}`;
    return { ...r, text: [`${r.path}, ${plural(rows.length, 'line')}${b.category ? ` of ${b.category}` : ''}:`, ...rows.map(line)].join('\n') };
  },
  'POST /api/ue/cmd/new': async (body, _, root: string | null) => {
    const b = { ...(body || {}) }, kind = String(b.kind || '');
    if (!['class', 'module', 'plugin'].includes(kind)) throw new HttpError(400, 'what to make: class, module or plugin');
    const f = await find(root, b);
    if (f.why && !(f.why === 'no-targets' && kind === 'plugin')) refuse(f);
    if (kind === 'class') {
      b.parent = b.parent == null ? 'UObject' : String(b.parent);
      b.dir = b.dir || `Source/${f.name}`;
      if (b.parent && b.parent !== 'UInterface') await nameIndex.settle(f.engine!.dir);
    }
    if (kind === 'module' && !b.plugin && !Array.isArray(b.targets)) b.targets = f.targets.map((t) => t.name);
    if (typeof b.targets === 'string') b.targets = b.targets.split(',').map((s: string) => s.trim()).filter(Boolean);
    const r: any = await make.create(f, root!, { ...b, kind });
    const name = kind === 'class' ? r.cls : r.name;
    return { ...r, text: [`made the ${kind} ${name}${r.plugin ? ` in the plugin ${r.plugin}` : ''}${kind === 'plugin' && r.enable ? `, enabled in ${r.owner}` : ''}:`, ...sayMade(r), 'Next: amethyst ue generate, then amethyst ue build.'].join('\n') };
  },
  'POST /api/ue/cmd/deps': async (body, _, root: string | null) => {
    const b = { ...(body || {}) };
    const f = await find(root, b);
    if (f.why && f.why !== 'no-targets') refuse(f);
    const r = await make.addModuleDeps(f, root!, b);
    const lines = [
      r.added.length ? `added ${r.added.join(', ')} to ${r.file}` : `nothing added to ${r.file}`,
      ...(r.skipped.length ? [`already present: ${r.skipped.join(', ')}`] : []),
    ];
    return { ...r, text: lines.join('\n') };
  },
  'POST /api/ue/cmd/project': async (body, q, root: string | null, pid?: string) => {
    const rawDir = body?.dir ? String(body.dir).trim() : '';
    if (rawDir && network(rawDir)) throw new HttpError(400, 'network paths are not allowed');
    const base = String(body?.cwd || root || '').trim();
    const targetDir = rawDir ? (path.isAbsolute(rawDir) ? path.resolve(rawDir) : base ? path.resolve(base, rawDir) : '') : base ? path.resolve(base) : '';
    if (!targetDir || !path.isAbsolute(targetDir)) throw new HttpError(400, 'run it inside the project folder it should fill, or pass --dir <folder>');
    if (pid && root && sameDir(targetDir, path.resolve(root))) {
      const e = await newestEngine(String(body?.engine || '').trim());
      const r = await make.newProject(root, { name: body?.name, engine: e });
      return { ...r, path: path.resolve(root), text: [`made the Unreal project ${r.name} for Unreal Engine ${r.engine}:`, ...r.made.map((m) => `made ${m}`), 'Next: amethyst ue new plugin <Name> adds a plugin; amethyst ue generate, amethyst ue build, then amethyst ue editor.'].join('\n') };
    }
    const shouldAdd = body?.add !== false;
    const ws = shouldAdd ? projects.resolveWorkspace({ workspace: body?.workspace, by: body?.by, key: body?.key, pid, wid: q?.get('w') || '', cwd: body?.cwd, targetDir }) : null;
    const real = await projects.validateProjectDir(targetDir, ws ? ws.id : null, { nonUser: !isUser() });
    const st = await fs.promises.stat(targetDir).catch(() => null);
    if (st) {
      if (!st.isDirectory()) throw new HttpError(400, 'that is a file, not a folder');
      await keepOutDir(body, real);
      const entries = await fs.promises.readdir(real);
      const nonGit = entries.filter((x) => x.toLowerCase() !== '.git');
      if (nonGit.length) throw new HttpError(409, `${targetDir} is not empty: ue project in a new folder requires an empty folder (or add the folder as an Amethyst project first with amethyst project add)`);
    }
    const projName = make.checkProjectName(body?.name);
    const e = await newestEngine(String(body?.engine || '').trim());
    const secs = body?.timeout == null ? 300 : Number(body.timeout) || 0;
    await gate.mayRun(
      body,
      (who) => ({
        title: `Allow creating Unreal project ${projName}?`,
        text: `${who} asks to create Unreal project ${projName} (UE ${e.id}) in ${targetDir}${ws ? ` and add it to workspace ${ws.name}` : ''}.`,
      }),
      secs,
    );
    await projects.validateProjectDir(targetDir, ws ? ws.id : null, { nonUser: !isUser() });
    const stAfter = await fs.promises.stat(targetDir).catch(() => null);
    if (stAfter) {
      if (!stAfter.isDirectory()) throw new HttpError(400, 'that is a file, not a folder');
      await keepOutDir(body, real);
      const entries = await fs.promises.readdir(real);
      if (entries.some((x) => x.toLowerCase() !== '.git')) throw new HttpError(409, `${targetDir} is not empty: ue project in a new folder requires an empty folder (or add the folder as an Amethyst project first with amethyst project add)`);
    }
    await fs.promises.mkdir(targetDir, { recursive: true });
    const r = await make.newProject(targetDir, { name: projName, engine: e });
    const proj = ws ? await projects.registerProject(targetDir, { wid: ws.id, name: projName }) : null;
    const lines = [
      `made the Unreal project ${r.name} for Unreal Engine ${r.engine} in ${targetDir}:`,
      ...r.made.map((m) => `made ${m}`),
      ...(proj && ws ? [`added project ${proj.name} to workspace ${ws.name}`] : []),
      'Next: amethyst ue new plugin <Name> adds a plugin; amethyst ue generate, amethyst ue build, then amethyst ue editor.',
    ];
    return { ...r, path: targetDir, ...(proj && { project: proj, workspace: ws!.name }), text: lines.join('\n') };
  },
  'POST /api/ue/cmd/python': async (body, _, root: string | null) => {
    const f = await find(root, body || {});
    if (!f.path || f.why === 'os') refuse(f);
    const hasCode = body?.code != null && String(body.code).trim() !== '';
    const hasFile = body?.file != null && String(body.file).trim() !== '';
    if (hasCode === hasFile) throw new HttpError(400, 'pass either Python code or --file <path>, not both');
    let script = '';
    let from = '';
    if (hasFile) {
      const rel = guard(String(body.file).trim());
      if (!rel) throw new HttpError(400, 'file path required');
      const abs = path.join(root!, rel);
      try {
        script = await fs.promises.readFile(abs, 'utf8');
      } catch {
        throw new HttpError(404, `Python file not found: ${rel}`);
      }
      from = ` from ${rel}`;
    } else {
      script = String(body.code);
    }
    const evalMode = !!body?.eval;
    const mode: link.ExecMode = evalMode ? 'EvaluateStatement' : 'ExecuteFile';
    const ms = Math.max(1000, Math.min((Number(body?.timeout) || 30) * 1000, 300000));
    await gate.mayRun(
      body,
      (who) => ({
        title: `Allow running Python in Unreal Editor on ${f.name}?`,
        text: `${who} asks to run Python in Unreal Editor on ${f.name}${from}:`,
        code: script,
        warn: 'This runs arbitrary Python inside the open Unreal Editor process with full access to your project and PC.',
      }),
      300,
    );
    const { dir } = await requireLinkedEditor(f);
    const r = await link.execPython(dir, script, { mode, ms });
    return { ok: r.success, success: r.success, result: r.result, output: r.output, text: formatPyOutput(r, evalMode) };
  },
  'POST /api/ue/cmd/console': async (body, _, root: string | null) => {
    const f = await find(root, body || {});
    if (!f.path || f.why === 'os') refuse(f);
    const command = String(body?.command || '').trim();
    if (!command) throw new HttpError(400, 'console command required');
    const ms = Math.max(1000, Math.min((Number(body?.timeout) || 30) * 1000, 300000));
    await gate.mayRun(
      body,
      (who) => ({
        title: `Allow running a console command in Unreal Editor on ${f.name}?`,
        text: `${who} asks to run a console command in Unreal Editor on ${f.name}:`,
        code: command,
        warn: 'Console commands run inside the open Unreal Editor process and can change editor or project state.',
      }),
      300,
    );
    const { dir } = await requireLinkedEditor(f);
    const r = await link.execConsole(dir, editor.logFile(f), command, { ms });
    return { ok: r.success, command, lines: r.lines, text: r.lines.length ? r.lines.join('\n') : '(no log output)' };
  },
  'POST /api/ue/cmd/modules': async (body, _, root: string | null) => {
    const f = await find(root, body || {});
    if (!f.path || f.why === 'os') refuse(f);
    const { dir } = await requireLinkedEditor(f);
    const r = await link.execConsole(dir, editor.logFile(f), 'Module List', { ms: 15e3 });
    let modules = parseModuleList(r.lines, dir);
    if (!body?.all) modules = modules.filter((m) => m.scope === 'project' || m.scope === 'plugin');
    if (body?.loaded) modules = modules.filter((m) => m.loaded);
    const filt = String(body?.filter || '').trim().toLowerCase();
    if (filt) modules = modules.filter((m) => m.name.toLowerCase().includes(filt));
    const lines = modules.map((m) => `${m.name} (${m.scope}, ${m.loaded ? 'loaded' : 'not loaded'}) ${relTo(root!, m.file)}`);
    return { ok: true, modules, count: modules.length, text: [`${plural(modules.length, 'module')}:`, ...lines].join('\n') };
  },
  'POST /api/ue/cmd/screenshot': async (body, _, root: string | null) => {
    const f = await find(root, body || {});
    if (!f.path || f.why === 'os') refuse(f);
    const dir = path.dirname(f.path);
    const wantWindow = !!body?.window;
    const outFile = screenshot.resolveOutPath(root!, dir, body?.out, wantWindow ? 'window' : 'viewport');
    if (wantWindow) {
      const r = await screenshot.captureWindow(f.path, outFile);
      const rel = relTo(root!, r.path);
      return { ok: true, ...r, text: `Saved window screenshot (${r.width}x${r.height}) to ${rel}\n${r.path}` };
    }
    await requireLinkedEditor(f, true);
    const r = await screenshot.captureViewport(dir, outFile, {
      width: body?.width != null ? Number(body.width) : undefined,
      height: body?.height != null ? Number(body.height) : undefined,
      gameView: !!(body?.gameView ?? body?.['game-view']),
      timeoutMs: body?.timeout != null ? Number(body.timeout) * 1000 : undefined,
    });
    const rel = relTo(root!, r.path);
    return { ok: true, ...r, text: `Saved viewport screenshot (${r.width}x${r.height}) to ${rel}\n${r.path}` };
  },
  'POST /api/ue/cmd/assets': async (body, _, root: string | null) => {
    if (!root) throw new HttpError(400, 'run it inside an Unreal project folder');
    const b = body || {};
    const req = assets.parseRequest(b, findProject);
    const pre = await findToRun(root, b);
    const projName = pre.name || 'this project';
    const f = await askOk(root, b, pre, req.promptTitle(projName), req.promptWarn(projName));
    if (f.why && f.why !== 'no-targets') refuse(f);
    return assets.execute(f, req);
  },
};

export type { ProjectHooks };
export { init, CMD_ROUTES };
