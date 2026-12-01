import type { App, BrowserWindow, IpcMain, Menu, nativeImage, Tray } from 'electron';

export type TrayState = { tray?: { on?: boolean; login?: boolean; told?: boolean } };
interface TrayDeps {
  app: App;
  BrowserWindow: typeof BrowserWindow;
  ipcMain: IpcMain;
  Menu: typeof Menu;
  nativeImage: typeof nativeImage;
  Tray: typeof Tray;
  icon: string;
  quiet: boolean;
  ours: (url: string) => boolean;
  state: TrayState;
  save: () => void;
  isToast: (w: BrowserWindow) => boolean;
  comesBack: (w: BrowserWindow) => boolean;
  isMain: (w: BrowserWindow) => boolean;
  mains: () => BrowserWindow[];
  lastMain: () => BrowserWindow | null;
  quitAll: () => void;
}

export default function trays({ app, BrowserWindow, ipcMain, Menu, nativeImage, Tray, icon, quiet, ours, state, save, isToast, comesBack, isMain, mains, lastMain, quitAll }: TrayDeps) {
  const prefs = () => ({ on: true, login: true, told: false, ...state.tray });
  let tray: Tray | null = null;
  let hidden: BrowserWindow[] = [];
  const inTray = () => quiet || hidden.some((w) => !w.isDestroyed());
  function make() {
    if (tray) return;
    tray = new Tray(process.platform === 'win32' ? icon : nativeImage.createFromPath(icon).resize({ width: 16, height: 16 }));
    tray.setToolTip('Amethyst');
    tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open Amethyst', click: fromTray }, { type: 'separator' }, { label: 'Quit Amethyst', click: quitAll }]));
    tray.on('click', fromTray);
  }
  function toTray() {
    hidden = BrowserWindow.getAllWindows().filter((w) => w.isVisible() && !isToast(w));
    for (const w of hidden) w.hide();
    make();
    if (prefs().told) return;
    tray!.displayBalloon({ iconType: 'info', title: 'Amethyst', content: 'Amethyst is still running in the tray' });
    state.tray = { ...prefs(), told: true };
    save();
  }
  function fromTray() {
    const back = hidden.filter((w) => !w.isDestroyed() && comesBack(w));
    hidden = [];
    quiet = false;
    if (!back.some(isMain)) back.push(...mains());
    for (const w of back) w.show();
    const m = lastMain() || back.find(isMain);
    if (m) (m.isMinimized() && m.restore(), m.focus());
  }
  const login = () => app.isPackaged && app.setLoginItemSettings({ openAtLogin: prefs().login, name: 'Amethyst', args: ['--tray'] });
  ipcMain.handle('tray-state', (e) => (ours(e.senderFrame?.url || '') ? { on: prefs().on, login: prefs().login } : null));
  ipcMain.handle('tray-set', (e, c) => {
    if (!ours(e.senderFrame?.url || '')) return null;
    state.tray = { ...prefs(), ...(c && 'on' in c ? { on: !!c.on } : {}), ...(c && 'login' in c ? { login: !!c.login } : {}) };
    save();
    login();
    if (prefs().on) make();
    else if (tray && !inTray()) (tray.destroy(), (tray = null));
    return { on: prefs().on, login: prefs().login };
  });

  return {
    on: () => prefs().on,
    quiet: () => quiet,
    inTray,
    tuck: (w: BrowserWindow) => void hidden.push(w),
    toTray,
    fromTray,
    start() {
      if (prefs().on || quiet) make();
      login();
    },
  };
}
