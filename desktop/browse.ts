import type { App, BrowserWindow, Session, WebContents } from 'electron';

interface BrowseDeps {
  app: App;
  BrowserWindow: typeof BrowserWindow;
  session: { fromPartition: (p: string) => Session };
  adopt: (w: BrowserWindow, from: BrowserWindow) => void;
}

const HARMLESS = new Set(['fullscreen', 'clipboard-sanitized-write']);
const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
function zoomBy(wc: WebContents, dir: number, host: () => WebContents | null) {
  const now = wc.getZoomFactor();
  const to = dir === 0 ? 1 : dir > 0 ? ZOOMS.find((z) => z > now + 0.001) : ZOOMS.findLast((z) => z < now - 0.001);
  if (!to) return;
  wc.setZoomFactor(to);
  const h = host();
  if (h && !h.isDestroyed()) h.send('browser-zoom', { id: wc.id, factor: to });
}

export default function browser({ app, BrowserWindow, session, adopt }: BrowseDeps) {
  function browsing(wc: WebContents, host: () => WebContents | null) {
    wc.setZoomMode('isolated');
    wc.on('before-input-event', (e, input) => {
      if (input.type !== 'keyDown') return;
      const zoom = input.control || input.meta ? ({ '+': 1, '=': 1, '-': -1, 0: 0 } as Record<string, number>)[input.key] : undefined;
      if (zoom !== undefined) zoomBy(wc, zoom, host);
      else if (input.key === 'F5' && input.control) wc.reloadIgnoringCache();
      else if (input.key === 'F5') wc.reload();
      else if (input.key === 'F12') wc.toggleDevTools();
      else return;
      e.preventDefault();
    });
    wc.on('zoom-changed', (_e, dir) => zoomBy(wc, dir === 'in' ? 1 : -1, host));
    wc.setWindowOpenHandler(({ url, frameName, features, disposition }) => {
      if (!/^https?:/i.test(url)) return { action: 'deny' };
      if (features || (frameName && frameName !== '_blank')) return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 680, webPreferences: { session: wc.session, sandbox: true, contextIsolation: true, nodeIntegration: false } } };
      const to = host();
      if (to && !to.isDestroyed()) to.send('browser-open', { url, from: wc.id, behind: disposition === 'background-tab' });
      return { action: 'deny' };
    });
    wc.on('did-create-window', (w) => {
      w.removeMenu();
      browsing(w.webContents, host);
      const to = host(), from = to && BrowserWindow.fromWebContents(to);
      if (from) adopt(w, from);
    });
  }
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-attach-webview', (_ev, prefs, params) => {
      delete prefs.preload;
      Object.assign(prefs, { nodeIntegration: false, contextIsolation: true, sandbox: true, webviewTag: false });
      params.partition = 'persist:browser';
    });
    if (wc.getType() === 'webview') browsing(wc, () => wc.hostWebContents);
  });
  app.whenReady().then(() => session.fromPartition('persist:browser').setPermissionRequestHandler((_wc, what, answer) => answer(HARMLESS.has(what))));
}
