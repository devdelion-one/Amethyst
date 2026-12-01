import { execFile } from 'child_process';
import { amIn, amOf, kindIn } from './addr.ts';
import { noticePlan } from './notice-state.ts';
import type { NoticeAm } from './notice-state.ts';
import type { FromServer } from '../server/base/port.ts';
import type { ReportRing as Ring } from '../public/base/types.ts';
import type { BrowserWindow, IpcMain, Notification, Rectangle, Screen, WebContents } from 'electron';

interface NoticeDeps {
  BrowserWindow: typeof BrowserWindow;
  Notification: typeof Notification;
  ipcMain: IpcMain;
  screen: Screen;
  base: string;
  icon: string;
  preload: string;
  ours: (url: string) => boolean;
  state: { places: Record<string, Rectangle | undefined>; ams?: Record<string, { addr: string } | undefined> };
  wins: Map<BrowserWindow, string>;
  spares: Set<BrowserWindow>;
  isPop: (addr: string) => boolean;
  placeOf: (addr: string) => string;
  keyOf: (w: BrowserWindow | null | undefined) => string;
  mainOf: (n: number) => BrowserWindow | null;
  someMain: (am?: number) => BrowserWindow | null;
  front: () => BrowserWindow | null;
  openWindow: (addr: string) => BrowserWindow;
  inTray: () => boolean;
  fromTray: () => void;
}

const TOAST = { w: 300, h: 76, gap: 8, max: 4, ms: 10000 };
type Card = { h: number; w: number; asker: WebContents | null; timer?: NodeJS.Timeout; disp?: number };
type ToastOpts = { page?: string; width?: number; focusable?: boolean; sized?: boolean; disp?: number; force?: boolean };
const RING_ID = /^[a-z0-9]{1,24}$/;
const cut = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
function ringOf(r: FromServer['report']): Ring | null {
  if (!r || !RING_ID.test(String(r.id))) return null;
  const why = r.why === 'asks' || r.why === 'error' || r.why === 'cold' ? r.why : 'done';
  const ask = r.ask && typeof r.ask === 'object' ? { q: cut(r.ask.q, 300), options: (Array.isArray(r.ask.options) ? r.ask.options : []).slice(0, 8).map((o: unknown) => cut(o, 40)).filter(Boolean) } : null;
  return { id: String(r.id), code: cut(r.code, 12), title: cut(r.title, 80), line: cut(r.line, 300), text: String(r.text ?? '').slice(0, 1200), why, am: Math.max(1, Math.floor(+r.am) || 1), ask, ...(r.why === 'cold' && Number.isFinite(Number(r.until)) && Number(r.until) > 0 ? { until: Number(r.until) } : {}) };
}
const RING_WORD = { done: 'is ready', error: 'failed', asks: 'asks you', cold: 'runs out of cache' };
const NOTICE = { w: 380, h: 120 };
const QUIET_PS = `$t=(Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings' -Name NOC_GLOBAL_SETTING_TOASTS_ENABLED -ErrorAction SilentlyContinue).NOC_GLOBAL_SETTING_TOASTS_ENABLED; Add-Type -Namespace Am -Name Q -MemberDefinition '[DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int s);'; $n=0; [void][Am.Q]::SHQueryUserNotificationState([ref]$n); "t=$t n=$n"`;
function hushNow(): Promise<boolean> {
  return new Promise((done) =>
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', QUIET_PS], { timeout: 6000, windowsHide: true }, (err, out) => {
      const t = /t=(\d*)/.exec(String(out))?.[1], n = Number(/n=(\d+)/.exec(String(out))?.[1]);
      done(!err && (t === '0' || [1, 2, 3, 4, 6, 7].includes(n)));
    }),
  );
}

