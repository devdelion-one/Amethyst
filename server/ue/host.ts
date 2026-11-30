import fs from 'fs';
import { HttpError } from '../base/http.ts';
import { recordExplorer } from '../base/host.ts';

const FAKE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

export const hasFakeEditor = () => !!process.env.MIND_FAKE_UE_EDITOR;
export const fakePid = () => Number(process.env.MIND_FAKE_UE_PID) || 4242;

export function fakeEditorOpen() {
  const v = process.env.MIND_FAKE_UE_EDITOR || '';
  if (v === '1' || v === '0') return v === '1';
  try {
    const t = fs.readFileSync(v, 'utf8').trim();
    return t === '1' || t === 'stay';
  } catch {
    return false;
  }
}

export function fakeEditorProc() {
  if (!hasFakeEditor()) return null;
  return fakeEditorOpen() ? { open: true, started: 0, pid: fakePid() } : { open: false, started: 0, pid: 0 };
}

export function fakeRequestClose(): 'sent' | 'gone' | null {
  const fake = process.env.MIND_FAKE_UE_EDITOR;
  if (!fake) return null;
  if (fake === '0') return 'gone';
  if (fake === '1') return 'sent';
  try {
    const t = fs.readFileSync(fake, 'utf8').trim();
    if (t === '1') {
      fs.writeFileSync(fake, '0');
      return 'sent';
    }
    if (t === 'stay') return 'sent';
    return 'gone';
  } catch {
    return 'gone';
  }
}

export const editorClosePollMs = () => (hasFakeEditor() ? 50 : 500);
export const fakeEnginesRaw = () => process.env.MIND_FAKE_UE_ENGINES || '';
export const fakeEngines = <T>(): T | null => {
  const raw = fakeEnginesRaw();
  return raw ? (JSON.parse(raw) as T) : null;
};
export const fakeUbt = () => process.env.MIND_FAKE_UBT || '';
export const hasFakeUbt = () => !!process.env.MIND_FAKE_UBT;
export const recordEditorLaunch = (uprojectPath: string, exe: string, args: string[], linkFile: string) =>
  recordExplorer(`ue-editor:${uprojectPath}\n${JSON.stringify({ exe, args, link: linkFile })}\n`);
export const fakeAssets = () => process.env.MIND_FAKE_UE_ASSETS || '';

export async function fakeWindowScreenshot(outFile: string) {
  const fake = process.env.MIND_FAKE_UE_SCREENSHOT;
  if (!fake) return null;
  if (fake === 'minimized') throw new HttpError(409, 'Unreal Editor window is minimized; restore it before taking a window screenshot');
  if (fake === 'nowindow') throw new HttpError(409, 'Unreal Editor has no visible main window yet');
  await fs.promises.writeFile(outFile, FAKE_PNG);
  return { path: outFile, width: 1, height: 1, mode: 'window' as const };
}
