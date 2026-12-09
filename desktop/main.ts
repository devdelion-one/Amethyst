import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, Notification, powerMonitor, screen, session, shell, Tray, utilityProcess, webContents } from 'electron';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import { createRequire } from 'module';
import net from 'net';
import path from 'path';
import { execFile, execSync } from 'child_process';
import { replaceSync } from './files.ts';
import hitch from './hitch.ts';
import { ownedWindows, SITE } from './owned.ts';
import { amIn, amOf, inEvery, kindIn, leftBehind, ownAddr, ownKey, projIn, projOf, soloIn, stays } from './addr.ts';
import { portPlan, userKey, userUrls, withUser } from './user-state.ts';
import browser from './browse.ts';
import shellIcons from './icons.ts';
import notices from './notices.ts';
import drags from './drag.ts';
import updates from './update.ts';
import { quitter } from './update-state.ts';
import pings from './ping.ts';
import trays from './tray.ts';
import type { TrayState } from './tray.ts';
import type { PingState } from './ping.ts';
import type { UpdateState } from './update.ts';
import type { FromServer, ServerPort } from '../server/base/port.ts';
import type { BrowserWindowConstructorOptions, IpcMain, Rectangle, UtilityProcess, WebContents } from 'electron';

const SRC = app.isPackaged ? path.join(process.resourcesPath, 'app-src') : path.join(import.meta.dirname, '..');
const { QT_KINDS } = createRequire(import.meta.url)(path.join(SRC, 'public', 'base', 'qtkinds.ts')) as typeof import('../public/base/qtkinds.ts');

if (app.isPackaged) app.setAppUserModelId('dev.enthr.amethyst');

