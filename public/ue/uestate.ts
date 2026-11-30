import { onFileSaved } from '../base/checkers.ts';
import type { createFind } from '../base/find.ts';
import { GLYPH, glyphExt } from '../base/icon.ts';
import { api, projectOf, S } from '../base/model.ts';
import { tell } from '../base/notify.ts';
import { pref } from '../base/prefs.ts';
import { follow } from '../base/stream.ts';
import type { Tail } from './tail.ts';
import { addrPlace, channel, placeKey, showErr, store } from '../base/util.ts';
import { setBuildProblems, setUht } from './checks.ts';
import type { Uht } from './checks.ts';
import { UE_CONFIGS } from './configs.ts';

export const POP = location.pathname === '/ue.html';
export const desk = window.amethyst;
export const OWN = !!desk?.quickWindow;
export const UEKEY = 'ueBuild';
export const UEWINKEY = 'ueWindow';
const svg = (d: string, cls = '') => `<svg${cls ? ` class="${cls}"` : ''} viewBox="0 0 16 16" aria-hidden="true">${d}</svg>`;
const CUBE = '<path d="M8 1.8 13.5 5v6L8 14.2 2.5 11V5z M2.5 5 8 8.2 13.5 5 M8 8.2v6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>';
export const UE_ICON = svg(CUBE, 'ue-ic');
export const I_ENG = svg(CUBE);
export const I_CFG = svg('<path d="M3 4.5h10M3 8h10M3 11.5h10" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><circle cx="6" cy="4.5" r="1.6" fill="var(--raised)" stroke="currentColor" stroke-width="1.2"/><circle cx="10.5" cy="8" r="1.6" fill="var(--raised)" stroke="currentColor" stroke-width="1.2"/><circle cx="5" cy="11.5" r="1.6" fill="var(--raised)" stroke="currentColor" stroke-width="1.2"/>');
export const I_EXT = glyphExt(1.3);
export const I_WIN = svg('<rect x="1.75" y="2.25" width="12.5" height="11.5" rx="1.75" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M1.75 4a1.75 1.75 0 0 1 1.75-1.75h9A1.75 1.75 0 0 1 14.25 4v1.5H1.75Z" fill="currentColor"/><path d="M4.5 8.2h7M4.5 10.8h4.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>');
export const I_MORE = GLYPH.more;
export const I_PLAY = GLYPH.play;
export const I_STOP = GLYPH.stop;
export const I_BOLT = svg('<path d="M9 1.5 3.5 9H8l-1 5.5L12.5 7H8z" fill="currentColor"/>');
export const I_AGAIN = GLYPH.again;
export const I_FILES = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M9 2.5H4.5v11h7V5zM9 2.5V5h2.5M6.5 8.5h3M6.5 11h3" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/></svg>';
export const I_FILT = svg('<path d="M2.5 3.5h11l-4.2 5v4l-2.6-1.3V8.5z" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/>');
export const I_ERR = svg('<circle cx="8" cy="8" r="5.8" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" stroke="currentColor" stroke-width="1.4"/>');
export const I_WARN = svg('<path d="M8 2.4L14 13H2Z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M8 6.4v3.2M8 11.2v.4" stroke="currentColor" stroke-width="1.4"/>');

export type Engine = { id: string; dir: string; how?: string; from?: string };
export type Target = { name: string; type: string };
export type Info = { uproject: string; path: string; name: string; assoc: string; engine: Engine | null; targets: Target[]; engines: Engine[]; why: string | null; detail: string; ok: boolean };
export type Problem = { sev: string; file: string; line: number; col: number; code: string; text: string; n: number };
export type Run = { id: number; action: string; target: string; config: string; state: string; phase: string; started: number; ms: number; hint: string };
export type Where = { wid: string; pid: string; name: string };
export type Risk = { path: string; why: string };
export type Ed = { open: boolean; linked: boolean; playing: boolean; guard: Risk[] };
export type Row = { n: number; at: number; t: string; c: string; v: string; x: string };
type UeEvent = { type: string; run: Run; lines: string[]; skipped: number; problems: Problem[]; id: number; p: Problem; rows: Row[]; reset: boolean; path: string } & Ed;
export type Note = { title: string; text?: string; btns?: string[][] };
export type Foot = { cls: string; mark: string; word: string; time: string; what: string; tip: string; counts: boolean };
export type Win = { el: HTMLElement; pj: HTMLElement; note: HTMLElement; foot: HTMLElement; lines: HTMLElement; skip: HTMLElement; out: HTMLElement; plist: HTMLElement; go: HTMLButtonElement; eng: HTMLButtonElement; cfgb: HTMLButtonElement; fr: { fit(): void } | null; logs: Record<string, any>; find?: ReturnType<typeof createFind>; tail?: Tail; etail?: Tail };