export default function notices({ BrowserWindow, Notification, ipcMain, screen, base, icon, preload, ours, state, wins, spares, isPop, placeOf, keyOf, mainOf, someMain, front, openWindow, inTray, fromTray }: NoticeDeps) {
  const toasts: BrowserWindow[] = [];
  const cards = new Map<BrowserWindow, Card>();
  let noticeMain = false;
  const dispFor = (c: Card | undefined) => (c?.disp == null || noticeMain ? null : screen.getAllDisplays().find((d) => d.id === c.disp)) || screen.getPrimaryDisplay();
  function placeToasts() {
    const tops = new Map<number, number>();
    for (const w of toasts.slice().reverse()) {
      const c = cards.get(w)!, d = dispFor(c), a = d.workArea;
      const y = (tops.get(d.id) ?? a.y + a.height - 12) - c.h;
      w.setBounds({ x: a.x + a.width - c.w - 12, y, width: c.w, height: c.h });
      tops.set(d.id, y - TOAST.gap);
    }
  }
  function closeToasts() {
    toasts.slice().forEach((w) => !w.isDestroyed() && w.close());
  }
  ipcMain.handle('forget-toast', (e, o) => {
    if (!ours(e.senderFrame?.url || '') || !o || typeof o.text !== 'string') return;
    const q = new URLSearchParams({ t: o.text.slice(0, 200), v: String(Math.min(3, Math.max(1, Math.floor(+o.level) || 1))) });
    if (/^[a-z0-9]{1,24}$/.test(o.id)) q.set('id', o.id), q.set('a', String(o.again || '').slice(0, 12));
    const usage = o.from === 'usage';
    if (usage) q.set('k', 'usage');
    return !!toast(e.sender, TOAST.h, TOAST.ms, q.toString(), usage ? 'usage' : "don't forget");
  });
  ipcMain.handle('forget-list', (e, list) => {
    if (!ours(e.senderFrame?.url || '') || !list || typeof list !== 'object') return;
    const id = (x: string) => (/^[a-z0-9]{1,24}$/.test(x) ? x : '');
    const items = (Array.isArray(list.items) ? list.items : []).slice(0, 8).map((i: any) => ({ id: id(i?.id), text: String(i?.text ?? '').slice(0, 200), time: String(i?.time ?? '').slice(0, 8) }));
    const more = Math.max(0, Math.floor(+list.more) || 0);
    const h = items.length ? 66 + items.length * 24 + (more ? 18 : 0) : 96;
    toast(e.sender, h, 20000, 'l=' + encodeURIComponent(JSON.stringify({ items, more })));
  });
  function toast(asker: WebContents | null, h: number, ms: number, query: string, title = "don't forget", o: ToastOpts = {}) {
    if (!o.force && BrowserWindow.getAllWindows().some((x) => x.isFocused() && !toasts.includes(x) && kindIn(keyOf(x)) !== 'forget')) return null;
    if (toasts.length >= TOAST.max) toasts[0].close();
    const width = o.width || TOAST.w;
    const w = new BrowserWindow({
      width,
      height: h,
      frame: false,
      resizable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: !!o.focusable,
      show: false,
      title,
      webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    w.setAlwaysOnTop(true, 'screen-saver');
    w.removeMenu();
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.on('will-navigate', (ev) => ev.preventDefault());
    toasts.push(w);
    const timer = ms > 0 ? setTimeout(() => !w.isDestroyed() && w.close(), ms) : undefined;
    cards.set(w, { h, w: width, asker, timer, disp: o.disp });
    if (o.sized) setTimeout(() => !w.isDestroyed() && !w.isVisible() && w.showInactive(), 2500);
    else w.once('ready-to-show', () => w.showInactive());
    w.on('closed', () => {
      clearTimeout(timer);
      toasts.splice(toasts.indexOf(w), 1);
      cards.delete(w);
      placeToasts();
    });
    placeToasts();
    w.loadURL(base + (o.page || '/forget-toast.html') + '?' + query);
    return w;
  }
  ipcMain.on('forget-toast-act', (e, what) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (!ours(e.senderFrame?.url || '')) return;
    const key = keyOf(w);
    if (kindIn(key) === 'forget' && what === 'settings') {
      const m = someMain(amIn(key));
      if (!m) return;
      if (inTray()) fromTray();
      m.webContents.send('forget-act', 'settings');
      if (m.isMinimized()) m.restore();
      m.show();
      return m.focus();
    }
    if (!toasts.includes(w!)) return;
    if (what === 'hold') return clearTimeout(cards.get(w!)!.timer);
    const asker = cards.get(w!)!.asker, main = !!asker && !asker.isDestroyed() && BrowserWindow.fromWebContents(asker);
    w!.close();
    const answer = /^(again|ok|done):[a-z0-9]{1,24}$/.test(what) || /^confirm:[a-z0-9]{1,24}(,[a-z0-9]{1,24}){0,7}$/.test(what);
    if ((['add', 'settings'].includes(what) || answer) && main) main.webContents.send('forget-act', what);
    if (!['add', 'settings'].includes(what)) return;
    if (inTray()) fromTray();
    const t = main || front();
    if (!t) return;
    if (t.isMinimized()) t.restore();
    t.show();
    t.focus();
  });

  let cacheNotice = true;
  const rings = new Map<string, Notification>();
  const ringWins = new Map<string, Set<BrowserWindow>>();
  const ringAm = new Map<BrowserWindow, number>();
  let hush: { at: number; on: Promise<boolean> } | null = null;
  function hushed(): Promise<boolean> {
    if (process.platform !== 'win32') return Promise.resolve(false);
    if (hush && Date.now() - hush.at < 60e3) return hush.on;
    hush = { at: Date.now(), on: hushNow() };
    return hush.on;
  }
  function unring(id: string, tell = true) {
    rings.get(id)?.close();
    rings.delete(id);
    const ws = ringWins.get(id);
    ringWins.delete(id);
    for (const w of ws || []) if (!w.isDestroyed()) w.close();
    if (tell) for (const w of wins.keys()) if (!w.isDestroyed()) w.webContents.send('report-unring', id);
  }
  const shownOf = (n: number) => {
    if (inTray()) return null;
    const all = [...wins].filter(([w, a]) => !w.isDestroyed() && !spares.has(w) && !isPop(a) && amOf(a) === n && w.isVisible() && !w.isMinimized()).map(([w]) => w);
    return all.find((w) => w.isFocused()) || all.find((w) => w === mainOf(n)) || all[0] || null;
  };
  function lookOf(n: number): NoticeAm & { w: BrowserWindow | null } {
    const shown = shownOf(n), main = mainOf(n), w = shown || main;
    const kept = n > 1 && !w ? state.places[placeOf(state.ams?.[n]?.addr || '')] : null;
    const box = w ? w.getNormalBounds() : kept && Number.isFinite(kept.x) ? { x: kept.x, y: kept.y, width: kept.width, height: kept.height } : null;
    return { n, shown: !!shown, open: !!main, disp: box ? screen.getDisplayMatching(box).id : null, w };
  }
  function ringReport(raw: FromServer['report']) {
    const r = ringOf(raw);
    if (!r || (r.why === 'cold' && !cacheNotice)) return;
    unring(r.id, false);
    const ams = [lookOf(r.am)];
    const send = (q: boolean) => {
      const plan = noticePlan(ams, { hushed: q, main: noticeMain, primary: screen.getPrimaryDisplay().id });
      for (const n of plan.inApp) inApp({ ...r, am: n }, ams.find((x) => x.n === n)!.w);
      let native = plan.native;
      for (const t of plan.toasts) if (!ringToast(r, t.n, t.disp)) native = true;
      if (native) ringNative(r);
    };
    if (ams.every((x) => x.shown)) return send(false);
    hushed().then(send);
  }
  function ringToast(r: Ring, n: number, disp: number) {
    const q = new URLSearchParams({ id: r.id, w: r.why, l: r.line, c: r.code, t: r.title, am: String(n), ...(r.until ? { u: String(r.until) } : {}) });
    const w = toast(null, r.why === 'asks' || r.why === 'cold' || r.text ? NOTICE.h : 80, 0, q.toString(), `${r.code} ${RING_WORD[r.why]} - Amethyst`, { page: '/notice.html', width: NOTICE.w, focusable: true, sized: true, disp, force: true });
    if (!w) return false;
    const set = ringWins.get(r.id) || ringWins.set(r.id, new Set()).get(r.id)!;
    set.add(w);
    ringAm.set(w, n);
    w.on('closed', () => {
      ringWins.get(r.id)?.delete(w);
      if (!ringWins.get(r.id)?.size) ringWins.delete(r.id);
      ringAm.delete(w);
    });
    return true;
  }
  const ringOfWin = (w: BrowserWindow | null) => [...ringWins].find(([, x]) => !!w && x.has(w))?.[0] || '';
  ipcMain.on('cache-notice', (e, v) => {
    if (ours(e.senderFrame?.url || '')) cacheNotice = v !== false;
  });
  ipcMain.on('notice-screen', (e, v) => {
    if (!ours(e.senderFrame?.url || '')) return;
    const main = v === 'main';
    if (main === noticeMain) return;
    noticeMain = main;
    if (main) for (const ws of ringWins.values()) [...ws].slice(1).forEach((w) => !w.isDestroyed() && w.close());
    placeToasts();
  });
  ipcMain.on('ring-act', (e, what, n) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (!w || !ours(e.senderFrame?.url || '') || !toasts.includes(w)) return;
    const c = cards.get(w)!;
    if (what === 'size') {
      const a = dispFor(c).workArea, h = Math.max(40, Math.min(Math.round(+n) || c.h, a.height - 24));
      if (h !== c.h || !w.isVisible()) {
        c.h = h;
        placeToasts();
      }
      if (!w.isVisible()) w.showInactive();
      return;
    }
    const id = ringOfWin(w);
    if (what === 'go' && id) goToChat(id, ringAm.get(w) || Math.max(1, Math.floor(+n) || 1));
    if (what === 'go' || what === 'close') w.close();
  });
  ipcMain.on('report-seen', (e, id) => {
    if (!ours(e.senderFrame?.url || '') || !RING_ID.test(String(id))) return;
    unring(String(id));
  });
  function ringNative(r: Ring) {
    if (!Notification.isSupported()) return inApp(r, null);
    rings.get(r.id)?.close();
    const n = new Notification({
      id: 'amethyst-' + r.id,
      title: `${r.code} ${RING_WORD[r.why]}${r.title ? ': ' + r.title : ''}`,
      body: (r.why === 'asks' ? r.ask?.q || r.line : r.line).replace(/^\s*`{3}.*$/, '') || (r.why === 'error' ? 'something went wrong' : 'finished'),
      icon,
      actions: [{ type: 'button' as const, text: 'go to' }],
    });
    rings.set(r.id, n);
    const done = () => rings.get(r.id) === n && rings.delete(r.id);
    n.on('click', () => (done(), goToChat(r.id, r.am)));
    n.on('action', () => (done(), goToChat(r.id, r.am)));
    n.on('close', (d: any) => d?.reason !== 'timedOut' && done());
    n.on('failed', () => (done(), inApp(r, null)));
    n.show();
    if (r.until) setTimeout(() => rings.get(r.id) === n && (n.close(), done()), Math.max(0, r.until - Date.now())).unref?.();
  }
  function inApp(r: Ring, w: BrowserWindow | null) {
    const t = w || someMain(r.am);
    if (!t) return;
    t.webContents.send('report-ring', r);
    if (!t.isFocused()) t.flashFrame(true);
  }
  function goToChat(id: string, am: number) {
    if (inTray()) fromTray();
    let w = mainOf(am);
    if (!w && am > 1 && state.ams?.[am]?.addr) w = openWindow(state.ams[am].addr);
    w ||= someMain();
    if (!w) w = openWindow('/app');
    const t = w;
    if (t.isMinimized()) t.restore();
    t.show();
    t.focus();
    if (t.webContents.isLoading()) t.webContents.once('did-stop-loading', () => !t.isDestroyed() && t.webContents.send('report-go', id));
    else t.webContents.send('report-go', id);
  }
  ipcMain.on('report-open', (e, id, am) => {
    if (!ours(e.senderFrame?.url || '') || !RING_ID.test(String(id))) return;
    goToChat(String(id), Math.max(1, Math.floor(+am) || 1));
  });

  return { isToast: (w: BrowserWindow) => toasts.includes(w), closeToasts, ringReport, unring };
}