const PORT = Number(process.env.PORT) || 4777;
const BASE = `http://localhost:${PORT}`;
const ICON = path.join(import.meta.dirname, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
const SECURE = { preload: path.join(import.meta.dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false };
const APPDATA = process.env.APPDATA || app.getPath('appData');
const DATA = process.env.MIND_DESKTOP_DATA || path.join(APPDATA, fs.existsSync(path.join(APPDATA, 'Amethyst', 'desktop', 'windows.json')) || !fs.existsSync(path.join(APPDATA, 'ProjectMind', 'desktop')) ? 'Amethyst' : 'ProjectMind', 'desktop');
const STATE = path.join(DATA, 'windows.json');
app.setPath('userData', DATA);
app.commandLine.appendSwitch('disable-features', 'HideCursorWhileTyping');

const isFile = (p: string) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};
const given = (argv: string[]) => argv.slice(app.isPackaged ? 1 : 2);
const named = (a: string) => !a.startsWith('-') && a !== '.';
const filesIn = (argv: string[], cwd: string) => given(argv).filter(named).map((a) => path.resolve(cwd, a)).filter(isFile);
const serverArgs = given(process.argv).filter((a) => a.startsWith('--workspace=') || (named(a) && !isFile(a)));

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let serverUp: Promise<unknown> = Promise.resolve();
function answers() {
  return new Promise<boolean>((done) => {
    const req = http.get(`http://127.0.0.1:${PORT}/api/acts`, { timeout: 1500 }, (res) => {
      res.resume();
      done(res.statusCode === 200);
    });
    req.on('error', () => done(false));
    req.on('timeout', () => req.destroy());
  });
}

const opens = (host: string) => new Promise((done) => {
  const s = net.connect({ host, port: PORT, timeout: 1000 }, () => (s.destroy(), done(true)));
  s.on('error', () => done(false));
  s.on('timeout', () => (s.destroy(), done(false)));
});
const taken = async () => (await Promise.all(['127.0.0.1', '::1'].map(opens))).some(Boolean);

const user = userKey(() => crypto.randomBytes(32).toString('hex'));
app.whenReady().then(() => session.defaultSession.webRequest.onBeforeSendHeaders({ urls: userUrls(PORT) }, (d, answer) => answer({ requestHeaders: withUser(d.url, d.requestHeaders, PORT, user.now()) })));

let server: UtilityProcess | null = null;
async function ensureServer(): Promise<{ forked: number; up: number } | null> {
  const plan = await portPlan({ packaged: app.isPackaged, answers, taken, wait });
  if (plan === 'join') return null;
  if (plan === 'used') throw new Error(`Port ${PORT} is used by another program, so Amethyst can not open there.

Close that program (often a dev server started with npm run dev) or move it to another port, then start Amethyst again.`);
  let log = '', up = false;
  const forked = Date.now();
  const { MIND_USER_SECRET: _, ...env } = process.env;
  const proc = utilityProcess.fork(path.join(SRC, 'server.ts'), serverArgs, { cwd: SRC, env: { ...env, PORT: String(PORT), AMETHYST_PACKAGED: app.isPackaged ? '1' : '', AMETHYST_VERSION: app.getVersion() }, stdio: 'pipe', serviceName: 'Amethyst server' });
  server = proc;
  const port: ServerPort = proc;
  const key = user.start((m) => port.postMessage(m));
  proc.once('spawn', key.again);
  proc.once('exit', key.end);
  const keep = (d: Buffer) => {
    if (!app.isPackaged) process.stdout.write(d);
    log = (log + d).slice(-4000);
  };
  proc.stdout!.on('data', keep);
  proc.stderr!.on('data', keep);
  await new Promise<void>((done, fail) => {
    const failed = () => fail(new Error(log.trim() || 'The server did not start.'));
    const timer = setTimeout(failed, 15000);
    proc.on('message', (m: FromServer) => {
      if (m?.report) return void notes.ringReport(m.report);
      if (m?.unring) return void notes.unring(String(m.unring));
      if (m?.up !== true) return hitchLog.fromServer(m);
      key.up();
      clearTimeout(timer);
      up = true;
      done();
    });
    proc.on('exit', () => {
      clearTimeout(timer);
      if (!up) failed();
      if (server !== proc) return;
      server = null;
      if (leave.quitting()) app.quit();
      else if (up && wins.size) revive();
    });
  });
  return { forked, up: Date.now() };
}

async function revive() {
  try {
    await wait(500);
    await ensureServer();
    for (const w of BrowserWindow.getAllWindows()) w.webContents.reload();
  } catch (e) {
    dialog.showErrorBox('Amethyst stopped', String((e as Error).message || e));
    app.quit();
  }
}

type Windows = {
  open: string[];
  places: Record<string, (Rectangle & { max?: boolean }) | undefined>;
  parked?: Record<string, string[]>;
  ams?: Record<string, { addr: string; extras: string[] }>;
  amNext?: number;
  qt?: Record<string, Rectangle>;
  forget?: Rectangle;
  hitch?: Rectangle;
  ground?: string;
  cacheVer?: string;
};
let state: Windows & TrayState & PingState & UpdateState = { open: [], places: {} };
try {
  state = { ...state, ...JSON.parse(fs.readFileSync(STATE, 'utf8')) };
} catch {}
let saveTimer: NodeJS.Timeout | null = null;
function writeState() {
  try {
    fs.mkdirSync(DATA, { recursive: true });
    replaceSync(STATE, JSON.stringify(state, null, 2));
  } catch {}
}
function save() {
  clearTimeout(saveTimer!);
  saveTimer = setTimeout(writeState, 300);
}

const ours = (url: string) => {
  try {
    return new URL(url).origin === BASE;
  } catch {
    return false;
  }
};
const sent = (e: { senderFrame?: { url: string } | null }) => ours(e.senderFrame?.url || '');
const ipc: Pick<IpcMain, 'on' | 'handle'> = {
  on: (channel, fn) => ipcMain.on(channel, (e, ...a) => void (sent(e) && fn(e, ...a))),
  handle: (channel, fn) => ipcMain.handle(channel, (e, ...a) => (sent(e) ? fn(e, ...a) : undefined)),
};
const LAYER = 'amethyst-layer';
const layerKids = new Map<number, BrowserWindow>();
const popLayers = {
  allow(w: BrowserWindow) {
    const id = w.webContents.id;
    w.webContents.on('did-create-window', (k, { frameName }) => {
      if (frameName !== LAYER) return;
      k.removeMenu();
      k.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      k.webContents.on('will-navigate', (e) => e.preventDefault());
      layerKids.set(id, k);
      k.on('closed', () => layerKids.get(id) === k && layerKids.delete(id));
      w.on('closed', () => !k.isDestroyed() && k.destroy());
    });
    const options: BrowserWindowConstructorOptions = { parent: w, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, show: false, skipTaskbar: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, webPreferences: { ...SECURE, preload: undefined } };
    return ({ url, frameName }: { url: string; frameName: string }) => (url === 'about:blank' && frameName === LAYER ? { action: 'allow' as const, overrideBrowserWindowOptions: options } : null);
  },
};
ipc.handle('pop-layer', (e, o: { area?: Rectangle; show?: boolean; through?: boolean }) => {
  const k = layerKids.get(e.sender.id), p = BrowserWindow.fromWebContents(e.sender);
  if (!k || k.isDestroyed()) return false;
  if (o.area) k.setBounds(o.area);
  if (typeof o.through === 'boolean') k.setIgnoreMouseEvents(o.through, { forward: true });
  if (o.show === true) {
    k.show();
    k.focus();
  } else if (o.show === false && k.isVisible()) {
    const had = k.isFocused();
    k.hide();
    if (had && p && !p.isDestroyed()) p.focus();
  }
  return true;
});
const addrOf = (url: string) => {
  const u = new URL(url, BASE);
  u.searchParams.delete('of');
  u.searchParams.delete('act');
  return u.pathname + u.search;
};
const isExtra = (addr: string) => new URL(addr, BASE).searchParams.has('win');
const placeOf = (addr: string, old = false) => {
  const q = new URL(addr, BASE).searchParams;
  if (q.has('win') && q.has('pop')) return `pop:${q.get('solo') || 'quick'}`;
  return q.has('win') ? `/app?w=${encodeURIComponent(q.get('w') ?? '')}${old ? '' : `&p=${encodeURIComponent(q.get('p') ?? '')}`}&win=${q.get('win')}${isPop(addr) ? '&pop=1' : ''}${amOf(addr) > 1 ? `&am=${amOf(addr)}` : ''}` : addr;
};
const isPop = (addr: string) => isExtra(addr) && new URL(addr, BASE).searchParams.has('pop');
const isActivity = (addr: string) => isPop(addr) && (new URL(addr, BASE).searchParams.get('solo') || '').startsWith('activity-');
const activityOwner = (addr: string, from: BrowserWindow | null = null) =>
  from && !from.isDestroyed() && !isExtra(wins.get(from) || '') ? from : mainOf(amOf(addr));
const onScreen = (b: Rectangle) => screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 60);
const savedBox = (b: Rectangle | null | undefined): Rectangle | null => (b?.width && onScreen(b) ? { x: b.x, y: b.y, width: b.width, height: b.height } : null);
const inArea = (b: Rectangle) => {
  const a = screen.getDisplayMatching(b).workArea;
  return { ...b, x: Math.max(a.x, Math.min(b.x, a.x + a.width - b.width)), y: Math.max(a.y, Math.min(b.y, a.y + a.height - b.height)) };
};
const raise = (w: BrowserWindow) => (w.isMinimized() && w.restore(), w.show(), w.focus());
const toFront = (w: BrowserWindow) => (w.isMinimized() && w.restore(), keepInView(w), w.show(), w.moveTop(), w.focus());

const wins = new Map<BrowserWindow, string>();

browser({ app, BrowserWindow, session, adopt: (w, from) => owned.add(w, ownKey(SITE, projFrom(from))) });
const icons = shellIcons({ app, nativeImage, icon: ICON });

