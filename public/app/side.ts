import { chip, extColors, hideMenu, ICONS, topRow } from '../base/controls.ts';
import { extLabel, extMenu, pickExt } from '../base/filelook.ts';
import { atLaunch, atWs, mode, S } from '../base/model.ts';
import { page } from '../base/page.ts';
import { isOff, onPref, pref, PREFS, setOff, setPref } from '../base/prefs.ts';
import { esc } from '../base/text.ts';
import { record, undoer } from '../base/undo.ts';
import { $, store, track } from '../base/util.ts';
import { sets, setOn, showSet } from '../decks/sets.ts';
import { refreshGit } from '../git/git.ts';
import { refreshGithub } from '../github/ghpanel.ts';
import { refreshSetup } from '../setup/setup.ts';
import { MODES, openSettings, setMode } from './modes.ts';
import { sideOf } from './railside.ts';
import { edAt, eds, showEditor } from './tabs.ts';

const SIDE_AT = 'side:at', SIDE_KEEP = 400;
let sideAt = '';
function keepSide() {
  store.set('side', S.side);
  store.set('sideView', S.sideView);
  if (!sideAt || pref('side:follow')) return;
  const all: Record<string, { on: boolean; view: string }> = store.get(SIDE_AT, {});
  delete all[sideAt];
  all[sideAt] = { on: S.side, view: S.sideView };
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - SIDE_KEEP))) delete all[k];
  store.set(SIDE_AT, all);
}
let drawer = false;
export const narrowQ = matchMedia('(max-width: 860px)');
const narrowOrch = () => narrowQ.matches && mode() === 'orch';
export const sideOver = () => !atLaunch() && !atWs() && (isOff('side:over', mode()) || narrowOrch());
narrowQ.addEventListener('change', () => {
  if (mode() === 'orch' && !isOff('side:over', mode())) drawer = narrowQ.matches && S.side;
});
export const drawerOpen = () => drawer;
export const sideShown = () => (sideOver() ? drawer : S.side);
export const sidePlace = () => {
  const m = mode();
  return { mode: m, place: (m === 'editor' ? edAt() : setOn(m)) || '' };
};
export function sideHere(key: string) {
  if (key === sideAt) return;
  sideAt = key;
  drawer = false;
  if (pref('side:follow')) return;
  const had = store.get(SIDE_AT, {})[key];
  if (had) {
    S.side = !!had.on;
    S.sideView = had.view || 'tree';
  }
  keepSide();
}
onPref('side:follow', () => pref('side:follow') || keepSide());
export function setSideOver(on: boolean) {
  drawer = on && S.side;
  setOff('side:over', mode(), on);
}
export function showSide(view: string, show: boolean) {
  if (show) S.sideView = view;
  if (sideOver()) {
    drawer = show;
    if (show) store.set('sideView', view);
    return;
  }
  S.side = show;
  keepSide();
}

const OVER_IC = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M6.5 2.5v11"/><path d="M2.5 4h3.5v8.5h-3.5z" fill="currentColor" fill-opacity=".4" stroke="none"/></svg>';
const explorerOpts = () => {
  const fw = PREFS['side:follow'], follow = topRow(pref('side:follow'), `data-sidefollow title="${esc(`${fw.label}\n${pref('side:follow') ? fw.on : fw.off}`)}"`, ICONS.explorer, esc(fw.label));
  const where = MODES[mode()]?.label || mode();
  const over = atLaunch() || atWs() ? '' : topRow(isOff('side:over', mode()), `data-sideover title="Opens over the ${esc(where)}&#10;The explorer opens on top of the ${esc(where)} and takes no space; Esc, its icon or a click outside closes it. Unticked, it is a column beside the ${esc(where)}. Each part of the app keeps its own choice."`, OVER_IC, `opens over the ${esc(where)}`);
  const hidden = S.hidden ? `Opens Settings at the files and folders this project hides from the explorer. It hides ${S.hidden.toLocaleString()}.` : 'Opens Settings at the files and folders this project hides from the explorer.';
  return { opts: follow + over, pick: [extLabel(), extMenu()] as [string, string], other: extColors() + `<button class="mi" data-hidelist title="${esc(hidden)}"><i class="tb-ic">${ICONS.unlist}</i><span class="mi-n">the project's hide list</span>${chip('›')}</button>` };
};
const explorerMenu = (x: number, y: number) => {
  hideMenu(x, y, 'explorer', { place: 'explorer', remake: explorerOpts, onPick: (b) => {
    if (pickExt(b)) return;
    if ('sidefollow' in b.dataset) return setPref('side:follow', !pref('side:follow'));
    if ('sideover' in b.dataset) return setSideOver(!isOff('side:over', mode()));
    store.set('settings:tab', 'show/files');
    openSettings();
    setTimeout(() => document.querySelector('[data-hide]')?.scrollIntoView({ block: 'center' }), 100);
  } });
};
$<HTMLElement>('#side > .bt').addEventListener('click', (e) => {
  if (!(e.currentTarget as HTMLElement).classList.contains('opts')) return;
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  explorerMenu(r.left, r.bottom);
});
$<HTMLElement>('#side').addEventListener('contextmenu', (e) => {
  if (!(e.target as HTMLElement).closest('#side > .bt, #tree-fold, #tree-focus')) return;
  e.preventDefault();
  if (S.sideView === 'git') return hideMenu(e.clientX, e.clientY, 'scm');
  if (S.sideView === 'setup') return hideMenu(e.clientX, e.clientY, 'setup');
  explorerMenu(e.clientX, e.clientY);
});