const NO_ED: Ed = { open: false, linked: false, playing: false, guard: [] };
export const st: { key: string; where: Where | null; choice: any; info: Info | null; err: string; run: Run | null; lines: string[]; first: number; problems: Problem[]; stop: (() => void) | null; ed: Ed; elog: Row[]; elogPath: string } = { key: '', where: null, choice: {} as any, info: null, err: '', run: null, lines: [], first: 0, problems: [], stop: null, ed: NO_ED, elog: [], elogPath: '' };
export let W: Win | null = null;
export const setWin = (w: Win) => (W = w);
export const hooks = {} as { paint: () => void; all: () => void; lines: (lines: string[], from: number) => void; mark: (p: Problem) => void; problemsSoon: () => void; elog: () => void; addElog: (rows: Row[]) => void; ended: (r: Run) => void };
export const acts = {} as { act: (action: string, force?: boolean) => unknown; cancel: () => unknown; openEditor: () => unknown; liveCoding: (anyway?: boolean) => unknown; restartBuild: () => unknown; playStop: () => unknown; openAt: (abs: string, line?: number) => unknown; create?: (kind: string, dir?: string) => unknown };
export const paint = () => hooks.paint();
export const live = (run: Run | null | undefined) => run?.state === 'running' || run?.state === 'waiting';
export const lcOn = () => !!pref('ue:livebuild') && st.ed.linked && cfg().t?.type === 'Editor';
export const guardSig = () => `${st.key}#${st.ed.guard.map((r) => r.path).join('|')}`;
export const guarded = () => lcOn() && !!pref('ue:guard') && st.ed.guard.length > 0;
export const call = (method: string, url: string, body?: unknown) => api(method, url, body, st.where?.pid || '', st.where?.wid || '');

export const place = () => (POP ? addrPlace() : { wid: S.wid, pid: S.pid });
export const placeNow = () => placeKey(place().wid, place().pid);
export const nameKey = () => `ue:name:${place().wid}|${place().pid}`;
export const here = (): Where => ({ ...place(), name: POP ? store.get(nameKey(), '') : projectOf(S.pid)?.name || '' });
export function keepName() {
  const { name } = here();
  if (name && store.get(nameKey(), '') !== name) store.set(nameKey(), name);
}

export function cfg() {
  const ts = st.info?.targets || [];
  const t = ts.find((x) => x.name === st.choice.target) || ts[0] || null;
  const list = t ? (UE_CONFIGS as Record<string, string[]>)[t.type] : [];
  return { t, config: list.includes(st.choice.config) ? st.choice.config : list[0] || 'Development' };
}
export const label = (t: Target | null | undefined, c: string, short = false) => (short ? ({ Development: 'Dev', DebugGame: 'Debug', Shipping: 'Ship' } as Record<string, string>)[c] || c : c) + (t?.type && t.type !== 'Game' ? ' ' + t.type : '');
export const engineName = (e: Engine | null | undefined) => (e ? (/^\d/.test(e.id) ? `UE ${e.id}` : e.id ? 'UE (source)' : 'engine') : 'no engine');
export const took = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};
export const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
export const countOf = (sev: string) => st.problems.filter((p) => p.sev === sev).length;

export function whyText(): Note | null {
  const i = st.info;
  if (st.err) return { title: st.err };
  if (!i) return null;
  const pj = i.name || st.where?.name || 'this project', eng = [['engine', 'choose the engine…']];
  return ({
    os: { title: 'Unreal builds are Windows only for now' },
    none: { title: 'No Unreal project here', text: `No .uproject in this folder${st.choice.uproject ? ` (chosen: ${st.choice.uproject})` : ''}.`, btns: [['uproject', 'choose .uproject…']] },
    'bad-json': { title: `${i.uproject} doesn't read`, text: `It isn't valid JSON: ${i.detail}`, btns: [['openproj', 'open it']] },
    'no-engine': { title: `Engine ${i.assoc || '(none named)'} isn't installed`, text: `${i.uproject} asks for it (EngineAssociation).`, btns: eng },
    'not-engine': { title: 'That engine folder has no Build.bat', text: `No Engine\\Build\\BatchFiles\\Build.bat in ${i.engine?.dir}.`, btns: eng },
    unlisted: { title: "Amethyst doesn't know this engine", text: i.engine?.dir, btns: eng },
    'no-targets': { title: 'Nothing to build', text: `${pj} is Blueprint-only: no Source/*.Target.cs.` },
  } as Record<string, Note>)[i.why as string] || null;
}
export const whyLine = () => {
  const w = whyText();
  return w ? (w.text ? `${w.title}: ${w.text}` : w.title) : '';
};