let lastMain: BrowserWindow | null = null;
const spares = new Set<BrowserWindow>();
const PARK_AFTER = 15 * 60e3;
const ofProject = (w: BrowserWindow, addr: string) => isExtra(addr) && !spares.has(w);
const hiddenAway = new Map<BrowserWindow, NodeJS.Timeout>();
const atNow = new Map<number, string>();
function placeExtra(w: BrowserWindow, addr: string) {
  const here = atNow.get(amOf(addr));
  if (here === undefined || w.isDestroyed() || !ofProject(w, addr)) return;
  if (stays(addr, here)) {
    if (!hiddenAway.has(w)) return;
    clearTimeout(hiddenAway.get(w));
    hiddenAway.delete(w);
    if ([...away.values()].includes(w)) return void hitchLog(logName(w), `stays hidden at ${here}: minimized to the dock`);
    const to = isPop(addr) && savedBox(state.places[placeOf(addr)]);
    if (to) w.setBounds(to);
    w.showInactive();
    hitchLog(logName(w), `shown again: its project ${here} is shown${to ? `, at the last ${placeOf(addr).slice(4)} place ${to.width}x${to.height}@${to.x},${to.y}` : ''}`);
  } else if (!hiddenAway.has(w)) {
    hiddenAway.set(w, setTimeout(() => (closeOk.set(w, true), w.close()), PARK_AFTER));
    w.hide();
    hitchLog(logName(w), `hidden: the main window shows ${here}`);
  }
}
const owned = ownedWindows<BrowserWindow>({ here: (am) => atNow.get(am), away: (k, w) => away.get(k) === w, after: PARK_AFTER, tell: () => tellOwned() });
const addrProj = (a: string) => (isExtra(a) ? projOf(a) : (atNow.get(amOf(a)) ?? projOf(a)));
function projFrom(w: BrowserWindow | null): string {
  const key = owned.keyOf(w), a = w && wins.get(w);
  if (key) return projIn(key);
  if (a) return addrProj(a);
  const m = someMain();
  return m ? addrProj(wins.get(m)!) : '1||';
}
function sealed(o: BrowserWindowConstructorOptions) {
  const w = new BrowserWindow({ maximizable: false, frame: false, backgroundColor: ground(), show: false, icon: ICON, ...o, webPreferences: { ...SECURE, ...o.webPreferences } });
  w.removeMenu();
  const layer = popLayers.allow(w);
  w.webContents.setWindowOpenHandler((d) => layer(d) || { action: 'deny' });
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  return w;
}
function newOwned(kind: string, proj: string, page: string, o: BrowserWindowConstructorOptions, still = false) {
  const w = sealed(o);
  owned.add(w, ownKey(kind, proj));
  w.once('ready-to-show', () => owned.ready(w, still));
  w.loadURL(BASE + ownAddr(page, proj));
  return w;
}
const ownOut = (proj: string) => owned.kinds(proj).filter((k) => QUICK.includes(k));
function tellOwned() {
  for (const [w, a] of wins) {
    if (w.isDestroyed()) continue;
    const proj = addrProj(a);
    w.webContents.send('quick-pop', ownOut(proj));
    w.webContents.send('forget-pop', !!owned.at('forget', proj));
    if (!isExtra(a)) w.webContents.send('hitch-pop', !!owned.at('hitch', proj));
  }
}
function keepParked(addr: string) {
  const k = projOf(addr);
  state.parked = { ...state.parked, [k]: [...new Set([...(state.parked?.[k] || []), addr])] };
  save();
}
function remember() {
  state.open = [...wins].filter(([w]) => !spares.has(w) && !hiddenAway.has(w)).map(([, a]) => a);
  for (const [w, addr] of wins) if (!w.isDestroyed() && !spares.has(w) && !hiddenAway.has(w)) state.places[placeOf(addr)] = { ...w.getNormalBounds(), max: w.isMaximized() };
  for (const [w, addr] of wins) if (!w.isDestroyed() && !isExtra(addr) && !amLeaving.has(amOf(addr))) keepAm(amOf(addr), addr);
  save();
}
function keepAm(n: number, addr: string) {
  const extras = [...wins].filter(([w, a]) => !w.isDestroyed() && !spares.has(w) && !hiddenAway.has(w) && isExtra(a) && !isPop(a) && amOf(a) === n).map(([, a]) => a);
  state.ams = { ...state.ams, [n]: { addr, extras } };
  state.amNext = Math.max(state.amNext || 2, n + 1);
}
const amLeaving = new Set<number>();
const placeFor = (addr: string) => state.places[placeOf(addr)] || state.places[placeOf(addr, true)];
const mainOf = (n: number) => [...wins].find(([w, a]) => !w.isDestroyed() && !isExtra(a) && amOf(a) === n)?.[0] || null;

