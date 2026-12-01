import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { settle } from './update-state.ts';
import { accept, accepted, blocks, last, readRecord, versionOf } from './license-state.ts';
import type { LicenseRecord, LicenseText } from './license-state.ts';
import type { App, IpcMain, PowerMonitor } from 'electron';
import type { AppUpdater, CancellationToken } from 'electron-updater';
const require = createRequire(import.meta.url);

interface UpdateDeps {
  app: App;
  ipcMain: IpcMain;
  powerMonitor: PowerMonitor;
  ours: (url: string) => boolean;
  state: Record<string, any>;
  save: () => void;
  tell: (channel: string, value: unknown) => void;
  closeAll: () => void;
  src: string;
  data: string;
}

const FEED = { provider: 'github' as const, owner: 'devdelion-one', repo: 'Amethyst' };
const NOTES = `https://github.com/${FEED.owner}/${FEED.repo}/releases/tag/v`;
const OFTEN = 10 * 60 * 1000, MINUTE = 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
interface Update {
  status: string;
  version: string;
  next: string | null;
  percent: number;
  done: number;
  total: number;
  speed: number;
  stage: string;
  error: string;
  notes: string;
  checked: number;
  look: boolean;
  auto: boolean;
  started: string;
  license: string;
  looking: boolean;
}
const whyFailed = (e: any) => (/\b404\b/.test(e?.message) ? 'no release found' : /\b40[13]\b|rate limit/i.test(e?.message) ? 'GitHub said no for now, try again later' : /sha512|checksum/i.test(e?.message) ? 'the file came damaged' : 'couldn’t reach the update server');

