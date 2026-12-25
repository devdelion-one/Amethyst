import './server/base/env.ts';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as agents from './server/chat/agents.ts';
import * as chatAuth from './server/chat/auth.ts';
import * as quota from './server/chat/quota.ts';
import * as chatRoutes from './server/chat/routes.ts';
import * as helpers from './server/chat/helpers.ts';
import * as chatWt from './server/chat/worktree.ts';
import * as terms from './server/terminal/terms.ts';
import * as live from './server/base/live.ts';
import * as open from './server/base/open.ts';
import * as stream from './server/base/stream.ts';
import * as git from './server/git/git.ts';
import * as github from './server/github/github.ts';
import * as worktrees from './server/base/worktrees.ts';
import * as branchnames from './server/base/branchnames.ts';
import * as setup from './server/setup/setup.ts';
import * as ue from './server/ue/ue.ts';
import * as debug from './server/debug/debug.ts';
import * as debugWho from './server/debug/who.ts';
import * as debugRoutes from './server/debug/routes.ts';
import * as voice from './server/voice/voice.ts';
import * as dictate from './server/voice/dictate.ts';
import * as clips from './server/clips/clips.ts';
import * as welcome from './server/welcome/welcome.ts';
import * as forget from './server/forget/forget.ts';
import * as usage from './server/usage/routes.ts';
import * as limits from './server/usage/limits.ts';
import * as drive from './server/chat/drive/routes.ts';
import * as project from './server/project/add.ts';
import * as workspaces from './server/base/workspaces.ts';
import * as ext from './server/base/ext.ts';
import * as settings from './server/base/settings.ts';
import { ACTIONS as CHAT_ACTS } from './server/chat/drive/actions.ts';
import * as workers from './server/chat/workers/routes.ts';
import { ACTIONS as AGENT_ACTS } from './server/chat/workers/actions.ts';
import { ACTIONS as PROJECT_ACTS } from './server/project/actions.ts';
import { ACTIONS as DEBUG_ACTS } from './server/debug/actions.ts';
import { ACTIONS as UE_ACTS } from './server/ue/actions.ts';
import { ACTIONS as GIT_ACTS } from './server/git/actions.ts';
import { ACTIONS as GH_ACTS } from './server/github/actions.ts';
import { checkActs } from './server/base/acts.ts';
import { fakeNoV6 } from './server/base/host.ts';
import { installCli, removeCli } from './server/cli/install.ts';
import { inFlight, startHitch } from './server/base/hitch.ts';
import { serveStatic } from './server/base/page.ts';
import { appDir, initDataDir, localDir, serverFile, sweepUnused } from './server/base/datadir.ts';
import { HttpError, Raw, readBody, send } from './server/base/http.ts';
import type { RouteHandler, Routes } from './server/base/http.ts';
import { archiveAt, archiveDir, initArchive, moveAcross } from './server/base/archive.ts';
import { initWatch, gitShow, shownRoots } from './server/base/watch.ts';
import { HOME, homeRoot, homeListed, pidOf, projectAt, projectDir, projectRoot, rootAt, scopeIn, whereIn, widOf, wsById, wsList, wsRoot } from './server/base/workspaces.ts';
import { toolsNow, worktreesDir } from './server/base/settings.ts';
import type { IncomingMessage, ServerResponse } from 'http';
import type { Project } from './public/base/types.ts';
import { isDir, isEnoent, logErr, readJson, replace } from './server/base/util.ts';
import { DOT, samePath, WIN } from './server/base/paths.ts';
import { parentPort } from './server/base/port.ts';
import { killPids } from './server/base/proc.ts';
import { asUser, gate } from './server/base/user.ts';
import * as runs from './server/base/runs.ts';
import * as remote from './server/remote/remote.ts';