const FROM: Record<string, string> = { launcher: 'It was found in the Epic Games Launcher’s list.', source: 'It was found in Windows’ list of engines built from source.', added: 'You added it.' };
const askOk = () => !!st.info?.engine && !st.info.ok && (!st.info.why || st.info.why === 'no-targets');
function okText(): Note {
  const i = st.info!, e = i.engine!;
  return { title: 'Use this engine?', text: [`${engineName(e)} in ${e.dir}.`, FROM[e.from || ''], `Building, opening or debugging ${i.name}, and checking its headers, also runs the project’s own code: its build rules, its plugins and its header tool DLLs.`].filter(Boolean).join('\n'), btns: [['useeng', 'use this engine', 'primary']] };
}
export function noteNow(): Note | null {
  const w = whyText(), warn = store.get('ue:warn', null);
  if (askOk()) return okText();
  if (w) return w;
  if (guarded() && store.get('ue:guardoff', '') !== guardSig() && !live(st.run))
    return { title: "Live Coding can't apply these changes safely", text: st.ed.guard.slice(0, 6).map((r) => `${r.path}: ${r.why}`).join('\n') + (st.ed.guard.length > 6 ? `\n…and ${st.ed.guard.length - 6} more` : '') + '\nSave, close the editor, build and open it again. Unsaved work goes through Unreal’s save dialog first.', btns: [['restart', 'restart and build', 'primary'], ['lcanyway', 'live coding anyway'], ['guardoff', 'cancel']] };
  if (warn?.key === st.key && st.info && st.ed.open && !st.ed.linked) return { title: `Unreal Editor is open on ${st.info.name}, but Amethyst can't reach it`, text: "It wasn't opened from Amethyst. Close it and open it from here (the editor button). A full build is blocked while Live Coding is on.", btns: [['anyway', 'build anyway', 'primary'], ['nowarn', 'cancel']] };
  if (warn?.key === st.key && st.info) return { title: `Unreal Editor is open on ${st.info.name}`, text: st.ed.linked ? 'Live Coding blocks a full build. Use “patch the open editor” in the Unreal menu, or close the editor.' : 'Live Coding blocks a full build. Close the editor, or press Ctrl+Alt+F11 in it to use Live Coding.', btns: [['anyway', 'build anyway', 'primary'], ['nowarn', 'cancel']] };
  const r = st.run, h = r?.state === 'failed' ? r.hint : '';
  if (r?.action === 'livecoding' && r.state === 'ok' && r.hint === 'restart' && store.get('ue:restartoff', 0) !== r.id) return { title: 'Live Coding took a header change: restart the editor', text: 'The shape of a class changed. Unreal warns this may crash, or break assets that use it. Save, then restart and build before you trust it.', btns: [['restart', 'restart and build', 'primary'], ['restartoff', 'not now']] };
  if (h === 'notsaved') return { title: 'Nothing was closed', text: 'The save dialog was cancelled, or a save failed. The editor stays open.' };
  if (h === 'livecoding') return { title: 'Live Coding refused the build', text: st.ed.linked ? 'Live Coding is on in Unreal Editor. Use “patch the open editor” in the Unreal menu, or close the editor.' : 'Live Coding is on in Unreal Editor. Close the editor, or open it from Amethyst to build with Live Coding from here (or press Ctrl+Alt+F11 in it).' };
  if (h === 'dll-locked') return { title: "A module couldn't be written", text: 'Unreal Editor (or the game) has it loaded. Close it and build again.' };
  return null;
}

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
export function progress() {
  for (let k = st.lines.length - 1, end = Math.max(0, k - 400); k >= end; k--) {
    const m = /^\s*\[(\d+)\/(\d+)\]/.exec(st.lines[k]);
    if (m) return { n: +m[1], of: +m[2] };
  }
  return null;
}
export function footNow(): Foot {
  const i = st.info, r = st.run, f = { cls: '', mark: '', word: '', time: '', what: '', tip: '', counts: false };
  if (!i) return { ...f, cls: st.err ? 'warn' : '', mark: st.err ? '!' : '', word: st.err ? 'No answer' : 'Looking…' };
  if (i.why) return { ...f, cls: i.why === 'none' || i.why === 'os' ? 'idle' : 'warn', mark: i.why === 'none' || i.why === 'os' ? '○' : '!', word: i.why === 'none' || i.why === 'os' ? 'Not Unreal' : i.why === 'no-targets' ? 'No C++' : 'Set up' };
  const edWhat = st.ed.playing ? ', playing in the editor' : st.ed.linked ? ', editor linked' : st.ed.open ? ', editor open' : '';
  if (!r) return { ...f, cls: 'idle', mark: '○', word: 'Ready', what: `${i.name}, ${engineName(i.engine)}${edWhat}` };
  const what = r.action === 'generate' ? 'project files' : r.action === 'livecoding' ? `${r.target} in the open editor` : `${r.target}, ${label(i.targets.find((t) => t.name === r.target), r.config)}`;
  const counts = r.action === 'build' || r.action === 'rebuild' || r.action === 'livecoding' || r.action === 'restart';
  if (live(r)) {
    const p = r.state === 'running' ? progress() : null;
    const phase = ({ saving: 'Saving', closing: 'Closing', waiting: 'Waiting', building: 'Building', opening: 'Opening' } as Record<string, string>)[r.phase];
    const word = r.state === 'waiting' ? 'Waiting' : phase || ({ build: 'Building', rebuild: 'Rebuilding', clean: 'Cleaning', generate: 'Making files', livecoding: 'Hot Reload', restart: 'Restarting' } as Record<string, string>)[r.action] || 'Building';
    const doing = r.phase === 'waiting' ? 'close Unreal Editor to go on' : r.phase === 'saving' ? 'answer Unreal’s save dialog if it shows' : what;
    return { ...f, cls: 'run', mark: '<i class="ue-ring"></i>', word, time: clock(Date.now() - r.started), what: (p ? `${p.n} / ${p.of} ` : '') + (r.state === 'waiting' ? 'for another build to finish' : doing), tip: `started at ${hhmm(r.started)}`, counts };
  }
  const tip = `finished at ${hhmm(r.started + (r.ms || 0))}`, time = took(r.ms);
  if (r.state === 'cancelled') return { ...f, cls: 'stop', mark: '✕', word: r.action === 'livecoding' ? 'Not followed' : 'Cancelled', time, what, tip, counts };
  if (r.state === 'ok' && r.action === 'livecoding' && r.hint === 'restart') return { ...f, cls: 'warn', mark: '!', word: 'Patched', time, what: 'a header change: restart the editor', tip, counts };
  if (r.state === 'ok') return { ...f, cls: 'ok', mark: '✓', word: ({ clean: 'Cleaned', generate: 'Files made', rebuild: 'Rebuilt', livecoding: r.hint === 'nochanges' ? 'No changes' : 'Patched', restart: 'Reopened' } as Record<string, string>)[r.action] || 'Built', time, what, tip, counts };
  return { ...f, cls: 'fail', mark: '✕', word: 'Failed', time, what, tip, counts };
}

