import { intoView, sizeBox, WAIT, zoneBox, zoneOf } from './snap.ts';
import type { BrowserWindow, IpcMain, Point, Rectangle, Screen } from 'electron';

interface DragDeps {
  BrowserWindow: typeof BrowserWindow;
  ipcMain: IpcMain;
  screen: Screen;
  ours: (url: string) => boolean;
  kindOf: (w: BrowserWindow | null | undefined) => string;
  isExtra: (w: BrowserWindow) => boolean;
  anyMain: () => boolean;
  onScreen: (b: Rectangle) => boolean;
  fresh: (from: BrowserWindow) => Rectangle;
  log: (who: string, line: string) => void;
}

const VIOLET = '#b994ec';

export default function drags({ BrowserWindow, ipcMain, screen, ours, kindOf, isExtra, anyMain, onScreen, fresh, log }: DragDeps) {
  function sizeFor(w: BrowserWindow, k: number) {
    const b = w.getBounds();
    return sizeBox(screen.getDisplayMatching(b).workArea, b, k, w.getMinimumSize());
  }
  const sizeNow = (w: BrowserWindow) => {
    const b = w.getBounds();
    return [1, 2, 4].find((k) => { const s = sizeFor(w, k); return Math.abs(s.width - b.width) <= 2 && Math.abs(s.height - b.height) <= 2; }) || 0;
  };
  const ownSize = new WeakMap<BrowserWindow, Rectangle>();
  const sizable = (w: BrowserWindow | null | undefined) => !!kindOf(w) || (!!w && isExtra(w));
  const tellSize = (w: BrowserWindow) => {
    if (w.isDestroyed() || !sizable(w)) return;
    const k = sizeNow(w);
    if (!k) ownSize.set(w, w.getBounds());
    w.webContents.send('size', k);
  };
  ipcMain.handle('size-now', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    return ours(e.senderFrame?.url || '') && w && sizable(w) ? sizeNow(w) : 0;
  });
  ipcMain.handle('window-size', (e, k) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (!ours(e.senderFrame?.url || '') || !w || !sizable(w) || ![1, 2, 4].includes(k)) return;
    w.setBounds(sizeFor(w, k));
    w.emit('resized');
  });
  const unzoomed = new WeakMap<BrowserWindow, Rectangle>();
  ipcMain.handle('window-zoom', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (!ours(e.senderFrame?.url || '') || !w || !kindOf(w)) return;
    const back = unzoomed.get(w) || ownSize.get(w);
    unzoomed.delete(w);
    if (sizeNow(w) === 1) w.setBounds(back && onScreen(back) ? back : fresh(w));
    else (unzoomed.set(w, w.getBounds()), w.setBounds(sizeFor(w, 1)));
    w.emit('resized');
  });

  function keepInView(w: BrowserWindow) {
    if (w.isMaximized() || w.isFullScreen()) return;
    const box = intoView(w.getBounds(), screen.getAllDisplays().map((d) => d.workArea));
    if (box) (w.setBounds(box), log(kindOf(w), 'brought back on screen'));
  }

  let hint: BrowserWindow | null = null, hintColor = VIOLET, hintBox: Rectangle | null = null;
  function ensureHint() {
    if ((hint && !hint.isDestroyed()) || !anyMain()) return;
    hint = new BrowserWindow({ width: 200, height: 200, frame: false, transparent: true, focusable: false, skipTaskbar: true, resizable: false, hasShadow: false, show: false, alwaysOnTop: true });
    hint.setIgnoreMouseEvents(true);
    hint.webContents.on('did-start-loading', () => (hintColor = VIOLET));
    hintColor = VIOLET;
    hintBox = null;
    hint.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<body style="margin:0;--c:${VIOLET};--b:${VIOLET}24"><div style="position:fixed;inset:0;box-sizing:border-box;border:2px solid var(--c);border-radius:8px;background:var(--b)"></div>`));
  }
  function dropHint() {
    if (hint && !hint.isDestroyed()) hint.destroy();
    hint = null;
  }
  function showHint(box: Rectangle | '' | null) {
    if (!hint || hint.isDestroyed()) return;
    if (box && hintBox && (['x', 'y', 'width', 'height'] as const).every((k) => box[k] === hintBox![k])) return;
    if (!box && !hintBox) return;
    hintBox = box || null;
    if (!box) return hint.hide();
    hint.setBounds(box);
    hint.showInactive();
  }
  function boxAt(g: any, p: Point) {
    const d = screen.getDisplayNearestPoint(p), { z: raw, shared } = zoneOf(p, d.bounds, g.all), now = performance.now();
    if (raw !== g.first) g.first = null;
    if (raw !== g.zone) (g.zone = raw, (g.since = now));
    const z = g.moved && raw !== g.first ? raw : '';
    g.waiting = !!z && shared && now - g.since < WAIT;
    return z && !g.waiting ? zoneBox(d.workArea, z, g.w.getMinimumSize()) : null;
  }
  function place(g: any, p: Point) {
    g.moved ||= Math.hypot(p.x - g.from.x, p.y - g.from.y) > 3;
    const t = performance.now();
    g.w.setBounds({ x: g.b.x + p.x - g.from.x, y: g.b.y + p.y - g.from.y, width: g.b.width, height: g.b.height });
    g.slow = Math.max(g.slow, performance.now() - t);
    g.done++;
    g.due = false;
  }
  function tick(g: any) {
    if ((!g.due && !g.waiting) || g.w.isDestroyed()) return;
    const p = screen.getCursorScreenPoint();
    if (g.due) place(g, p);
    const box = boxAt(g, p);
    if (box) g.shown = true;
    showHint(box);
  }
  let drag: any = null;
  function endDrag() {
    const g = drag;
    if (!g) return null;
    drag = null;
    clearInterval(g.timer);
    if (!g.w.isDestroyed()) (g.w.off('closed', g.stop), g.w.webContents.off('did-start-loading', g.stop));
    showHint(null);
    log(g.kind, `drag: ${Date.now() - g.t0} ms, ${g.got} moves received, ${g.done} applied, slowest setBounds ${g.slow.toFixed(1)} ms, snap frame ${g.shown ? 'shown' : 'not shown'}`);
    return g;
  }
  ipcMain.on('window-drag', (e, phase, color) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (!ours(e.senderFrame?.url || '') || !w || !kindOf(w)) return;
    if (phase === 'start') {
      endDrag();
      ensureHint();
      color = /^#[0-9a-f]{6}$/i.test(color) ? color : VIOLET;
      if (color !== hintColor && hint) {
        hintColor = color;
        hint.webContents.executeJavaScript(`document.body.style.setProperty('--c','${color}');document.body.style.setProperty('--b','${color}24')`).catch(() => {});
      }
      const p = screen.getCursorScreenPoint(), all = screen.getAllDisplays().map((d) => d.bounds);
      const g: any = { w, kind: kindOf(w), from: p, b: w.getBounds(), all, moved: false, due: false, zone: '', since: 0, waiting: false, t0: Date.now(), got: 0, done: 0, slow: 0, shown: false };
      g.first = zoneOf(p, screen.getDisplayNearestPoint(p).bounds, all).z;
      g.stop = () => drag === g && endDrag();
      g.timer = setInterval(() => tick(g), 16);
      w.once('closed', g.stop);
      w.webContents.once('did-start-loading', g.stop);
      drag = g;
      return;
    }
    if (!drag || drag.w !== w || w.isDestroyed()) return;
    if (phase === 'move') return void (drag.got++, (drag.due = true));
    const g = endDrag(), p = screen.getCursorScreenPoint();
    if (g.due) place(g, p);
    const box = phase === 'end' && boxAt(g, p);
    if (box) w.setBounds(box);
    else keepInView(w);
    w.emit('resized');
  });

  return { ensureHint, dropHint, isHint: (w: BrowserWindow | null | undefined) => !!w && w === hint, tellSize, keepInView };
}