const args = process.argv.slice(2);
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const ROOT_ARG = args.find((a) => !a.startsWith('--')) || process.env.MIND_ROOT;
const FIRST = ROOT_ARG ? path.resolve(ROOT_ARG) : null;
const APP_DATA = appDir();
const WS_DIR = path.resolve(flag('workspace') || process.env.MIND_WORKSPACE || path.join(APP_DATA, 'workspace'));
initDataDir({ base: flag('workspace') || process.env.MIND_WORKSPACE ? path.join(WS_DIR, DOT, 'projects') : path.join(APP_DATA, 'projects'), home: WS_DIR });
const PORT = Number(process.env.PORT) || 4777;
delete process.env.PORT;
const ARCHIVE = path.resolve(flag('archive') || (flag('workspace') || process.env.MIND_WORKSPACE ? path.join(WS_DIR, DOT, 'archive') : path.join(APP_DATA, 'archive')));
const WORKTREES = path.resolve(flag('worktrees') || (flag('workspace') || process.env.MIND_WORKSPACE ? path.join(WS_DIR, DOT, 'worktrees') : path.join(localDir(), 'worktrees')));
const CHECKPOINTS = path.resolve(flag('workspace') || process.env.MIND_WORKSPACE ? path.join(WS_DIR, DOT, 'checkpoints') : path.join(localDir(), 'checkpoints'));
const ELECTRON = !!process.versions.electron;
const NODE_ENV: Record<string, string> = ELECTRON ? { ELECTRON_RUN_AS_NODE: '1', NODE_NO_WARNINGS: '1' } : { NODE_NO_WARNINGS: '1' };
const CLI = path.join(import.meta.dirname, 'server', 'cli', 'cli.ts');
const OWN_DATA = !flag('workspace') && !process.env.MIND_WORKSPACE;
const SERVER_FILE = serverFile();

initArchive(ARCHIVE, homeRoot);
workspaces.openWorkspaces({ dir: WS_DIR, first: FIRST, caller: (a) => drive.knownCaller(a) });
settings.initSettings({
  worktrees: WORKTREES,
  cli: (on) => {
    if (!ELECTRON || !WIN || !OWN_DATA) return Promise.resolve('only the installed app puts amethyst on the PATH');
    return (on ? installCli(process.execPath, CLI) : removeCli()).then((r) => r, (e) => `failed: ${e.message}`);
  },
});
project.init({ ownDirs: () => [APP_DATA, WS_DIR, ARCHIVE, archiveDir(), CHECKPOINTS] });
setTimeout(() => {
  sweepUnused().catch((e) => logErr('datadir.sweepUnused', e));
  ue.sweepGuard().catch((e) => logErr('ue.sweepGuard', e));
}, 10000).unref();
agents.init({ dataDir: path.join(WS_DIR, DOT), claudeTerms: (account, am) => terms.claudeOff(account, am), claudeTermsOn: (account) => terms.claudeOn(account), archive: (from, label) => moveAcross(from, path.join(archiveAt('claude accounts'), label)), checkpoints: CHECKPOINTS, limits: { claude: limits.claudeLimits, forget: limits.forget, codex: limits.codexLimits, forgetCodex: limits.forgetCodex } });
worktrees.setHome(worktreesDir);
usage.init({ dataDir: path.join(WS_DIR, DOT), projectsOf: workspaces.projectsOf, worktreesDir, claudeDirs: chatAuth.accountDirs });
limits.init(chatRoutes.forUsage);
quota.init({
  read: {
    claude: (c, acct) => limits.claudeLimits(acct, 0, chatAuth.amOf(c)),
    codex: () => limits.codexLimits(),
    antigravity: () => agents.agyAuth.limits(0),
  },
  post: chatRoutes.postAfterQuota,
});
branchnames.setStore({
  get: (dir) => {
    const p = projectAt(dir);
    return p ? rootAt(p).meta.branchNames : undefined;
  },
  set: async (dir, names) => {
    const p = projectAt(dir);
    if (!p) throw new HttpError(404, `${dir} is in no Amethyst project`);
    const R = rootAt(p);
    if (Object.keys(names).length) R.meta.branchNames = names;
    else delete R.meta.branchNames;
    await R.saveMeta();
  },
});
initWatch({ touched: git.touched, dirOf: git.dirOf });
const chatRoot = (a: { by?: unknown; key?: unknown }) => {
  const c = drive.callerOf(a);
  return c ? (c.pid && projectDir(c.pid)) || c.root : null;
};
const addProject = async (dir: string, name: string | undefined, from: { by?: unknown; key?: unknown; pid?: string; cwd?: unknown }) => {
  const who = from.by ? drive.callerOf(from) : null, pid = who ? who.pid : from.pid || '', at = who ? who.root : typeof from.cwd === 'string' ? from.cwd : '';
  const live = wsList().filter((x) => x.id !== HOME || homeListed()).filter((x) => fs.existsSync(x.path));
  const w = (pid && live.find((x) => (wsRoot(x).meta.projects as Project[]).some((p) => p.id === pid))) || (at && live.find((x) => samePath(path.resolve(x.path), path.resolve(at))));
  return w ? project.addTo(wsById(w.id), { path: dir, name }) : null;
};
git.init({ napIn: chatWt.napIn, touchedIn: chatWt.touchedIn, ask: helpers.ask, bin: async (abs, label) => {
  const to = path.join(archiveAt('discarded changes'), label);
  await moveAcross(abs, to);
  return to;
}, unbin: (from, to) => moveAcross(from, to), addProject, show: gitShow, chatRoot });
github.init({ ask: helpers.ask, show: gitShow, napIn: chatWt.napIn, roots: shownRoots, chatRoot, addProject, newChat: (pid, body, am) => drive.createChat(body, projectDir(pid), pid, rootAt(projectDir(pid)), am) });
setup.init({ archiveAt, moveAcross, codexDir: agents.codexAuth.activeDir });
clips.init({ dataDir: path.join(WS_DIR, DOT) });
ue.init({
  dataDir: path.join(WS_DIR, DOT),
  debugger: { start: debug.start, debugging: debug.debugging, sessionOf: debug.sessionOf, ready: debug.engineMissing, prepare: debug.prepare, who: debugWho.whoOf, allow: debugWho.allow },
  projects: {
    resolveWorkspace: (a) => {
      const w = workspaces.resolveWorkspace(a);
      return { id: w.id, name: w.name };
    },
    validateProjectDir: (dir, wid, opts) => project.checkDir(dir, wid ? wsById(wid) : null, opts),
    registerProject: (dir, opts) => project.register(dir, { W: wsById(opts.wid), name: opts.name }),
  },
  findProject: workspaces.findProject,
});
terms.init({ dataDir: path.join(WS_DIR, DOT), port: PORT, claudeAccount: chatAuth.claudeAccount, codexEnv: agents.codexAuth.activeEnv, hookPath: path.join(import.meta.dirname, 'hook.js') });

