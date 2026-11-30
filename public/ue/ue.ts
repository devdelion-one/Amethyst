import { is } from '../base/binds.ts';
import { ask } from '../base/dialog.ts';
import { every } from '../base/life.ts';
import { S } from '../base/model.ts';
import { notify } from '../base/notify.ts';
import { page } from '../base/page.ts';
import { QT_KINDS } from '../base/qtkinds.ts';
import { onPref, pref } from '../base/prefs.ts';
import { setTheme } from '../base/theme.ts';
import { amTag, setSave, showErr, store } from '../base/util.ts';
import { esc } from '../base/text.ts';
import { WIN } from '../base/windows.ts';
import { plural } from '../base/words.ts';
import { onPlace } from '../app/places.ts';
import { askAgent } from './checks.ts';
import './ask.ts';
import { lookEngines, ueEngines } from './engines.ts';
import { drawProblems } from './log.ts';
import { paintButton } from './rail.ts';
import { acts, attach, call, cfg, clickOpens, countOf, desk, guarded, guardSig, here, hooks, keepName, lcOn, live, load, nameKey, OWN, paint, placeNow, POP, st, took, UEKEY, W, where, whyLine } from './uestate.ts';
import type { Run } from './uestate.ts';
import { boxState, hideWindow, makeWin, outNow, paintWin, setOut, setTab, showWindow, tabKey, winKey, winShown } from './window.ts';
async function act(action: string, force = false) {
  if (!st.info || st.info.why) return showWindow();
  const { t, config } = cfg();
  store.set('ue:warn', null);
  if (action === 'build' && !force && guarded()) {
    store.set('ue:guardoff', '');
    return showWindow('out');
  }
  if (action === 'build' && !force && lcOn()) return liveCoding();
  try {
    const r = await call('POST', '/api/ue/run', { action, target: t?.name, config, force, uproject: st.choice.uproject, engine: st.choice.engine });
    if (r.editor) {
      store.set('ue:warn', { key: st.key, action });
      showWindow();
    } else if (r.why) {
      await load();
      showWindow();
    } else if (r.running) showWindow('out');
    else if (winShown()) setTab('out');
  } catch (e) {
    showErr(e);
  }
  paint();
}
const cancel = () => call('POST', '/api/ue/cancel', {}).catch(showErr);
async function openEditor() {
  try {
    const r = await call('POST', '/api/ue/editor', { ...where(), plain: !pref('ue:link') });
    if (r.why === 'unconfirmed') return (await load(), showWindow());
    if (!r.why) edLog();
    setSave(r.open ? `Unreal Editor is open on ${st.info?.name} already` : r.why ? whyLine() || r.why : `opening Unreal Editor on ${st.info?.name}…`, !!r.why);
  } catch (e) {
    showErr(e);
  }
}
const NOT_LINKED: Record<string, string> = { unlinked: "Amethyst can't reach this Unreal Editor: it wasn't opened from Amethyst", closed: 'Unreal Editor is not open: open it from Amethyst first (the editor button)' };
function edLog() {
  if (!pref('ue:edlog')) return;
  if (POP) return setTab('editor');
  showWindow('editor');
}
async function buildEditor() {
  if (st.ed.open) return openEditor();
  return restartBuild();
}
async function liveCoding(anyway = false) {
  if (!anyway && !(await ask({ title: 'Hot Reload', text: 'Are you sure you want to do Hot Reload?', choices: [{ label: 'Hot Reload', value: true, main: true }] }))) return;
  try {
    const r = await call('POST', '/api/ue/livecoding', { ...where(), anyway });
    if (r.refused) {
      store.set('ue:guardoff', '');
      st.ed = { ...st.ed, guard: r.files || [] };
      showWindow('out');
    } else if (r.why) {
      if (NOT_LINKED[r.why]) setSave(NOT_LINKED[r.why], true);
      await load();
      showWindow();
    } else if (r.running) showWindow('out');
    else if (winShown()) setTab('out');
  } catch (e) {
    showErr(e);
  }
  paint();
}
async function restartBuild() {
  const { t, config } = cfg();
  store.set('ue:guardoff', guardSig());
  try {
    const r = await call('POST', '/api/ue/restart', { ...where(), target: t?.name, config, plain: !pref('ue:link') });
    if (r.why) {
      await load();
      showWindow();
    } else showWindow('out');
  } catch (e) {
    showErr(e);
  }
  paint();
}
async function playStop() {
  try {
    const r = await call('POST', '/api/ue/play', { ...where(), stop: st.ed.playing });
    if (r.why) setSave(NOT_LINKED[r.why] || r.why, true);
    else st.ed = { ...st.ed, playing: !!r.playing };
  } catch (e) {
    showErr(e);
  }
  paint();
}

function openAt(abs: string, line = 0) {
  if (POP) return store.set('ue:open', { abs, line, to: placeNow(), at: Date.now() });
  openHere(abs, line);
}
async function openHere(abs: string, line: number) {
  await page.openFiles([abs]);
  if (line) (await import('../app/tabs.ts')).goLineOf(abs, line);
}