const fresh = (from: BrowserWindow) => {
  const b = from.getBounds(), a = screen.getDisplayMatching(b).workArea, width = Math.min(a.width, Math.max(320, Math.round(a.width / 2))), height = Math.min(a.height, Math.max(200, Math.round(a.height / 2)));
  return {
    x: Math.max(a.x, Math.min(Math.round(b.x + (b.width - width) / 2), a.x + a.width - width)),
    y: Math.max(a.y, Math.min(Math.round(b.y + (b.height - height) / 2), a.y + a.height - height)),
    width,
    height,
  };
};
function openWindow(addr = '/app', url = BASE + addr, at: Rectangle | null = null, from: BrowserWindow | null = null) {
  const place = placeFor(addr), pop = isPop(addr), here = at && onScreen(at) ? at : null;
  let kept = savedBox(place);
  const spare = pop && new URL(addr, BASE).searchParams.has('spare');
  if (pop && !here && from && !from.isDestroyed()) kept = fresh(from);
  const bounds = (pop ? here || kept : kept || here) || (pop ? { width: 720, height: 520 } : { width: 1400, height: 900 });
  const owner = isActivity(addr) ? activityOwner(addr, from) : null;
  const w = new BrowserWindow({
    ...bounds,
    frame: false,
    backgroundColor: ground(),
    ...(owner ? { parent: owner } : {}),
    ...(pop ? { maximizable: false, minWidth: 320, minHeight: 200 } : { minWidth: 640, minHeight: 420 }),
    show: false,
    title: 'Amethyst',
    icon: ICON,
    webPreferences: { ...SECURE, webviewTag: true, backgroundThrottling: !spare },
  });
  w.removeMenu();
  wins.set(w, addr);
  if (spare) spares.add(w);
  if (!isExtra(addr)) w.once('show', () => setTimeout(dragger.ensureHint, 3000));
  w.once('ready-to-show', () => {
    if (spare) return;
    if (hiddenAway.has(w)) return;
    const max = place?.max && !pop;
    if (tray.quiet()) return void (tray.tuck(w), max && w.once('show', () => w.maximize()));
    if (max) w.maximize();
    w.show();
  });
  const wc = w.webContents;
  wc.setWindowOpenHandler(({ url, features }) => {
    if (ours(url) && new URL(url).pathname === '/app') openWindow(addrOf(url), url, featureBounds(features), w);
    else if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    if (ours(url) && new URL(url).pathname === '/app') return;
    e.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });
  wc.on('will-prevent-unload', (e) => {
    if (holds.delete(w)) return;
    shuts.delete(w);
    reveal(w);
    if (!w.isVisible()) w.show();
    const leave = dialog.showMessageBoxSync(w, { type: 'question', buttons: ['Leave', 'Stay'], defaultId: 1, cancelId: 1, message: 'Some changes are not saved yet.', detail: 'Leave anyway? They are lost.' });
    if (leave === 0) e.preventDefault();
    else ((closingAll = lastGoing = false), updater.stay());
  });
  const moved = (url: string) => {
    if (!ours(url)) return;
    const was = wins.get(w)!, addr = addrOf(url);
    wins.set(w, addr);
    if (inEvery(was) !== inEvery(addr) || projOf(was) !== projOf(addr)) placeExtra(w, addr);
    remember();
  };
  const forgetAsk = () => closeOk.get(w) !== true && (clearTimeout(closeOk.get(w) as NodeJS.Timeout), closeOk.delete(w));
  wc.on('did-navigate', (_e, url) => (forgetAsk(), shuts.delete(w), moved(url)));
  wc.on('render-process-gone', forgetAsk);
  wc.on('did-navigate-in-page', (_e, url) => moved(url));
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F5') wc.reload();
    else if (input.key === 'F12' && !app.isPackaged) wc.toggleDevTools();
    else return;
    e.preventDefault();
  });
  for (const ev of ['resized', 'moved', 'maximize', 'unmaximize']) w.on(ev as 'resized', remember);
  w.on('resized', () => tellSize(w));
  w.on('focus', () => !isExtra(wins.get(w)!) && (lastMain = w));
  w.on('close', (e) => {
    shuts.add(w);
    if (closingAll) return;
    const a = wins.get(w)!;
    if (isExtra(a) && !isPop(a) && closeOk.get(w) !== true) {
      shuts.delete(w);
      e.preventDefault();
      if (closeOk.has(w)) return;
      closeOk.set(w, setTimeout(() => (closeOk.set(w, true), w.close()), 3000));
      return w.webContents.send('ask-close');
    }
    remember();
    const n = amOf(a), others = [...wins].filter(([x, b]) => x !== w && !isExtra(b));
    if (!isExtra(a) && others.length && !others.some(([, b]) => amOf(b) === n)) {
      amLeaving.add(n);
      w.once('closed', () => amLeaving.delete(n));
      closeLeft(w, a, 'close');
    }
    if (isExtra(wins.get(w)!) || [...wins].some(([x, a]) => x !== w && !isExtra(a))) return;
    if (tray.on()) return void (shuts.delete(w), e.preventDefault(), tray.toTray());
    lastGoing = w;
  });
  w.on('session-end', () => {
    closingAll = true;
    session.defaultSession.flushStorageData();
  });
  w.on('closed', () => {
    const gone = wins.get(w)!, parked = hiddenAway.has(w);
    if (parked) (clearTimeout(hiddenAway.get(w)), hiddenAway.delete(w), keepParked(gone));
    if (!parked && !closingAll && isExtra(gone) && !isPop(gone) && !amLeaving.has(amOf(gone))) (delete state.places[placeOf(gone)], delete state.places[placeOf(gone, true)]);
    wins.delete(w);
    if (!isExtra(gone)) closeLeft(w, gone, 'closed');
    spares.delete(w);
    closeOk.delete(w);
    shuts.delete(w);
    holds.delete(w);
    if (w === lastGoing) {
      lastGoing = null;
      closeAll();
    }
    if (wins.size && !closingAll) remember();
    if (!anyMain()) (owned.leave(null), closeQtermSpare());
    else if (!isExtra(gone) && !mainOf(amOf(gone))) owned.leave(amOf(gone));
    if (!anyMain()) dragger.dropHint();
  });
  if (!isExtra(addr)) {
    w.on('minimize', () => downWith(w));
    w.on('restore', () => upWith(w));
    w.once('closed', () => anyMain() && upWith(w));
  }
  serverUp.then(() => void (w.isDestroyed() || w.loadURL(url)), () => {});
  return w;
}
let closingAll = false;
function closeLeft(w: BrowserWindow, addr: string, at: string) {
  const rest = [...wins].filter(([x]) => x !== w && !x.isDestroyed()), left = leftBehind(rest.map(([, a]) => a), addr).map((i) => rest[i]);
  hitchLog(addr, `${at}: Amethyst ${amOf(addr)} main window, closingAll ${closingAll}, ${left.length ? `closing its floating windows: ${left.map(([x, a]) => kindOf(x) || a).join(', ')}` : 'no floating windows of its own left'}`);
  for (const [x] of left) if (!shuts.has(x)) (closeOk.set(x, true), x.close());
}
let lastGoing: BrowserWindow | false | null = null;
const closeOk = new Map<BrowserWindow, NodeJS.Timeout | true | 'asking'>();
ipc.on('close-window', (e, answer) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w || !closeOk.has(w) || closeOk.get(w) === true) return;
  clearTimeout(closeOk.get(w) as NodeJS.Timeout);
  if (answer === 'asking') return void closeOk.set(w, 'asking');
  if (answer !== true) return void closeOk.delete(w);
  closeOk.set(w, true);
  w.close();
});
const shuts = new Set<BrowserWindow>(), holds = new Set<BrowserWindow>();
ipcMain.on('hold-close', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  const hold = !!(sent(e) && w && shuts.has(w));
  if (hold) holds.add(w!);
  e.returnValue = hold;
});
ipc.handle('close-held', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w || !shuts.has(w)) return false;
  w.close();
  return true;
});
ipc.handle('claim-spare', (e, opts?: { pop?: boolean; kind?: string; addr?: string; bounds?: Rectangle | null }) => {
  const from = BrowserWindow.fromWebContents(e.sender), a = from && wins.get(from);
  const w = a && [...spares].find((x) => !x.isDestroyed() && amOf(wins.get(x)!) === amOf(a));
  if (!from || !w) return false;
  spares.delete(w);
  if (opts?.addr && opts.addr.startsWith('/app')) wins.set(w, addrOf(opts.addr));
  w.webContents.setBackgroundThrottling(true);
  if (opts?.pop === false) {
    w.setMaximizable(true);
    w.setMinimumSize(640, 420);
    const req = opts.bounds && onScreen(opts.bounds) ? opts.bounds : null;
    const saved = placeFor(wins.get(w)!);
    w.setBounds(req || savedBox(saved) || fresh(from));
    if (!req && saved?.max) w.maximize();
  } else {
    w.setBounds(savedBox(state.places[`pop:${opts?.kind || 'quick'}`]) || fresh(from));
    if (String(opts?.kind || '').startsWith('activity-')) {
      const owner = activityOwner(wins.get(w)!, from);
      if (owner) w.setParentWindow(owner);
    }
  }
  w.show();
  const at = w.getBounds();
  hitchLog(logName(w), `spare claimed by ${logName(from)} as ${opts?.pop === false ? 'a window' : opts?.kind || 'quick'}, at ${at.width}x${at.height}@${at.x},${at.y}`);
  remember();
  return true;
});
ipc.handle('at-project', (e, wid, pid) => {
  const from = BrowserWindow.fromWebContents(e.sender), a = from && wins.get(from);
  if (!a || isExtra(a)) return;
  const n = amOf(a), here = `${n}|${wid ?? ''}|${pid ?? ''}`;
  atNow.set(n, here);
  for (const [w, b] of wins) if (amOf(b) === n) placeExtra(w, b);
  for (const k of owned.arrive(here)) reopenOwned(k, here, from);
  tellAway();
  const back = state.parked?.[here] || [];
  if (back.length) {
    state.parked = { ...state.parked };
    delete state.parked[here];
    back.forEach((addr) => openWindow(addr));
  }
  remember();
});
ipc.handle('window-alive', (e, n) => {
  const from = BrowserWindow.fromWebContents(e.sender), at = from && wins.get(from);
  if (!at) return false;
  return [...wins].some(([w, a]) => !w.isDestroyed() && w !== from && projOf(a) === projOf(at) && Number(new URL(a, BASE).searchParams.get('win')) === Number(n));
});
ipc.handle('number-held', (e, n) => {
  const from = BrowserWindow.fromWebContents(e.sender), at = from && wins.get(from);
  if (!at) return false;
  const held = (a: string) => amOf(a) === amOf(at) && Number(new URL(a, BASE).searchParams.get('win')) === Number(n);
  return [...wins].some(([w, a]) => !w.isDestroyed() && w !== from && held(a)) || Object.values(state.parked || {}).some((as) => as.some(held));
});
function featureBounds(features = '') {
  const f = Object.fromEntries(String(features).split(',').map((kv) => kv.trim().split('=')));
  const b = { x: +f.left, y: +f.top, width: +f.width, height: +f.height };
  return Object.values(b).every(Number.isFinite) && b.width > 0 ? b : null;
}