const ACTS = [...CHAT_ACTS, ...AGENT_ACTS, ...PROJECT_ACTS, ...UE_ACTS, ...DEBUG_ACTS, ...GIT_ACTS, ...GH_ACTS];
for (const p of checkActs(ACTS)) console.error(p);
const OPEN = new Set([...ACTS.map((a) => a.route), 'GET /api/acts', 'GET /api/where', 'POST /api/term/hook']);
debugWho.init({
  chatOf: (a) => {
    const c = drive.callerOf(a);
    return c ? { id: c.id, root: (c.pid && projectDir(c.pid)) || c.root } : null;
  },
  control: () => toolsNow().debug,
});
runs.init({ free: (b) => drive.freeToRun((b || {}) as Record<string, unknown>), who: (b) => drive.askerOf((b || {}) as Record<string, unknown>) });
workers.init();
drive.init({
  url: `http://127.0.0.1:${PORT}`,
  cli: { command: process.execPath, script: CLI, env: NODE_ENV, dir: path.join(WS_DIR, DOT, 'bin') },
  settings: toolsNow,
  projectName: workspaces.projectName,
  workspaceOf: workspaces.workspaceOf,
});
stream.channel('chat', (id, out, here) => agents.follow(String(id), out, { tools: here.body.tools === true }));
stream.channel('term', (id, out) => terms.follow(String(id), out));
stream.channel('ue', (_, out, here) => ue.follow(here.root(), out));
stream.channel('ueask', (_, out) => ue.followAsks(out));
stream.channel('debug', (_, out, here) => debug.follow(here.root(), out));

const APP_ROUTES: Routes = {
  'GET /api/acts': async () => ({ acts: ACTS.filter((a) => !a.need || (toolsNow() as Record<string, boolean>)[a.need] !== false) }),
};

welcome.init({
  welcomed: () => homeRoot().meta.welcomed !== false,
  setWelcomed: async (on) => {
    homeRoot().meta.welcomed = on;
    await homeRoot().saveMeta();
  },
  known: async () => {
    const out: string[] = [];
    for (const w of wsList()) {
      if (w.id !== HOME) out.push(w.path);
      if (await isDir(w.path)) out.push(...wsRoot(w).meta.projects.map((p: Project) => p.path));
    }
    return out;
  },
  skip: () => [WORKTREES, worktreesDir(), WS_DIR, APP_DATA, CHECKPOINTS, archiveDir()],
  addProject: async (dir, wid, name) => {
    await project.addTo(wsById(wid || HOME), { path: dir, ...(name ? { name } : {}) });
  },
});