export default function updates({ app, ipcMain, powerMonitor, ours, state, save, tell, closeAll, src, data }: UpdateDeps) {
  const update: Update = { status: app.isPackaged ? 'idle' : 'dev', version: app.getVersion(), next: null, percent: 0, done: 0, total: 0, speed: 0, stage: '', error: '', notes: NOTES, checked: state.update?.checked || 0, look: state.update?.look !== false, auto: !!state.update?.auto, started: state.update?.started && state.update.started !== app.getVersion() ? state.update.started : '', license: '', looking: false };
  let updater: AppUpdater | null = null, looking = false, looked = 0, wanted = false, stopDownload: CancellationToken | null = null, installing = false, sent = 0, noonTimer: NodeJS.Timeout | null = null;

  function tellUpdate(change: Partial<Update>, tick = false) {
    Object.assign(update, change);
    if (tick && Date.now() - sent < 200) return;
    sent = Date.now();
    tell('update', update);
  }
  const keepUpdate = () => ((state.update = { look: update.look, auto: update.auto, checked: update.checked, started: update.started }), save());

  function feed() {
    if (!app.isPackaged) return false;
    if (!updater) {
      updater = require('electron-updater').autoUpdater as AppUpdater;
      updater.autoDownload = false;
      updater.autoInstallOnAppQuit = false;
      updater.on('download-progress', (p) => tellUpdate({ percent: p.percent, done: p.transferred, total: p.total, speed: p.bytesPerSecond }, true));
      updater.setFeedURL(FEED);
    }
    return true;
  }

  async function look(asked = false) {
    if (looking || update.status === 'downloading' || !feed()) return;
    looking = true;
    looked = Date.now();
    if (asked) tellUpdate(update.status === 'ready' ? { looking: true } : { status: 'checking', stage: '', error: '' });
    try {
      const r = await updater!.checkForUpdates();
      const next = r?.isUpdateAvailable ? r.updateInfo.version : null;
      const { change, get } = settle(update, next, asked);
      if (get) Object.assign(update, change);
      else tellUpdate(change);
      keepUpdate();
      if (next) await licenseFor(next);
      tellUpdate({ license: newLicense()?.version || '' });
      if (get || wanted) download();
    } catch (e) {
      if (update.status === 'checking') tellUpdate({ status: 'failed', stage: 'look', error: whyFailed(e) });
    } finally {
      looking = wanted = false;
      if (update.looking) tellUpdate({ looking: false });
    }
  }

  function getNewest() {
    if (Date.now() - looked < MINUTE) return download();
    wanted = true;
    look(true);
  }

  async function download() {
    if (stopDownload || licensing || !update.next || !(update.status === 'available' || update.status === 'failed')) return;
    if (!licenses.has(update.next)) {
      licensing = true;
      await licenseFor(update.next);
      licensing = false;
      if (!licenses.has(update.next)) return void tellUpdate({ status: 'failed', stage: 'download', error: 'couldn’t read the new version’s license' });
    }
    const asks = newLicense();
    if (asks) return void (tellUpdate({ license: asks.version }), tellLicense());
    const stop = (stopDownload = new (require('builder-util-runtime').CancellationToken)());
    tellUpdate({ status: 'downloading', percent: 0, done: 0, total: 0, speed: 0, stage: '', error: '', started: update.next });
    keepUpdate();
    try {
      await updater!.downloadUpdate(stop);
      tellUpdate({ status: 'ready', percent: 100, done: update.total });
    } catch (e) {
      tellUpdate(stop.cancelled ? { status: 'available', started: '' } : { status: 'failed', stage: 'download', error: whyFailed(e) });
      if (stop.cancelled) keepUpdate();
    }
    stopDownload = null;
  }

  function installUpdate() {
    if (update.status !== 'ready') return;
    installing = true;
    closeAll();
  }

  function atNoon() {
    clearTimeout(noonTimer!);
    const last = new Date();
    last.setHours(12, 0, 0, 0);
    if ((last as any) > Date.now()) last.setDate(last.getDate() - 1);
    if (update.look && update.checked < +last) look();
    noonTimer = setTimeout(atNoon, +last + DAY - Date.now());
  }

  const asks = {
    state: () => update,
    seen: () => void (update.look && Date.now() - looked > OFTEN && look()),
    check: () => void look(true),
    download: () => void (update.status === 'failed' && update.stage === 'look' ? look(true) : getNewest()),
    cancel: () => stopDownload?.cancel(),
    install: installUpdate,
    set: ({ look: on, auto }: { look?: boolean; auto?: boolean } = {}) => {
      tellUpdate({ look: !!on, auto: !!auto });
      keepUpdate();
      if (update.auto) download();
    },
  };
  for (const [name, fn] of Object.entries(asks)) ipcMain.handle('update-' + name, (e, a) => (ours(e.senderFrame?.url || '') ? fn(a) : null));

  const LICENSE_AT = app.isPackaged ? path.join(src, 'LICENSE') : path.join(src, 'public-repo', 'LICENSE');
  const RECORD = path.join(path.dirname(data), 'license.json');
  const licenses = new Map<string, LicenseText | null>();
  let licensing = false;
  let ownLicense: LicenseText = { version: '', text: '' };
  let record: LicenseRecord = { accepted: [] }, unread = false;
  function readLicense() {
    const text = fs.readFileSync(LICENSE_AT, 'utf8').replace(/^﻿/, '');
    ownLicense = { version: versionOf(text), text };
    if (!ownLicense.version) throw new Error(`${LICENSE_AT} has no version on its second line`);
    try {
      record = readRecord(JSON.parse(fs.readFileSync(RECORD, 'utf8')));
    } catch (e) {
      unread = (e as NodeJS.ErrnoException).code !== 'ENOENT';
      if (unread) console.error(`${RECORD} can't be read, so it is not saved over: ${(e as Error).message}`);
    }
    if (app.isPackaged && !record.accepted.length) keepRecord(accept(record, ownLicense.version, new Date(), 'installer'));
  }
  function keepRecord(r: LicenseRecord) {
    record = r;
    if (unread) return;
    try {
      fs.mkdirSync(path.dirname(RECORD), { recursive: true });
      fs.writeFileSync(RECORD + '.tmp', JSON.stringify(record, null, 2));
      fs.renameSync(RECORD + '.tmp', RECORD);
    } catch (e) {
      console.error(`${RECORD} could not be saved: ${(e as Error).message}`);
    }
  }
  async function licenseFor(version: string) {
    if (licenses.has(version)) return;
    try {
      const r = await fetch(`https://github.com/${FEED.owner}/${FEED.repo}/releases/download/v${version}/LICENSE.txt`, { signal: AbortSignal.timeout(15000) });
      if (r.status === 404) return void licenses.set(version, null);
      if (!r.ok) return;
      const text = (await r.text()).replace(/^﻿/, '');
      licenses.set(version, versionOf(text) ? { version: versionOf(text), text } : null);
    } catch {}
  }
  const newLicense = () => (update.next ? blocks(licenses.get(update.next), record) : null);
  const licenseNow = () => {
    const lic = newLicense();
    return { version: ownLicense.version, text: ownLicense.text, accepted: accepted(record, ownLicense.version), last: last(record, ownLicense.version) || last(record), update: lic ? { next: update.next, version: lic.version, text: lic.text } : null, site: 'https://amethyst.run/license' };
  };
  const tellLicense = () => tell('license', licenseNow());
  const licenseAsks = {
    state: licenseNow,
    accept: ({ version }: { version?: string } = {}) => {
      const lic = newLicense();
      const via = lic && version === lic.version ? 'update' : version === ownLicense.version ? 'app' : null;
      if (!via) return licenseNow();
      keepRecord(accept(record, version!, new Date(), via));
      tellLicense();
      tellUpdate({ license: newLicense()?.version || '' });
      if (via === 'update') download();
      return licenseNow();
    },
  };
  for (const [name, fn] of Object.entries(licenseAsks)) ipcMain.handle('license-' + name, (e, a) => (ours(e.senderFrame?.url || '') ? fn(a) : null));

  return {
    readLicense,
    start() {
      feed();
      setTimeout(() => {
        if (update.look) look();
        atNoon();
        powerMonitor.on('resume', atNoon);
      }, 10000);
    },
    installing: () => installing,
    stay: () => void (installing = false),
    finish() {
      installing = false;
      updater!.quitAndInstall(true, true);
    },
  };
}