const pending = filesIn(process.argv, process.cwd());
function giveFiles(paths: string[]) {
  pending.push(...paths);
  const w = front();
  if (!w) return;
  if (w.isMinimized()) w.restore();
  w.focus();
  w.webContents.send('files');
}

ipc.handle('pick-folder', async (e, { title, defaultPath } = {}) => {
  let at = defaultPath || '';
  while (at && !fs.existsSync(at)) at = path.dirname(at) === at ? '' : path.dirname(at);
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender)!, {
    title: title || 'Choose a folder',
    defaultPath: at || undefined,
    properties: ['openDirectory', 'createDirectory'],
  });
  return r.canceled ? null : r.filePaths[0] || null;
});

ipc.handle('pick-files', async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender)!, { title: 'Open a file', properties: ['openFile', 'multiSelections'] });
  return r.canceled ? [] : r.filePaths;
});

const EDITS: Record<string, (wc: WebContents) => void> = { cut: (wc) => wc.cut(), copy: (wc) => wc.copy(), paste: (wc) => wc.paste(), selectAll: (wc) => wc.selectAll() };
ipc.on('edit', (e, what) => {
  if (Object.hasOwn(EDITS, what)) EDITS[what](e.sender);
});
ipc.handle('clipboard-files', () => {
  if (process.platform !== 'win32') return [];
  return new Promise((done) => {
    execFile('powershell', ['-NoProfile', '-Command', 'Get-Clipboard -Format FileDropList | % FullName'], { windowsHide: true, timeout: 5000 }, (err, out) => {
      done(err ? [] : String(out).split(/\r?\n/).filter((x) => x.trim()));
    });
  });
});

ipc.handle('capture-page', async (e, id) => {
  const wc = webContents.fromId(+id);
  if (!wc || wc.getType() !== 'webview' || wc.hostWebContents?.id !== e.sender.id) return null;
  return (await wc.capturePage()).toPNG();
});
ipc.handle('image-bytes', async (e, id, src) => {
  const wc = webContents.fromId(+id);
  if (!wc || wc.getType() !== 'webview' || wc.hostWebContents?.id !== e.sender.id) return null;
  const r = await wc.session.fetch(String(src));
  return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
});

ipc.handle('take-files', () => pending.splice(0));

ipc.handle('default-apps', () => shell.openExternal('ms-settings:defaultapps?registeredAppUser=Amethyst'));

ipc.handle('new-amethyst', () => {
  const n = Math.max(state.amNext || 2, ...[...wins.values()].map((a) => amOf(a) + 1));
  state.amNext = n + 1;
  openWindow(`/app?w=&am=${n}`);
});
ipc.handle('amethysts', () => {
  const ns = [...new Set([1, ...Object.keys(state.ams || {}).map(Number), ...[...wins.values()].filter((a) => !isExtra(a)).map(amOf)])].sort((x, y) => x - y);
  return ns.map((n) => {
    const w = mainOf(n), q = new URL(w ? wins.get(w)! : state.ams?.[n]?.addr || '/app', BASE).searchParams;
    return { n, open: !!w, w: q.get('w') || '', p: q.get('p') || '' };
  });
});
ipc.handle('open-amethyst', (_e, n) => {
  const w = mainOf(n), kept = state.ams?.[n];
  if (w) return void raise(w);
  if (n > 1 && !kept) return;
  const wc = openWindow(kept?.addr || '/app').webContents;
  wc.once('did-stop-loading', () => (kept?.extras || []).forEach((a) => openWindow(a)));
});
ipc.handle('forget-amethyst', (_e, n) => {
  if (!(n > 1) || mainOf(n)) return false;
  const { [n]: gone, ...rest } = state.ams || {};
  state.ams = rest;
  save();
  return true;
});