type RouteScope = 'app' | 'wsId' | 'ws' | 'project' | 'projectOnly';
type RouteTable = { routes: Routes; scope: RouteScope };

const ROUTE_TABLES: RouteTable[] = [
  ...[APP_ROUTES, workspaces.ROUTES, ext.ROUTES, settings.ROUTES, clips.ROUTES, welcome.ROUTES, runs.ROUTES, remote.ROUTES].map((routes): RouteTable => ({ routes, scope: 'app' })),
  { routes: project.ROUTES, scope: 'wsId' },
  ...[workspaces.WS_ROUTES, ext.WS_ROUTES, project.WS_ROUTES].map((routes): RouteTable => ({ routes, scope: 'ws' })),
  ...[chatRoutes.ROUTES, limits.ROUTES, drive.ROUTES, workers.ROUTES, terms.ROUTES, live.ROUTES, open.ROUTES, setup.ROUTES, ue.ROUTES, debugRoutes.ROUTES, voice.ROUTES, dictate.ROUTES, usage.ROUTES, forget.ROUTES].map((routes): RouteTable => ({ routes, scope: 'project' })),
  ...[git.ROUTES, github.ROUTES].map((routes): RouteTable => ({ routes, scope: 'projectOnly' })),
];
const routeMap = new Map<string, { handler: RouteHandler; scope: RouteScope }>();
for (const { routes, scope } of ROUTE_TABLES) {
  for (const [k, handler] of Object.entries(routes)) routeMap.set(k, { handler, scope });
}
const MOVES = new Set([...git.MOVES, ...github.MOVES]);
const ALL_ROUTES = new Set([...routeMap.keys(), ...Object.keys(homeRoot().ROUTES), 'GET /api/stream', 'POST /api/stream']);
remote.validateAllow(ALL_ROUTES);
if (args.includes('--routes')) {
  console.log(JSON.stringify({ routes: [...ALL_ROUTES], open: [...OPEN] }));
  process.exit(0);
}