export function ueClick(e?: Event) {
  if (!pref('ue:on') || !S.pid) return;
  if (live(st.run)) return showWindow('out');
  if (!st.info || st.info.why) return showWindow();
  if ((e?.target as Element | null)?.closest?.('.ue-ed')) return buildEditor();
  if (st.run?.state === 'failed' && !winShown()) return showWindow('problems');
  if (clickOpens()) return buildEditor();
  if (winShown()) showWindow('out');
  act('build');
}
export const setCreate = (fn: (kind: string, dir?: string) => unknown) => (acts.create = fn);
export const ueState = () => ({ info: POP ? null : st.info, choice: { uproject: st.choice.uproject, engine: st.choice.engine } });
export const ueProjectFiles = () => act('generate');

export function ueKey() {
  if (!pref('ue:on') || !S.pid) return;
  if (live(st.run)) return showWindow('out');
  if (!st.info || st.info.why) return showWindow();
  if (clickOpens()) return buildEditor();
  act('build');
}

function ended(r: Run) {
  if (POP || WIN !== 1 || r.state === 'cancelled') return;
  if (r.action === 'restart' && r.state === 'ok') edLog();
  const name = esc(st.info?.name || 'the project'), e = countOf('error');
  if (r.action === 'livecoding' && r.state === 'ok' && r.hint === 'restart') {
    const n = notify(`<b>${name}</b>: Live Coding took a header change. Restart the editor before you trust it.`, { ms: 12000 });
    (n.querySelector('.nt') as HTMLElement).style.cursor = 'pointer';
    n.querySelector('.nt')!.addEventListener('click', () => showWindow('out'));
    return;
  }
  if (winShown()) return;
  const done = ({ clean: 'cleaned', generate: 'project files made', livecoding: r.hint === 'nochanges' ? 'Live Coding found no changes' : 'patched', restart: 'built and reopened' } as Record<string, string>)[r.action] || 'built';
  const n = notify(r.state === 'ok' ? `<b>${name}</b>: ${done} in ${took(r.ms)}` : `<b>${name}</b>: ${r.action === 'livecoding' ? 'Live Coding' : 'build'} failed · ${plural(e, 'error')}`, { ms: 9000 });
  (n.querySelector('.nt') as HTMLElement).style.cursor = 'pointer';
  n.querySelector('.nt')!.addEventListener('click', () => showWindow(r.state === 'ok' ? 'out' : 'problems'));
}

Object.assign(acts, { act, cancel, openEditor, liveCoding, restartBuild, playStop, openAt });
Object.assign(hooks, { paint: () => (paintButton(), paintWin()), ended });

export function placeUe() {
  if (POP || WIN !== 1) return;
  const on = pref('ue:on') && !!S.pid;
  if (on) {
    keepName();
    attach(here());
  } else attach(null);
  if (!pref('ue:on') && OWN && outNow) hideWindow();
  paint();
  if (!W) return;
  const open = on && boxState().open;
  W.el.hidden = !open;
  if (open) W.fr?.fit();
}
onPlace(placeUe);

if (POP) {
  makeWin();
  document.body.classList.add('qt-pop');
  setTheme(store.text('theme3')!);
  W!.el.hidden = false;
  document.title = amTag + `${QT_KINDS.ue.title} · Amethyst`;
  attach(here());
  paint();
  store.watch(/^/, (raw, k) => {
    if (k === nameKey()) {
      if (st.where) st.where.name = here().name;
      paint();
    } else if (k === 'ue:changed') load();
    else if (k === tabKey() || k === 'ue:warn') paint();
    else if (k === 'theme3') setTheme(raw as string);
  });
  addEventListener('keydown', (e) => is(e, UEKEY) && (e.preventDefault(), live(st.run) || act('build')));
} else if (WIN === 1) {
  addEventListener('focus', () => placeUe());
  if (!OWN) {
    makeWin();
    import('../app/frame.ts').then(({ frame, preset }) => {
      W!.fr = frame(W!.el, 'ueWin', () => preset(4));
      page.layout();
    });
  } else {
    desk!.onQuickPop?.((kinds) => {
      const was = outNow;
      setOut(kinds.includes('ue'));
      if (outNow && !pref('ue:on')) return hideWindow();
      if (was !== outNow) paint();
    });
    desk!.quickWindow('ue').then((kinds: string[]) => setOut(kinds.includes('ue')));
  }
  store.watch(/^/, (raw, k) => {
    if (k === 'ue:changed' && st.key) load();
    else if (k === 'ue:engines' && ueEngines()) lookEngines();
    else if (k === winKey()) page.layout();
    else if (k === 'ue:ask' && raw) {
      const o = JSON.parse(raw);
      if (o?.p && o.to === placeNow()) askAgent(o.p).then(() => window.focus());
    } else if (k === 'ue:open' && raw) {
      const o = JSON.parse(raw);
      if (o?.abs && o.to === placeNow()) openHere(o.abs, o.line).then(() => window.focus());
    }
  });
  onPref('ue:on', (on) => on && !ueEngines() && lookEngines());
  onPref('ue:ask', () => drawProblems());
  if (pref('ue:on')) lookEngines();
}
every(1000, () => live(st.run) && paint());