const anyMain = () => [...wins.values()].some((a) => !isExtra(a));
function openForget(at: Rectangle | null, proj: string, still = false) {
  if (at) at = inArea(at);
  const open = owned.at('forget', proj);
  if (open) {
    if (at) open.setBounds(at);
    reveal(open);
    return open.focus();
  }
  const b = at || savedBox(state.forget) || { width: 240, height: 160 };
  const w = newOwned('forget', proj, '/forget.html', { ...b, minWidth: 180, minHeight: 80, skipTaskbar: true, title: "don't forget", webPreferences: { backgroundThrottling: false } }, still);
  const keep = () => {
    state.forget = w.getBounds();
    save();
  };
  w.on('resized', keep);
  w.on('moved', keep);
  keep();
  tellOwned();
}
ipc.handle('forget-window', (e, at) => {
  const proj = projFrom(BrowserWindow.fromWebContents(e.sender)), open = owned.at('forget', proj);
  if (at && typeof at === 'object' && [at.x, at.y, at.width, at.height].every(Number.isFinite))
    openForget(at.near && (open || savedBox(state.forget)) ? null : { x: at.x, y: at.y, width: at.width, height: at.height }, proj);
  else if (at === null && open) open.close();
  return !!owned.at('forget', proj) && at !== null;
});

const liveLast = () => (lastMain && !lastMain.isDestroyed() ? lastMain : null);
const mains = () => [...wins].filter(([x, a]) => !isExtra(a) && !x.isDestroyed()).map(([x]) => x);
const front = () => liveLast() || mains()[0] || null;
const someMain = (am = 1) => mainOf(am) || front();
const notes = notices({ BrowserWindow, Notification, ipc, screen, base: BASE, icon: ICON, secure: SECURE, raise, state, wins, spares, isPop, placeOf, keyOf: (w) => owned.keyOf(w), mainOf, someMain, front, openWindow, inTray: () => tray.inTray(), fromTray: () => tray.fromTray() });

const QUICK = Object.keys(QT_KINDS);
const qtKept = (k: string) => savedBox(state.qt?.[k]);
let qtermSpare: BrowserWindow | null = null, qtermSpareReady = false;
function closeQtermSpare() {
  if (qtermSpare && !qtermSpare.isDestroyed()) qtermSpare.close();
  qtermSpare = null;
  qtermSpareReady = false;
}
function warmQterm() {
  if (closingAll || leave.quitting() || (qtermSpare && !qtermSpare.isDestroyed())) return;
  qtermSpareReady = false;
  const w = sealed({ width: 720, height: 420, minWidth: 320, minHeight: 160, title: `${QT_KINDS.term.title} - Amethyst`, webPreferences: { backgroundThrottling: false } });
  qtermSpare = w;
  w.webContents.once('did-finish-load', () => {
    if (qtermSpare === w && !w.isDestroyed()) qtermSpareReady = true;
  });
  w.on('closed', () => {
    if (qtermSpare === w) (qtermSpare = null, qtermSpareReady = false);
  });
  w.loadURL(BASE + '/qterm.html?spare=1');
}
function openQuick(kind: string, at: Rectangle | null, from: BrowserWindow | null, proj: string, still = false) {
  if (at) at = inArea(at);
  const open = owned.at(kind, proj);
  if (open) {
    const was = owned.unhide(open);
    if (at) open.setBounds(at);
    else if (was && from) open.setBounds(qtKept(kind) || fresh(from));
    if (away.get(ownKey(kind, proj)) === open) reveal(open);
    else if (!open.isVisible()) open.show();
    if (was) tellOwned();
    return open.focus();
  }
  const b = at || qtKept(kind) || (from ? fresh(from) : { width: 720, height: 420 });
  let w: BrowserWindow;
  if ((kind === 'term' || kind === 'pwsh') && qtermSpare && !qtermSpare.isDestroyed() && qtermSpareReady) {
    w = qtermSpare;
    qtermSpare = null;
    qtermSpareReady = false;
    owned.add(w, ownKey(kind, proj));
    w.webContents.setBackgroundThrottling(true);
    w.setBounds(b);
    w.setTitle(`${QT_KINDS[kind].title} - Amethyst`);
    void icons.setShellIcon(w, kind);
    const [am, wid, pid] = proj.split('|');
    w.webContents.send('qterm-claim', { kind, wid, pid, am: Number(am) || 1 });
    owned.ready(w, still);
    if (!still) w.focus();
    setTimeout(warmQterm, 400);
  } else {
    w = newOwned(kind, proj, QT_KINDS[kind].page, { ...b, minWidth: 320, minHeight: 160, title: `${QT_KINDS[kind].title} - Amethyst` }, still);
    void icons.setShellIcon(w, kind);
  }
  const keep = () => {
    state.qt = { ...state.qt, [kind]: w.getBounds() };
    save();
  };
  w.on('resized', () => (keep(), tellSize(w)));
  w.on('moved', keep);
  tellOwned();
}
const behind = (w: BrowserWindow, over: BrowserWindow) => {
  const a = w.getBounds(), b = over.getBounds();
  return w.isMinimized() || (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height);
};
ipc.handle('quick-window', (e, kind, at) => {
  if (!QUICK.includes(kind)) return [];
  const from = BrowserWindow.fromWebContents(e.sender), proj = projFrom(from), open = owned.at(kind, proj);
  if (at && typeof at === 'object' && [at.x, at.y, at.width, at.height].every(Number.isFinite)) openQuick(kind, at, from, proj);
  else if (at === 'show') openQuick(kind, null, from, proj);
  else if (at === null && open && from && from !== open && QT_KINDS[kind].shell && behind(open, from)) {
    toFront(open);
    return ownOut(proj);
  } else if (at === null && open && owned.hide(open)) tellOwned();
  return ownOut(proj).filter((k) => !(k === kind && at === null));
});

