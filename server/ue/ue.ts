import fs from 'fs';
import path from 'path';
import { HttpError } from '../base/http.ts';
import { guard, samePath as sameDir } from '../base/paths.ts';
import { specDocs, specs } from './specs.ts';
import * as names from './known.ts';
import * as nameIndex from './nameindex.ts';
import * as make from './make.ts';
import * as link from './link.ts';
import * as lcGuard from './guard.ts';
import { editorOpen } from './editor.ts';
import * as asks from './ask.ts';
import * as assets from './assets.ts';
import { dataBase } from '../base/datadir.ts';
import type { Routes } from '../base/http.ts';
import * as engineList from './engines.ts';
import { allowOk, changeOk, chosenDir, clearFindCache, engines, find, isEngine, readAdded, refuse, writeAdded } from './engines.ts';
import * as buildRuns from './runs.ts';
import { cancel, follow, headerTool, start, stopAll } from './runs.ts';
import { liveCoding, restart } from './livecoding.ts';
import * as launch from './launch.ts';
import { debugRoute, openEditor, play, readLog } from './launch.ts';
import * as cmd from './cmd.ts';
import type { Debugger } from './launch.ts';
import type { ProjectHooks } from './cmd.ts';

const init = ({ dataDir, debugger: d, projects: p, findProject: fp }: { dataDir: string; debugger?: Debugger; projects: ProjectHooks; findProject?: assets.FindProject }) => {
  engineList.init(dataDir);
  buildRuns.init(dataDir);
  buildRuns.onReopen(openEditor);
  launch.init(d);
  cmd.init({ projects: p, findProject: fp });
  nameIndex.init({ dataDir });
  lcGuard.init(dataDir);
  link.init(path.dirname(dataBase()));
};

