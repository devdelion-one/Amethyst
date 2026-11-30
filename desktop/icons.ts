import { execFile } from 'child_process';
import { SHELL_EXES, shellFile } from './shellexe.ts';
import type { App, BrowserWindow, NativeImage, nativeImage } from 'electron';

interface IconDeps {
  app: App;
  nativeImage: typeof nativeImage;
  icon: string;
}

const whereExe = (exe: string) => new Promise<string | null>((done) => execFile('where', [exe], { windowsHide: true }, (err, out) => done(err ? null : String(out).split(/\r?\n/)[0].trim() || null)));
const selfExe = (exe: string) => new Promise<string | null>((done) => execFile(exe, ['-NoProfile', '-NonInteractive', '-Command', '(Get-Process -Id $PID).Path'], { windowsHide: true, timeout: 5000 }, (err, out) => done(err ? null : String(out).trim() || null)));

export default function shellIcons({ app, nativeImage, icon }: IconDeps) {
  const made = new Map<string, Promise<NativeImage | null>>();
  async function badged(kind: string) {
    const file = await shellFile(kind, whereExe, selfExe);
    if (!file) return null;
    const S = 32, B = 16;
    const base = (await app.getFileIcon(file, { size: 'large' })).resize({ width: S, height: S });
    const mark = nativeImage.createFromPath(icon).resize({ width: B, height: B });
    if (base.isEmpty() || mark.isEmpty()) return null;
    const px = Buffer.from(base.toBitmap()), m = mark.toBitmap();
    for (let y = 0; y < B; y++)
      for (let x = 0; x < B; x++) {
        const s = (y * B + x) * 4, d = ((S - B + y) * S + (S - B + x)) * 4, a = m[s + 3] / 255;
        for (let c = 0; c < 4; c++) px[d + c] = Math.round(m[s + c] + px[d + c] * (1 - a));
      }
    return nativeImage.createFromBitmap(px, { width: S, height: S });
  }
  const iconed = new WeakSet<BrowserWindow>();
  async function setShellIcon(w: BrowserWindow, kind: string | null | undefined) {
    if (process.platform !== 'win32') return;
    if (!kind || !SHELL_EXES[kind]) {
      if (iconed.delete(w) && !w.isDestroyed()) w.setIcon(icon);
      return;
    }
    if (!made.has(kind)) made.set(kind, badged(kind).catch(() => null));
    const img = await made.get(kind);
    if (img && !w.isDestroyed()) (w.setIcon(img), iconed.add(w));
  }
  return { setShellIcon };
}