function openHitch(from: BrowserWindow | null, proj: string, still = false) {
  const open = owned.at('hitch', proj);
  if (open) {
    reveal(open);
    return open.focus();
  }
  const kept = savedBox(state.hitch);
  const here = kept && (!from || screen.getDisplayMatching(kept).id === screen.getDisplayMatching(from.getBounds()).id);
  const b = here ? kept : from ? fresh(from) : { width: 720, height: 420 };
  const w = newOwned('hitch', proj, '/hitch.html', { ...b, minWidth: 320, minHeight: 160, skipTaskbar: true, title: 'freeze log - Amethyst' }, still);
  const keep = () => {
    state.hitch = w.getBounds();
    save();
  };
  w.on('resized', () => (keep(), tellSize(w)));
  w.on('moved', keep);
  tellOwned();
}
ipc.handle('hitch-window', (e, on) => {
  const from = BrowserWindow.fromWebContents(e.sender), proj = projFrom(from);
  if (on === true) openHitch(from, proj);
  else if (on === null) owned.at('hitch', proj)?.close();
  return !!owned.at('hitch', proj) && on !== null;
});

function openGuide(proj: string, still = false) {
  const open = owned.at('fgguide', proj);
  if (open) {
    reveal(open);
    return open.focus();
  }
  const m = someMain(amIn(ownKey('', proj)));
  const width = 340, height = 360, b = m?.getBounds(), a = b && screen.getDisplayMatching(b).workArea;
  const at = b ? { x: Math.max(a!.x, Math.round(b.x + (b.width - width) / 2)), y: Math.max(a!.y, Math.round(b.y + (b.height - height) / 2)) } : {};
  newOwned('fgguide', proj, '/forget-guide.html', { ...at, width, height, minWidth: 240, minHeight: 160, skipTaskbar: true, title: "don't forget: how to write it" }, still);
}
ipc.handle('forget-guide', (e, on) => {
  const proj = projFrom(BrowserWindow.fromWebContents(e.sender));
  if (on === true) openGuide(proj);
  else if (on === null) owned.at('fgguide', proj)?.close();
});
function reopenOwned(kind: string, proj: string, from: BrowserWindow | null) {
  if (kind === 'forget') openForget(null, proj, true);
  else if (kind === 'hitch') openHitch(from, proj, true);
  else if (kind === 'fgguide') openGuide(proj, true);
  else openQuick(kind, null, from, proj, true);
}

const floaters = () => [...[...wins].filter(([, a]) => isPop(a)).map(([w]) => w), ...owned.floating()].filter((w) => !w.isDestroyed());
const kindOf = (w: BrowserWindow | null | undefined) => {
  const k = kindIn(owned.keyOf(w));
  if (k && k !== SITE) return k;
  const a = wins.get(w!);
  return a && isPop(a) ? placeOf(a).slice(4) : '';
};
function logName(w: BrowserWindow | null | undefined) {
  if (!w || dragger.isHint(w)) return w ? 'snap frame' : '';
  const a = wins.get(w);
  if (!a || !isExtra(a)) return kindOf(w) || a || '';
  const q = new URL(a, BASE).searchParams;
  return `${spares.has(w) ? 'spare' : kindOf(w) || 'window'} ${q.get('win')} of ${projOf(a)}`;
}

const hitchLog = hitch({ app, BrowserWindow, clipboard, ipc, powerMonitor,
 screen, shell, dir: DATA, ours, version: app.getVersion(), nameOf: (w) => logName(w), viewers: () => owned.winsOf('hitch'), server: () => server, target: front });

const down = new Map<BrowserWindow, BrowserWindow[]>();
function downWith(m: BrowserWindow) {
  const n = amOf(wins.get(m)!);
  const mine = floaters().filter((w) => w.isVisible() && (wins.has(w) ? amOf(wins.get(w)!) : amIn(owned.keyOf(w))) === n);
  mine.forEach((w) => w.hide());
  down.set(m, [...(down.get(m) || []), ...mine]);
}
function upWith(m: BrowserWindow) {
  const back = down.get(m) || [];
  down.delete(m);
  back.forEach((w) => !w.isDestroyed() && !w.isVisible() && !owned.gone(w) && !hiddenAway.has(w) && w.showInactive());
}

const away = new Map<string, BrowserWindow>();
const awayKey = (w: BrowserWindow | null | undefined) => {
  const k = kindOf(w), a = w && wins.get(w), o = owned.keyOf(w);
  if (k && o) return o;
  return k && a ? `${k}@${projOf(a)}` : k;
};
const awayFor = (a: string | undefined) => [...away.keys()].filter((k) => a && projIn(k) === addrProj(a)).map(kindIn);
function tellAway() {
  wins.forEach((a, w) => !w.isDestroyed() && !isExtra(a) && w.webContents.send('away', awayFor(a)));
  tellOwned();
}
function reveal(w: BrowserWindow | null | undefined) {
  const k = awayKey(w);
  if (!k || away.get(k) !== w) return;
  away.delete(k);
  w!.show();
  tellAway();
}
ipc.handle('window-away', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender), k = awayKey(w);
  if (!k || away.has(k)) return;
  away.set(k, w!);
  w!.once('closed', () => away.get(k) === w && (away.delete(k), tellAway()));
  w!.hide();
  tellAway();
});
const FRONT = "Add-Type -Name W -Namespace AmFront -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool SetForegroundWindow(IntPtr h); [DllImport(\"user32.dll\")] public static extern bool ShowWindowAsync(IntPtr h, int c); [DllImport(\"user32.dll\")] public static extern bool IsIconic(IntPtr h);'";
ipc.handle('focus-pid', (_e, pid) => {
  const n = Math.floor(Number(pid));
  if (!(n > 0) || process.platform !== 'win32') return false;
  const ps = `$p = Get-Process -Id ${n} -ErrorAction SilentlyContinue; if ($p -and $p.MainWindowHandle -ne 0) { ${FRONT}; if ([AmFront.W]::IsIconic($p.MainWindowHandle)) { [void][AmFront.W]::ShowWindowAsync($p.MainWindowHandle, 9) }; [void][AmFront.W]::SetForegroundWindow($p.MainWindowHandle) }`;
  return new Promise((res) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 10000 }, (err) => res(!err)));
});
ipc.handle('flash-frame', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (w && !w.isDestroyed() && !w.isFocused()) w.flashFrame(true);
});
ipc.handle('window-back', (e, kind, focus) => {
  const from = BrowserWindow.fromWebContents(e.sender), w = kind ? away.get(ownKey(String(kind), projFrom(from))) : from;
  if (!kind && from && (spares.has(from) || hiddenAway.has(from))) return void hitchLog(logName(from), `asked to show itself, refused: ${spares.has(from) ? 'it is a spare' : `its project is not shown (${atNow.get(amOf(wins.get(from) || '')) ?? 'none'} is)`}`);
  if (w && !w.isDestroyed() && (!w.isVisible() || focus)) hitchLog(logName(w), `shown on request${kind ? ` (${kind})` : ''}${focus ? ', focused' : ''}`);
  reveal(w);
  if (focus && w && !w.isDestroyed()) toFront(w);
});
ipc.handle('quick-of', (e) => {
  const from = BrowserWindow.fromWebContents(e.sender), at = from && wins.get(from);
  if (!at) return 0;
  const hit = [...wins].find(([w, a]) => w !== from && !w.isDestroyed() && !spares.has(w) && placeOf(a) === 'pop:quick' && projOf(a) === projOf(at));
  hitchLog(logName(from), `quick window of ${projOf(at)}: ${hit ? logName(hit[0]) + (hit[0].isVisible() ? ', on screen' : ', hidden') : 'none'}`);
  return hit ? Number(new URL(hit[1], BASE).searchParams.get('win')) || 0 : 0;
});
ipc.handle('solo-front', (e, kind) => {
  const from = BrowserWindow.fromWebContents(e.sender), at = from && wins.get(from);
  if (!at || !kind) return 0;
  const live = [...wins].filter(([w]) => !w.isDestroyed() && !spares.has(w));
  const addr = soloIn(live.map(([, a]) => a), String(kind), projOf(at));
  const w = addr && live.find(([, a]) => a === addr)![0];
  if (!w) return 0;
  if (String(kind).startsWith('activity-')) {
    const owner = activityOwner(addr, from);
    if (owner && w.getParentWindow() !== owner) w.setParentWindow(owner);
  }
  reveal(w);
  toFront(w);
  return Number(new URL(addr, BASE).searchParams.get('win')) || 0;
});
ipc.handle('away-list', (e) => awayFor(wins.get(BrowserWindow.fromWebContents(e.sender)!)));