const KIND = 'ue:kind';
export const unreal = (i: Info) => i.why !== 'none' && i.why !== 'os';
export const isUnreal = () => (st.info ? unreal(st.info) : !!st.key && !!store.get(KIND, {})[st.key]);
function remember(key: string, i: Info) {
  const k = store.get(KIND, {});
  if (k[key] !== unreal(i)) store.set(KIND, { ...k, [key]: unreal(i) });
}

export async function load(again = false) {
  const key = st.key;
  try {
    const { ue } = await call('GET', '/api/ue');
    if (key !== st.key) return;
    st.choice = ue || {};
    const info = await call('POST', '/api/ue/find', { uproject: st.choice.uproject, engine: st.choice.engine, again });
    if (key !== st.key) return;
    st.info = info;
    st.err = '';
    remember(key, info);
  } catch (e) {
    if (key !== st.key) return;
    st.err = (e as Error).message;
  }
  paint();
}

export type UeMsg = { type: 'changed' } | { type: 'engines' } | { type: 'ask'; p: Problem; to: string } | { type: 'open'; abs: string; line: number; to: string };
export const ueBus = channel<UeMsg>('ue');
export const changed = () => ueBus.send({ type: 'changed' });
export async function choose(patch: Record<string, string | undefined>) {
  st.choice = { ...st.choice, ...patch };
  for (const k of Object.keys(st.choice)) if (!st.choice[k]) delete st.choice[k];
  try {
    await call('PUT', '/api/ue', { ue: st.choice });
  } catch (e) {
    showErr(e);
  }
  changed();
  if ('engine' in patch || 'uproject' in patch) return load();
  paint();
}