export function toggleIndex(show = !(sideShown() && S.sideView === 'tree')) {
  side('tree', show);
}
export function toggleGit(show = !(sideShown() && S.sideView === 'git')) {
  side('git', show);
}
export function toggleGithub(show = !(sideShown() && S.sideView === 'github')) {
  side('github', show);
}
export function toggleSetup(show = !(sideShown() && S.sideView === 'setup')) {
  side('setup', show);
}
function side(view: string, show: boolean) {
  const was = sideShown() && S.sideView;
  showSide(view, show);
  page.layout();
  if (show && view === 'git') refreshGit(0);
  if (show && view === 'setup') refreshSetup();
  if (show && view === 'github') refreshGithub();
  if (!show && was && !sideOver()) record('side', `closed ${({ git: 'source control', setup: 'agent setup', github: 'GitHub' } as Record<string, string>)[was] || 'the explorer'}`, { view: was, ...sidePlace() });
}
export function closeDrawer() {
  if (!sideOver() || !sideShown()) return false;
  side(S.sideView, false);
  return true;
}
document.addEventListener('pointerdown', (e) => {
  const t = e.target as HTMLElement;
  if (t.closest?.('#app') && !t.closest('#side, #activity, #app.orch .oc-rail')) closeDrawer();
}, true);
let fromTree = false;
const away = (on: boolean) => $('#app').classList.toggle('side-away', on);
$('#tree').addEventListener('dragstart', () => (fromTree = sideOver() && sideShown()));
document.addEventListener('dragover', (e) => fromTree && !(e.target as HTMLElement).closest?.('#side') && away(true), true);
const dragDone = () => setTimeout(() => ((fromTree = false), away(false)));
document.addEventListener('dragend', dragDone, true);
document.addEventListener('drop', dragDone, true);
type SidePlace = { mode: string; place?: string };
const placeGone = (d: SidePlace) => (d.mode === 'editor' ? !eds.some((e) => e.id === d.place) : !sets(d.mode).list.some((x: { id: string }) => x.id === d.place));
const atPlace = (d: SidePlace) => !d.place || pref('side:follow') || sidePlace().place === d.place || placeGone(d);
undoer('side', {
  there: (d) => mode() === d.mode && atPlace(d),
  async go(d) {
    if (mode() !== d.mode) setMode(d.mode);
    if (atPlace(d)) return;
    if (d.mode === 'editor') return showEditor(d.place);
    showSet(d.mode, d.place);
    page.render();
  },
  undo: (d) => side(d.view, true),
  redo: (d) => side(d.view, false),
});

const sideW = (w: number) => {
  const px = Math.round(Math.min(Math.max(160, w), innerWidth * 0.6)) + 'px';
  for (const el of document.querySelectorAll<HTMLElement>('#side, #wsx')) el.style.setProperty('--side-w', px);
};
sideW(store.get('sideW', 240));
$<HTMLElement>('#side-grip').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const x0 = e.clientX, w0 = $('#side').offsetWidth;
  let want = w0, frame = 0;
  document.body.classList.add('resizing-x');
  track(e, {
    capture: e.currentTarget as HTMLElement,
    move(ev) {
      want = w0 + (ev.clientX - x0) * (sideOf() === 'right' ? -1 : 1);
      frame ||= requestAnimationFrame(() => ((frame = 0), sideW(want)));
    },
    end() {
      if (frame) cancelAnimationFrame(frame), sideW(want);
      document.body.classList.remove('resizing-x');
      store.set('sideW', $('#side').offsetWidth);
    },
  });
});