function ground() {
  return /^#[0-9a-f]{6}$/i.test(state.ground || '') ? state.ground : '#000000';
}
ipc.on('ground', (_e, color) => {
  if (!/^#[0-9a-f]{6}$/i.test(String(color)) || color === state.ground) return;
  state.ground = color;
  save();
  for (const w of BrowserWindow.getAllWindows()) if (!dragger.isHint(w) && !notes.isToast(w)) w.setBackgroundColor(color);
});

const dragger = drags({ BrowserWindow, ipc, screen, kindOf, isExtra: (w) => !!wins.get(w) && isExtra(wins.get(w)!), anyMain, onScreen, fresh, log: (who, line) => hitchLog(who, line) });
const { tellSize, keepInView } = dragger;
ipc.handle('window-os', (e, what) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w || !wins.has(w) || isPop(wins.get(w)!)) return false;
  if (what === 'ask') return true;
  if (what === 'min') w.minimize();
  else if (what === 'max') w.isMaximized() ? w.unmaximize() : w.maximize();
});

const tellAll = (channel: string, value: unknown) => {
  for (const w of wins.keys()) if (!w.isDestroyed()) w.webContents.send(channel, value);
};
const updater = updates({ app, ipc, powerMonitor, state, save, tell: tellAll, closeAll: quitAll, src: SRC, data: DATA });
const leave = quitter<UtilityProcess>({
  server: () => server,
  flush: () => session.defaultSession.flushStorageData(),
  ask: (s: ServerPort) => s.postMessage('quit'),
  kill(s) {
    if (process.platform !== 'win32') return void s.kill();
    try {
      execSync(`taskkill /pid ${s.pid} /T /F`, { stdio: 'ignore', windowsHide: true });
    } catch {}
  },
  installing: updater.installing,
  install: updater.finish,
  exit: () => app.exit(0),
});
const usage = pings({ app, ipc, powerMonitor, state, save, tell: tellAll });
const tray = trays({ app, BrowserWindow, ipc, Menu, nativeImage, Tray, icon: ICON, quiet: process.argv.includes('--tray'), state, save, isToast: (w) => notes.isToast(w), comesBack: (w) => !owned.gone(w) && !hiddenAway.has(w), isMain: (w) => wins.has(w) && !isExtra(wins.get(w)!), mains, lastMain: liveLast, quitAll });

function closeAll() {
  closingAll = true;
  for (const w of wins.keys()) if (!w.isDestroyed()) w.close();
  closeQtermSpare();
  notes.closeToasts();
}
function quitAll() {
  remember();
  writeState();
  closeAll();
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_e, argv, cwd) => {
    const files = filesIn(argv, cwd);
    app.whenReady().then(() => {
      const back = tray.inTray();
      if (back) tray.fromTray();
      if (files.length) return giveFiles(files);
      if (back) return;
      const m = front();
      if (!m) return openWindow('/app');
      raise(m);
    });
  });
  app.whenReady().then(async () => {
    if (app.isPackaged && state.cacheVer !== app.getVersion()) {
      await session.defaultSession.clearCache();
      state.cacheVer = app.getVersion();
      save();
    }
    const ready = Date.now(), starting = ensureServer();
    serverUp = starting;
    const open = (state.open || []).filter((a) => typeof a === 'string' && a.startsWith('/app'));
    const mains = open.filter((a) => !isExtra(a));
    const loaded = (mains.length ? mains : ['/app']).map((addr, i) => new Promise<void>((up) => {
      const wc = openWindow(addr).webContents;
      wc.once('did-stop-loading', up);
      wc.once('destroyed', up);
      if (i === 0) wc.once('did-start-loading', () => starting.then((t) => hitchLog('app', t ? `start: server listening after ${t.up - ready} ms (forked at ${t.forked - ready} ms), windows loading at ${Date.now() - ready} ms` : `start: server already running, windows loading at ${Date.now() - ready} ms`)));
    }));
    try {
      updater.readLicense();
      await starting;
    } catch (e) {
      closingAll = true;
      dialog.showErrorBox('Amethyst could not start', String((e as Error).message || e));
      return app.quit();
    }
    await Promise.all(loaded);
    for (const addr of open.filter(isExtra)) openWindow(addr);
    setTimeout(warmQterm, 1500);
    tray.start();
    if (!app.isPackaged) return;
    updater.start();
    usage.start();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', leave.willQuit);
}
