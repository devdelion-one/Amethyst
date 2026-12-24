import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { HttpError } from '../base/http.ts';
import { readJsonAsync, replace, unBom } from '../base/util.ts';
import { guard, samePath as sameDir, WIN } from '../base/paths.ts';
import { UE_CONFIGS as CONFIGS } from '../../public/ue/configs.ts';
import { network } from '../base/open.ts';
import * as asks from './ask.ts';
import { absIn, chosenUproject } from '../base/elsewhere.ts';
import { unrealProjects } from './projects.ts';
import * as gate from '../base/runs.ts';
import { fakeEngines, fakeEnginesRaw, hasFakeUbt } from './host.ts';

interface Engine {
  id: string;
  dir: string;
  from?: string;
  how?: string;
}
interface Target {
  name: string;
  type: string;
}
interface Found {
  uproject: string;
  path: string;
  name: string;
  assoc: string;
  engine: Engine | null;
  targets: Target[];
  engines: Engine[];
  found: string[];
  why: string | null;
  detail: string;
  ok: boolean;
}

const TARGET_NAME = /^[\p{L}_][\p{L}\p{N}_]*$/u;

const bat = (dir: string) => path.join(dir, 'Engine', 'Build', 'BatchFiles', 'Build.bat');
const isEngine = (dir: string) => fs.existsSync(bat(dir));

const regQuery = (args: string[]) => new Promise<string>((res) => execFile('reg', ['query', ...args], { windowsHide: true }, (err, out) => res(err ? '' : String(out))));

const FIND_TTL = 2000;
const findCache = new Map<string, { at: number; root: string; value: Found }>();
function clearFindCache(root?: string) {
  if (!root) return void findCache.clear();
  for (const [k, v] of findCache) if (sameDir(v.root, root)) findCache.delete(k);
}
const cloneFound = (f: Found): Found => ({ ...f, targets: [...f.targets], engines: [...f.engines], found: [...f.found] });

let addedFile = '';
let okFile = '';
const init = (dataDir: string) => {
  addedFile = path.join(dataDir, 'ue-engines.json');
  okFile = path.join(dataDir, 'ue-ok.json');
  clearFindCache();
};
async function readAdded(): Promise<string[]> {
  const list = await readJsonAsync(addedFile, []);
  return Array.isArray(list) ? list.filter((d) => typeof d === 'string' && path.isAbsolute(d)) : [];
}
async function writeAdded(list: string[]) {
  await replace(addedFile, JSON.stringify(list, null, 2) + '\n');
  clearFindCache();
}
type Ok = { project: string; engine: string };
async function readOk(): Promise<Ok[]> {
  const list = await readJsonAsync(okFile, []);
  return Array.isArray(list) ? list.filter((x) => typeof x?.project === 'string' && typeof x?.engine === 'string') : [];
}
let okWrite: Promise<unknown> = Promise.resolve();
const changeOk = (change: (list: Ok[]) => Ok[]) => {
  const next = okWrite.then(async () => {
    await replace(okFile, JSON.stringify(change(await readOk()), null, 2) + '\n');
    clearFindCache();
  });
  okWrite = next.catch(() => {});
  return next;
};
const allowOk = (project: string, engine: string) => changeOk((all) => [...all.filter((x) => !sameDir(x.project, project) || !sameDir(x.engine, engine)), { project, engine }]);
async function versionOf(dir: string) {
  const v = await readJsonAsync(path.join(dir, 'Engine', 'Build', 'Build.version'), null);
  return Number.isInteger(v?.MajorVersion) && Number.isInteger(v?.MinorVersion) ? `${v.MajorVersion}.${v.MinorVersion}` : '';
}