const ROUTES: Routes = {
  ...cmd.CMD_ROUTES,
  'POST /api/ue/engines': async ({ again, add, remove, ok, uproject }, _, root: string | null) => {
    if (add) {
      const dir = chosenDir(add);
      if (!isEngine(dir)) throw new HttpError(400, `no Engine\\Build\\BatchFiles\\Build.bat in ${dir}: pick the folder with Engine in it`);
      const there = (await engines()).find((e) => sameDir(e.dir, dir));
      if (there && !ok) throw new HttpError(409, `${/^\d/.test(there.id) ? 'UE ' + there.id : 'that engine'} is already in the list`);
      if (!there) {
        await writeAdded([...(await readAdded()), dir]);
        again = true;
      }
    }
    if (remove) {
      const dir = chosenDir(remove), list = await readAdded();
      if (!list.some((d) => sameDir(d, dir))) throw new HttpError(404, 'that engine was not added by hand');
      await writeAdded(list.filter((d) => !sameDir(d, dir)));
      await changeOk((all) => all.filter((x) => !sameDir(x.engine, dir)));
      again = true;
    }
    if (ok) {
      const f = await find(root, { uproject, engine: ok }, !!again);
      again = false;
      if (f.why && f.why !== 'no-targets' && f.why !== 'bad-json') refuse(f);
      const project = path.dirname(f.path), engine = f.engine?.dir;
      if (engine) {
        await allowOk(project, engine);
        asks.given(project, engine);
      }
    }
    if (again) clearFindCache();
    return { engines: await engines(!!again) };
  },
  'POST /api/ue/ask': async ({ id, yes }) => {
    const a = asks.byId(Number(id));
    if (!a) return { gone: true };
    if (yes === true) await allowOk(a.project, a.engine);
    asks.answer(a.id, yes === true);
    return { ok: true };
  },
  'POST /api/ue/find': async ({ uproject, engine, again }, _, root: string | null) => find(root, { uproject, engine }, !!again),
  'POST /api/ue/run': async (body, _, root: string | null) => start(root, body),
  'POST /api/ue/cancel': async (_, __, root: string | null) => cancel(root),
  'POST /api/ue/editor': async (body, _, root: string | null) => openEditor(root, body),
  'POST /api/ue/livecoding': async (body, _, root: string | null) => liveCoding(root, body),
  'POST /api/ue/restart': async (body, _, root: string | null) => restart(root, body),
  'POST /api/ue/debug': async (body, _, root: string | null) => debugRoute(body, root),
  'POST /api/ue/play': async (body, _, root: string | null) => play(root, body),
  'POST /api/ue/log': async (body, _, root: string | null) => readLog(root, body),
  'POST /api/ue/specs': async ({ uproject, engine, again }, _, root: string | null) => {
    const r = await find(root, { uproject, engine }, !!again);
    if (!r.engine || (r.why && r.why !== 'no-targets')) return { why: r.why || 'none', engine: '', tables: null, docs: {} };
    const [tables, docs] = await Promise.all([specs(r.engine.dir, path.dirname(r.path), !!again), specDocs(r.engine.dir)]);
    return { why: tables ? null : 'no-uht', engine: r.engine.id, tables, docs };
  },
  'POST /api/ue/known': async ({ uproject, engine, file, types, macros, parents }, _, root: string | null) => {
    const r = await find(root, { uproject, engine });
    if (!r.engine || (r.why && r.why !== 'no-targets')) return { why: r.why || 'none', ready: false };
    return { why: null, ...(await names.ask(r.engine.dir, path.dirname(r.path), { file: String(file || ''), types: Array.isArray(types) ? types : [], macros: Array.isArray(macros) ? macros : [], parents: Array.isArray(parents) ? parents : [] })) };
  },
  'POST /api/ue/where': async ({ uproject, engine, name, in: inside }, _, root: string | null) => {
    const r = await find(root, { uproject, engine });
    if (!r.engine || (r.why && r.why !== 'no-targets')) return { why: r.why || 'none', places: [] };
    return { why: null, ...(await names.where(r.engine.dir, path.dirname(r.path), String(name || ''), String(inside || ''))) };
  },
  'POST /api/ue/uht': async (body, _, root: string | null) => headerTool(root, body),
  'POST /api/ue/members': async ({ uproject, engine, from, steps, op, name }, _, root: string | null) => {
    const r = await find(root, { uproject, engine });
    if (!r.engine || (r.why && r.why !== 'no-targets')) return { why: r.why || 'none', list: [], places: [] };
    return { why: null, ...(await names.membersOf(r.engine.dir, path.dirname(r.path), { from, steps, op: String(op || '.'), name: String(name || '') })) };
  },
  'POST /api/ue/about': async ({ uproject, engine, from, steps, op, name }, _, root: string | null) => {
    const r = await find(root, { uproject, engine });
    if (!r.engine || (r.why && r.why !== 'no-targets')) return { why: r.why || 'none', card: null };
    return { why: null, ...(await names.about(r.engine.dir, path.dirname(r.path), { from, steps, op: String(op || '.'), name: String(name || '') })) };
  },
  'POST /api/ue/complete': async ({ uproject, engine, prefix }, _, root: string | null) => {
    const r = await find(root, { uproject, engine });
    if (!r.engine || (r.why && r.why !== 'no-targets')) return { why: r.why || 'none', names: [] };
    return { why: null, ...(await names.complete(r.engine.dir, path.dirname(r.path), String(prefix || ''))) };
  },
  'POST /api/ue/parents': async ({ uproject, engine, q, dir }, _, root: string | null) => {
    const r = await find(root, { uproject, engine });
    if (!root || !r.engine || r.why) return { why: r.why || 'none', list: [] };
    const projDir = path.dirname(r.path);
    return { why: null, ...(await names.parents(r.engine.dir, projDir, { q: String(q || ''), dir: path.relative(projDir, path.join(root, guard(String(dir || '')))) })) };
  },
  'POST /api/ue/templates': async ({ uproject, engine }, _, root: string | null) => {
    const r = await find(root, { uproject, engine });
    if (!root || !r.engine || (r.why && r.why !== 'no-targets')) return { why: r.why || 'none', templates: [], plugins: [], targets: [] };
    return { why: null, project: r.name, templates: await make.pluginTemplates(r.engine.dir), plugins: (await make.projectPlugins(path.dirname(r.path))).map((p) => p.name), targets: r.targets, types: make.TYPES, phases: make.PHASES };
  },
  'POST /api/ue/new': async (body, _, root: string | null) => {
    const r = await find(root, { uproject: body?.uproject, engine: body?.engine });
    const ok = !r.why || (r.why === 'no-targets' && body?.kind === 'plugin');
    if (!root || !r.engine || !ok) {
      if (body?.dry) return { why: r.why || 'none' };
      throw new HttpError(400, r.why === 'none' || !root ? 'not an Unreal project: no .uproject here' : `the Unreal project isn't ready: ${r.why}`);
    }
    const made = await make.create(r, root, body || {});
    if (!body?.dry) clearFindCache(root);
    if (body?.dry || body?.kind === 'plugin') return { why: null, ...made };
    return { why: null, ...made, editor: await editorOpen(r.path).catch(() => false), sln: fs.existsSync(path.join(path.dirname(r.path), r.name + '.sln')) };
  },
  'POST /api/ue/index': async ({ uproject, engine, rebuild, wait }, _, root: string | null) => {
    const r = await find(root, { uproject, engine });
    if (!r.engine || (r.why && r.why !== 'no-targets')) return { why: r.why || 'none', index: null };
    if (rebuild) await nameIndex.index(r.engine.dir, true);
    return { why: null, engine: r.engine.id, index: wait ? await nameIndex.settle(r.engine.dir) : await nameIndex.index(r.engine.dir) };
  },
};

export { ROUTES, follow, stopAll, init };
export const followAsks = asks.follow;
export const sweepGuard = lcGuard.sweepGuard;