const amIn = (req: IncomingMessage) => Math.max(1, Math.floor(Number(req.headers['x-mind-am'])) || 1);
const serve = async (req: IncomingMessage, res: ServerResponse, via?: remote.Via) => {
  try {
    const host = (req.headers.host || '').replace(/:\d+$/, '');
    if (!via && !['localhost', '127.0.0.1', '[::1]'].includes(host)) throw new HttpError(403, 'forbidden host');
    const url = new URL(req.url!, 'http://localhost');
    if (!url.pathname.startsWith('/api/')) return await serveStatic(url.pathname, req, res);
    const key = `${req.method} ${url.pathname}`;
    if (via && !(via.phone && remote.allows(key))) throw new HttpError(403, 'Not available from the phone.');
    const user = via ? true : gate.allow(req.headers, OPEN.has(key));
    if (key !== 'GET /api/stream' && key !== 'POST /api/chats/wait') inFlight(key, res);
    if (req.method === 'GET' && url.pathname === '/api/stream') return stream.stream(url.searchParams.get('c'), req, res);
    let handler: RouteHandler | undefined, extra: any = null, root = homeRoot(), pid = '';
    if (key === 'POST /api/stream') {
      handler = (b) => stream.follow(b, { root: () => whereIn(req, url).R.ROOT, scope: () => scopeIn(req, url) });
    } else {
      const hit = routeMap.get(key);
      if (hit?.scope === 'app') {
        handler = hit.handler;
      } else if (hit?.scope === 'wsId') {
        handler = hit.handler;
        extra = widOf(req, url);
        pid = pidOf(req, url);
      } else {
        const W = wsById(widOf(req, url));
        pid = pidOf(req, url);
        const R = hit?.scope === 'ws' ? W.root : projectRoot(W, pid);
        root = R;
        handler = hit ? hit.handler : (R.ROUTES as Routes)[key];
        extra = !hit ? null : hit.scope === 'ws' ? W : hit.scope === 'projectOnly' && R === W.root ? null : R.ROOT;
      }
    }
    if (!handler) throw new HttpError(404, 'no such endpoint');
    let body: unknown = {};
    if (req.method !== 'GET') {
      if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpError(415, 'json only');
      body = await readBody(req);
    }
    if (via && key === 'POST /api/stream') remote.followOk(body);
    await root.fresh();
    let out;
    const hungUp = new AbortController();
    res.once('close', () => res.writableFinished || hungUp.abort());
    try {
      const run = handler;
      out = await asUser(user, () => runs.during(hungUp.signal, () => run(body, url.searchParams, extra, pid, root, amIn(req), hungUp.signal)));
    } finally {
      if (MOVES.has(key)) root.tree.changed(null);
    }
    if (out instanceof Raw) return void (res.writeHead(200, out.head), res.end(out.body));
    send(res, 200, out);
  } catch (e) {
    const status = (e as HttpError).status || ((e as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : (e as NodeJS.ErrnoException).code === 'EEXIST' ? 409 : 500);
    if (status === 500) console.error(e);
    const { detail, fix } = e as HttpError;
    const bug = status === 500 && [TypeError, ReferenceError, RangeError, SyntaxError].some((B) => e instanceof B) ? [...String((e as Error).stack).matchAll(/([\w.-]+\.[mc]?[jt]s):(\d+):\d+/g)].slice(0, 4).map((m) => `${m[1]}:${m[2]}`).join(' < ') || 'no stack' : '';
    send(res, status, { error: (e as Error).message, ...(detail && { detail }), ...(fix && { fix }), ...(bug && { bug }) });
  }
};
const server = http.createServer((req, res) => serve(req, res)), server6 = http.createServer((req, res) => serve(req, res));

const URL_ = `http://localhost:${PORT}`;

const NO_V6 = new Set(['EADDRNOTAVAIL', 'EAFNOSUPPORT']);
const inUse = (e: NodeJS.ErrnoException) => {
  if (e.code === 'EADDRINUSE') {
    console.log(`Port ${PORT} is in use: Amethyst is already running at ${URL_}, or another program has the port`);
    setTimeout(() => process.exit(0), 300);
  } else throw e;
};
server.on('error', inUse);

process.on('exit', () => {
  try {
    if (OWN_DATA && readJson<{ pid?: number } | null>(SERVER_FILE, null)?.pid === process.pid) fs.rmSync(SERVER_FILE, { force: true });
  } catch (e) {
    if (!isEnoent(e)) logErr('server.exit.rmServerFile', e);
  }
  ue.stopAll();
  killPids([...agents.stopAll(), ...terms.stopAll()].filter((pid) => pid !== undefined));
});
process.on('uncaughtException', (e) => console.error(e));
process.on('unhandledRejection', (e) => console.error(e));
let leaving = false;
const quit = () => {
  if (leaving) return;
  leaving = true;
  Promise.allSettled([debug.detachAll(2000), Promise.race([agents.leave(), sleep(2000)])]).finally(() => process.exit(0));
};
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, quit);
let listening = false;
const tellUp = () => listening && gate.ready() && parentPort()?.postMessage({ up: true });
parentPort()?.on('message', (e) => {
  if (e.data === 'quit') quit();
  else if (gate.arm(e.data?.user)) tellUp();
});

startHitch();

const both = () => new Promise<void>((done) => {
  server6.once('error', (e: NodeJS.ErrnoException) => {
    if (NO_V6.has(e.code || '')) return done();
    server.close();
    inUse(e.code === 'EADDRINUSE' ? e : Object.assign(e, { code: 'EADDRINUSE' }));
  });
  if (fakeNoV6()) return server6.emit('error', Object.assign(new Error('no IPv6 loopback (a test)'), { code: 'EADDRNOTAVAIL' }));
  server6.listen(PORT, '::1', () => done());
});
server.listen(PORT, '127.0.0.1', () => void both().then(() => {
  console.log(`Amethyst     ${URL_}/app\nhome         ${WS_DIR}\nprojects     ${homeRoot().meta.projects.map((p: Project) => p.path).join(', ')}\nworkspaces   ${wsList().filter((w) => w.id !== HOME).map((w) => w.path).join(', ') || '(none)'}`);
  listening = true;
  tellUp();
  remote.init(APP_DATA, serve);
  setTimeout(agents.warmUp, 2000).unref();
  setTimeout(agents.slimOld, Number(process.env.MIND_SLIM_AFTER) || 10e3).unref();
  if (OWN_DATA) {
    try {
      fs.mkdirSync(path.dirname(SERVER_FILE), { recursive: true });
      replace(SERVER_FILE, JSON.stringify({ port: PORT, pid: process.pid, url: `http://127.0.0.1:${PORT}` }) + '\n').catch((e) => logErr('server.serverFile', e));
    } catch (e) {
      logErr('server.serverFile', e);
    }
  }
  if (toolsNow().path) settings.placeCli(true);
}));