let known: Engine[] | null = null;
async function engines(again = false): Promise<Engine[]> {
  const fake = fakeEngines<Engine[]>();
  if (fake) return fake;
  if (known && !again) return known;
  const found = new Map<string, Engine>();
  const add = (id: string, dir: string, from: string) => {
    dir = path.normalize(String(dir).trim().replace(/^"(.*)"$/, '$1')).replace(/[\\/]+$/, '');
    if (id && !found.has(id) && isEngine(dir)) found.set(id, { id, dir, from });
  };
  const byHand = async () => {
    for (const dir of await readAdded()) {
      if ([...found.values()].some((e) => sameDir(e.dir, dir)) || !isEngine(dir)) continue;
      let id = (await versionOf(dir)) || 'added';
      if (found.has(id)) id += ' (added)';
      for (let i = 2; found.has(id); i++) id = id.replace(/( \d+)?$/, ` ${i}`);
      found.set(id, { id, dir, from: 'added' });
    }
  };
  if (!WIN) {
    await byHand();
    return (known = [...found.values()]);
  }
  let key = '';
  for (const l of (await regQuery(['HKLM\\SOFTWARE\\EpicGames\\Unreal Engine', '/s', '/v', 'InstalledDirectory'])).split(/\r?\n/)) {
    if (/^HKEY_/.test(l)) key = l.trim().split('\\').pop()!;
    const m = /^\s+InstalledDirectory\s+REG_\w+\s+(.+)$/.exec(l);
    if (m && /^5\.\d+$/.test(key)) add(key, m[1], 'launcher');
  }
  const dat = path.join(process.env.ProgramData || 'C:\\ProgramData', 'Epic', 'UnrealEngineLauncher', 'LauncherInstalled.dat');
  const installed = (await readJsonAsync(dat, null))?.InstallationList;
  for (const it of Array.isArray(installed) ? installed : []) {
    const v = /^UE_(5\.\d+)$/.exec(it?.AppName || '')?.[1];
    if (v) add(v, it.InstallLocation, 'launcher');
  }
  for (const l of (await regQuery(['HKCU\\Software\\Epic Games\\Unreal Engine\\Builds'])).split(/\r?\n/)) {
    const m = /^\s+(\S+)\s+REG_\w+\s+(.+)$/.exec(l);
    if (m) add(m[1], m[2], 'source');
  }
  await byHand();
  const ver =(id: string) => (/^\d+\.\d+$/.test(id) ? id.split('.').map(Number) : [0, 0]);
  return (known = [...found.values()].sort((a, b) => ver(b.id)[0] - ver(a.id)[0] || ver(b.id)[1] - ver(a.id)[1]));
}

async function targetsOf(dir: string) {
  const src = path.join(dir, 'Source');
  const names = (await fs.promises.readdir(src).catch(() => [])).filter((f) => /\.Target\.cs$/i.test(f));
  const out: Target[] = [];
  for (const f of names) {
    const name = f.replace(/\.Target\.cs$/i, '');
    if (!TARGET_NAME.test(name)) continue;
    const text = await fs.promises.readFile(path.join(src, f), 'utf8').catch(() => '');
    const type = /TargetType\.(Editor|Game|Client|Server|Program)/.exec(text)?.[1] || (/Editor$/.test(name) ? 'Editor' : 'Game');
    if ((CONFIGS as Record<string, string[]>)[type]) out.push({ name, type });
  }
  return out.sort((a, b) => ((b.type === 'Editor') as any) - ((a.type === 'Editor') as any) || a.name.localeCompare(b.name));
}

function chosenDir(engine: unknown) {
  const dir = path.normalize(String(engine || '').trim());
  if (!path.isAbsolute(dir) || network(dir)) throw new HttpError(400, 'the engine folder must be a full path on this PC');
  return dir.replace(/[\\/]+$/, '');
}

async function find(root: string | null, { uproject: asked = '', engine = '' }: { uproject?: string; engine?: string } = {}, again = false): Promise<Found> {
  const uproject = asked || (root ? chosenUproject(root) : '');
  const cacheKey = root ? `${path.normalize(root).toLowerCase()}|${uproject}|${engine}|${fakeEnginesRaw()}|${hasFakeUbt() ? '1' : '0'}` : '';
  if (cacheKey && !again) {
    const hit = findCache.get(cacheKey);
    if (hit && Date.now() - hit.at < FIND_TTL) return cloneFound(hit.value);
  }
  const store = (f: Found) => {
    if (cacheKey && root) findCache.set(cacheKey, { at: Date.now(), root, value: cloneFound(f) });
    return f;
  };
  const all = await engines(again);
  const r: Found = { uproject: '', path: '', name: '', assoc: '', engine: null, targets: [], engines: all, found: [], why: null, detail: '', ok: false };
  if (!WIN && !hasFakeUbt()) return store({ ...r, why: 'os' });
  if (!root) return { ...r, why: 'none' };
  r.found = await unrealProjects(root);
  const top = r.found.filter((f) => !f.includes('/'));
  const rel = uproject ? guard(String(uproject)) : top[0] ?? (r.found.length === 1 ? r.found[0] : '');
  if (!rel && r.found.length) return store({ ...r, why: 'pick' });
  if (!/\.uproject$/i.test(rel)) return store({ ...r, why: 'none' });
  let full: string;
  try {
    full = absIn(root, rel);
  } catch {
    return store({ ...r, why: 'none' });
  }
  Object.assign(r, { uproject: rel.replace(/\\/g, '/'), path: full, name: path.basename(rel).replace(/\.uproject$/i, '') });
  let json: any;
  try {
    json = JSON.parse(unBom(await fs.promises.readFile(full, 'utf8')));
  } catch (e) {
    return store({ ...r, why: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'none' : 'bad-json', detail: (e as NodeJS.ErrnoException).code === 'ENOENT' ? '' : (e as Error).message });
  }
  r.assoc = String(json?.EngineAssociation || '');
  if (engine) {
    const dir = chosenDir(engine);
    const same = all.find((e) => sameDir(e.dir, dir));
    r.engine = { ...(same || { id: '', dir }), how: 'chosen' };
    if (!isEngine(dir)) return store({ ...r, why: 'not-engine' });
    if (!same) return store({ ...r, why: 'unlisted' });
  } else {
    const e = all.find((x) => x.id.toLowerCase() === r.assoc.toLowerCase());
    if (!e) return store({ ...r, why: 'no-engine' });
    r.engine = { ...e, how: 'detected' };
  }
  const at = path.dirname(full), eng = r.engine.dir;
  r.ok = (await readOk()).some((x) => sameDir(x.project, at) && sameDir(x.engine, eng));
  r.targets = await targetsOf(at);
  if (!r.targets.length) return store({ ...r, why: 'no-targets' });
  return store(r);
}