function onEvent(e: UeEvent) {
  if (e.type === 'all') {
    st.run = e.run;
    st.lines = e.lines || [];
    st.first = e.skipped || 0;
    st.problems = e.problems || [];
    hooks.all();
  } else if (e.type === 'lines' && e.id === st.run?.id) {
    const from = st.first + st.lines.length;
    st.lines.push(...e.lines);
    hooks.lines(e.lines, from);
  } else if (e.type === 'problem' && e.id === st.run?.id) {
    st.problems.push(e.p);
    hooks.mark(e.p);
    hooks.problemsSoon();
  } else if (e.type === 'state' && e.run.id === st.run?.id) {
    const was = st.run!.state;
    st.run = e.run;
    if ((was === 'running' || was === 'waiting') && !live(e.run)) hooks.ended(e.run);
  } else if (e.type === 'editor') {
    st.ed = { open: !!e.open, linked: !!e.linked, playing: !!e.playing, guard: e.guard || [] };
    return paint();
  } else if (e.type === 'uht') {
    return setUht(e as unknown as Uht);
  } else if (e.type === 'elog') {
    if (e.reset) st.elog = [];
    if (e.path) st.elogPath = e.path;
    st.elog.push(...(e.rows || []));
    const extra = st.elog.length - ELOG_KEEP;
    if (extra > 0) st.elog.splice(0, extra);
    if (e.reset || extra > 0) {
      hooks.elog();
      return e.reset && W?.etail?.follow();
    }
    return hooks.addElog(e.rows || []);
  }
  setBuildProblems(st.run?.id || 0, st.problems);
  paint();
}

export function attach(where: Where | null) {
  const key = where?.pid ? `${where.wid}|${where.pid}` : '';
  if (key === st.key) return;
  st.stop?.();
  Object.assign(st, { key, where, choice: {}, info: null, err: '', run: null, lines: [], first: 0, problems: [], stop: null, ed: NO_ED, elog: [], elogPath: '' });
  setBuildProblems(0, []);
  setUht(null);
  if (W) W.logs = {};
  hooks.all();
  hooks.elog();
  if (!key) return paint();
  const stopUe = follow({ ue: true }, onEvent, { pid: where!.pid, wid: where!.wid, failed: (m) => ((st.err = m), paint()) });
  const stopFiles = POP ? null : follow({ files: true }, onFiles, { pid: where!.pid, wid: where!.wid });
  st.stop = () => (stopUe(), stopFiles?.());
  load();
}
function onFiles(e: { all?: boolean; paths?: string[] }) {
  const chosen = (st.choice.uproject || '').replace(/\\/g, '/').toLowerCase();
  const hit = (p: string) => (/^[^/\\]+\.uproject$/i.test(p) && !chosen) || p.replace(/\\/g, '/').toLowerCase() === chosen;
  if (e.all || !e.paths || e.paths.some(hit)) load();
  headersChanged(e.paths);
}
function headersChanged(paths: string[] = []) {
  if (paths.some((p) => /^(Source|Plugins)[\\/].+\.(h|hh|hpp|hxx|inl)$/i.test(p)) && pref('ue:on') && pref('ue:uht') && st.info && !st.info.why) call('POST', '/api/ue/uht', { uproject: st.choice.uproject, engine: st.choice.engine, soon: true }).catch(() => {});
}
onFileSaved((e) => e.pid === st.where?.pid && headersChanged([e.path]));
export async function lookAgain() {
  await load(true);
  const i = st.info, name = i?.name || st.where?.name || 'this project';
  if (i && unreal(i)) return tell(null, { title: `${name}: Unreal`, line: 'its buttons are in the rail', ms: 2500 });
  tell(null, { title: 'No Unreal project here', line: st.choice.uproject ? `no ${st.choice.uproject}` : "no .uproject in this project's top folder", ms: 3000 });
}
export const clickOpens = () => !!pref('ue:clickeditor') && !st.ed.open;
export const where = () => ({ uproject: st.choice.uproject, engine: st.choice.engine });
export const ELOG_KEEP = 20000;