async function findToRun(root: string | null, body: { uproject?: string; engine?: string } = {}): Promise<Found> {
  const f = await find(root, body);
  return f.engine && !f.ok && (!f.why || f.why === 'no-targets') ? { ...f, why: 'unconfirmed' } : f;
}

const labelOf = (e: Engine) => (/^\d/.test(e.id) ? `UE ${e.id}` : e.id && e.id !== 'added' ? e.id : 'Unreal Engine');

async function askRun(root: string | null, body: any, f: Found, title: string, warn?: string): Promise<Found> {
  if (!f.engine || !f.path || (f.why && f.why !== 'unconfirmed' && f.why !== 'no-targets')) return f;
  const e = f.engine, how = await gate.ask({ title, text: `${gate.whoAsks(body)} asks for it, with ${labelOf(e)}.`, warn: warn || "This runs the project's own code: its build rules and plugins." }, gate.secsOf(body));
  if (how !== 'yes') return { ...f, why: `run-${how}` };
  if (f.why === 'unconfirmed') {
    const project = path.dirname(f.path);
    await allowOk(project, e.dir);
    asks.given(project, e.dir);
  }
  return findToRun(root, body);
}

async function askOk(root: string | null, body: any, f: Found, title: string, warn?: string): Promise<Found> {
  if (!gate.free(body)) return askRun(root, body, f, title, warn);
  if (f.why !== 'unconfirmed' || !asks.watched()) return f;
  const e = f.engine!, label = labelOf(e);
  const how = await asks.wait({ project: path.dirname(f.path), engine: e.dir, name: f.name, label }, gate.secsOf(body));
  if (how === 'yes') return findToRun(root, body);
  return { ...f, why: how === 'no' ? 'refused' : 'unconfirmed' };
}

const editorTarget = (f: Found, name?: string) => f.targets.find((x) => x.name === name && x.type === 'Editor') || f.targets.find((x) => x.type === 'Editor') || null;

const FIND_WHY: Record<string, string> = {
  none: 'this project has no .uproject: amethyst ue project <Name> makes one',
  'no-targets': 'this project has no Source/*.Target.cs to build',
  os: 'the Unreal commands work on Windows only for now',
  'bad-json': "the .uproject isn't valid JSON",
  'not-engine': "that folder isn't an Unreal Engine: it has no Engine\\Build\\BatchFiles\\Build.bat",
  unconfirmed: "this engine waits for the user's OK in Amethyst: they click Allow in the prompt Amethyst shows, or 'use this engine' in the project's build window (the Unreal build button in the rail opens it). amethyst ue wait waits for it",
  refused: 'the user said not now to this engine for this project: ask them before trying again',
  ...Object.fromEntries(Object.entries(gate.SAID).map(([k, v]) => [`run-${k}`, v])),
};
type Why = { why?: string | null; assoc?: string; detail?: string; engine?: Engine | null; found?: string[] };
function sayWhy(f: Why) {
  if (f.why === 'pick') return `there is more than one Unreal project here (${(f.found || []).join(', ')}): the user picks one with the Unreal build button in Amethyst`;
  if (f.why === 'unlisted') return `Amethyst doesn't know the engine in ${f.engine?.dir}: add it in Amethyst's Unreal settings first`;
  if (f.why === 'no-engine') return `the .uproject asks for engine "${f.assoc}", which Amethyst doesn't know: add that engine in Amethyst's Unreal settings`;
  return (FIND_WHY[f.why || ''] || f.why || 'the Unreal project is not ready') + (f.detail ? `: ${f.detail}` : '');
}
const refuse = (f: Why): never => {
  throw new HttpError(f.why?.startsWith('run-') ? 403 : 400, sayWhy(f));
};

export type { Engine, Target, Found };
export { init, bat, isEngine, readAdded, writeAdded, changeOk, allowOk, engines, chosenDir, find, clearFindCache, findToRun, askOk, editorTarget, sayWhy, refuse };
