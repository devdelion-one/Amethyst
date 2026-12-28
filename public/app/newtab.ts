import { fileCard } from './textfile.ts';
import { hideMenu, ICONS, rowIcons } from '../base/controls.ts';
import { onExtColors } from '../base/filelook.ts';
import { sortable } from '../base/sortable.ts';
import { inAway } from '../base/files.ts';
import { absOf, atWs, gemOf, isImage, pathShown, projectOf, rawUrl, S } from '../base/model.ts';
import { page } from '../base/page.ts';
import { isOff, onPref, pref } from '../base/prefs.ts';
import { col } from '../base/theme.ts';
import { $, sepOf, store } from '../base/util.ts';
import { esc } from '../base/text.ts';
import { gem } from '../base/kinds.ts';
import { newTabOrder, pages, setNewTabOrder, tileOn, TYPES } from './tabs.ts';
import { treeRows } from './treesel.ts';
import { treeMenu } from './treemenu.ts';
import { treeTop } from './tree.ts';
import type { Note, Tab, Tree } from '../base/types.ts';
import { upFirst } from '../base/words.ts';

type Pointed = PointerEvent & { target: HTMLElement };
type NtView = 'recent' | 'explorer';

const main = $('#main');
const VIEW_KEY = 'newtab:view';

export const newTabView = (): NtView => (pref('newtab:explorer') && store.text(VIEW_KEY) === 'explorer' ? 'explorer' : 'recent');
export const newTabSwitchHtml = (view: NtView = 'recent') =>
  `<div class="nt-head" role="tablist" aria-label="New tab files"><button class="nt-tab" role="tab" aria-selected="${view === 'recent'}" data-ntview="recent">${ICONS.history}recent</button><button class="nt-tab" role="tab" aria-selected="${view === 'explorer'}" data-ntview="explorer">${ICONS.explorer}explorer</button></div>`;

let recentOf: Tree | null | undefined, recentListHtml = '';
function recentList() {
  if (!S.data) return '';
  if (S.data === recentOf && !atWs()) return recentListHtml;
  recentOf = atWs() ? null : S.data;
  const recent = atWs() ? [] : [...S.thoughts.values()].sort((a, b) => b.touched - a.touched).slice(0, 16);
  if (!recent.length) return (recentListHtml = '');
  const sep = sepOf(projectOf(S.pid)?.path || '');
  const day0 = new Date().setHours(0, 0, 0, 0), DAY = 864e5;
  const dayOf = (ms: number) => (ms >= day0 ? 'today' : ms >= day0 - DAY ? 'yesterday' : ms >= day0 - 6 * DAY ? 'earlier this week' : 'older');
  const hm = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  const when = (ms: number, day: string) => {
    const d = new Date(ms);
    if (day === 'today' || day === 'yesterday') return hm(d);
    if (day === 'older') return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
    return `${d.toLocaleDateString([], { weekday: 'short' })} ${hm(d)}`;
  };
  const row = (t: Note, day: string) => {
    const segs = (absOf(t.dir) || '').split(/[\\/]+/).filter(Boolean), near = segs.pop() || '', at = segs.length ? `${segs.join(sep)}${sep}` : '';
    const tip = t.path.includes('/') ? ` title="${esc(`${pathShown(t.path)}\n${inAway(t.path) ? 'Where this file is on disk.' : 'Where this file is in the project.'}`)}" data-tip-mono` : '';
    return `<button class="nt-row" data-ntopen="${esc(t.path)}"${tip} style="--tc:${esc(col(t.color))}"><i class="gl">${gemOf(t)}</i><span class="tt">${esc(t.title)}</span><span class="pv"><bdi>${esc(at)}<span class="near">${esc(near)}</span>${sep}</bdi></span><span class="when">${when(t.touched, day)}</span></button>`;
  };
  const groups = new Map<string, Note[]>();
  for (const t of recent) {
    const day = dayOf(t.touched);
    groups.set(day, [...(groups.get(day) || []), t]);
  }
  const body = [...groups].map(([day, ts]) => `<div class="nt-grp"><div class="nt-gh">${day}</div>${ts.map((t) => row(t, day)).join('')}</div>`).join('');
  return (recentListHtml = `<div class="nt-recent">${body}</div>`);
}
function explorerList() {
  const top = treeTop();
  if (!top) return '';
  const rows = treeRows(top, false);
  const cut = S.cut ? `<div class="ti note-ti" style="--d:1"><b class="tg"></b><span class="nm">a big folder: the first ${S.cut.toLocaleString()} things show</span></div>` : '';
  return `<div class="nt-tree" role="tree" aria-label="explorer">${rows.map((r) => r.html()).join('')}${cut}</div>`;
}
function newTabRecent() {
  if (atWs()) return '';
  const top = treeTop();
  const sw = pref('newtab:explorer') && !!top;
  const view = sw ? newTabView() : 'recent';
  if (view === 'explorer') return newTabSwitchHtml('explorer') + explorerList();
  const list = recentList();
  if (!list && !sw) return '';
  return (sw ? newTabSwitchHtml('recent') : '<h3>recent</h3>') + (list || `<div class="nt-recent"><p class="nt-empty">${S.data ? 'No recent files yet.' : 'Loading files…'}</p></div>`);
}
export function refreshNewTabs() {
  const rc = newTabRecent();
  for (const p of pages.values()) {
    if (!p.sig?.startsWith('new:')) continue;
    const slot = p.el.querySelector('.nt-rc');
    if (slot && rc !== p.rc) slot.innerHTML = p.rc = rc;
  }
}
export function setNewTabView(view: NtView) {
  store.setText(VIEW_KEY, view);
  refreshNewTabs();
}
store.watch(VIEW_KEY, () => refreshNewTabs());
onExtColors(() => refreshNewTabs());
onPref('newtab:explorer', () => refreshNewTabs());
export function tabPage(t: Tab) {
  let p = pages.get(t.id);
  if (!p) pages.set(t.id, (p = { el: document.createElement('div'), sig: null, rc: '' }));
  const th = (t.path && S.thoughts.get(t.path)) as Note | undefined;
  const sig = t.type === 'new' ? `new:${atWs()}:${pref('newtab-hidden')}:${pref('agents:off')}:${newTabOrder()}` : `${t.type}:${t.path}:${th?.mtime}:${th?.title}`;
  if (p.sig !== sig && !(t.type === 'new' && p.el.querySelector('.nt-types.sorting'))) {
    p.sig = sig;
    p.rc = t.type === 'new' ? newTabRecent() : '';
    if (t.type === 'new') newTabPage(p.el);
    else readOnly(p.el, t, th);
  } else if (t.type === 'new' && p.sig === sig) {
    const rc = newTabRecent(), slot = p.el.querySelector('.nt-rc');
    if (slot && rc !== p.rc) slot.innerHTML = p.rc = rc;
  }
  return p.el;
}
function readOnly(el: HTMLElement, t: Tab, th: Note | undefined) {
  el.className = 'pview';
  if (t.type === 'scratch') return (el.innerHTML = `<p class="phint">the scratch pad, click to write in it</p>`);
  if (t.type === 'sketch') return (el.innerHTML = `<p class="phint">the sketch board, paint and images</p>`);
  if (!t.path) return (el.innerHTML = `<p class="phint">a new ${t.type}, click to write</p>`);
  if (!th) return (el.innerHTML = `<p class="phint">${S.data ? "This file isn't here any more (moved or archived)." : 'Loading files…'}</p>`);
  if (th.file) {
    const pic = isImage(th.path) ? `<img class="pboard" src="${rawUrl(th.path, th.mtime)}" alt="" draggable="false">` : '';
    return (el.innerHTML = fileCard(absOf(th.path) ?? th.path, { size: th.size, pic }));
  }
  const head = `<p class="phint">click to write here</p><h1 style="--tc:${esc(col(th.color))}"><i class="gl">${gemOf(th)}</i>${esc(th.title)}</h1>`;
  el.innerHTML = head + `<img class="pboard" src="${rawUrl(th.path, th.mtime)}" alt="" draggable="false">`;
}
function tileTip(T: { label: string; what?: string }) {
  const m = /^a new ([^:]*)(:.*)?$/.exec(T.what || '');
  const head = m ? `New ${m[1]}\nMakes a new ${m[1]} in this group${m[2] || ''}.` : T.what ? `${upFirst(T.label)}\n${upFirst(T.what)}.` : upFirst(T.label);
  return `${head}${T.what ? '\n\n' : '\n'}Right-click to choose the tiles; drag to move them.`;
}
function moreTiles(hid: string[]) {
  const agents = hid.filter((l) => / Agent$/.test(l)), parts = [...hid.filter((l) => !/ Agent$/.test(l)), ...(agents.length > 1 ? ['the other agents'] : agents)];
  return upFirst(parts.length > 1 ? `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}` : parts[0]);
}
function newTile(k: string) {
  const T = TYPES[k];
  return `<button class="nt-type" data-newtype="${k}" title="${esc(tileTip(T))}">${gem(T.gem)}<b>${T.label}</b>${T.key ? `<kbd>${T.key}</kbd>` : ''}</button>`;
}
const moreTile = (hid: string[]) => `<button class="nt-type nt-more" data-ntmore title="${esc(hid.length ? `More tiles\nClick to choose which tiles this group shows. Hidden now: ${moreTiles(hid)}.` : 'Choose tiles\nWhich new tab tiles this group shows.')}" aria-label="choose tiles">⋯</button>`;
export const newTabHtml = (keys: string[], more: string[] | null, recent = '') => `<div class="nt-in"><h2>new tab</h2><div class="nt-types">${keys.map(newTile).join('')}${more ? moreTile(more) : ''}</div><div class="nt-rc">${recent}</div></div>`;
function newTabPage(el: HTMLElement) {
  el.className = 'newtab';
  const can = newTabOrder().filter((k) => (!atWs() || TYPES[k].ws) && tileOn(k)), hid = can.filter((k) => isOff('newtab-hidden', k)).map((k) => TYPES[k].label);
  el.innerHTML = newTabHtml(can.filter((k) => !isOff('newtab-hidden', k)), isOff('newtab-hidden', 'more') ? null : hid, newTabRecent());
}

sortable(main, {
  item: '.nt-type:not(.nt-more)',
  drop(all) {
    const shown = all.map((r) => r.dataset.newtype), order = newTabOrder(), slots = order.filter((k) => shown.includes(k));
    setNewTabOrder(order.map((k) => (slots.includes(k) ? shown[slots.indexOf(k)] : k)));
    page.render();
  },
});
const TILE = 'newtab-hidden:';
rowIcons({ ...Object.fromEntries(Object.keys(TYPES).map((k) => [TILE + k, () => gem(TYPES[k].gem)])), [TILE + 'more']: () => '<b class="tb-tx">⋯</b>', 'newtab:explorer': () => ICONS.explorer });
function tilesOpts() {
  const keys = newTabOrder().filter((k) => (!atWs() || TYPES[k].ws) && tileOn(k));
  return {
    items: [...keys.map((k) => [k, TYPES[k].label]), ['more', 'more tiles']],
    seq: keys.map((k) => TILE + k),
    move: (moved: string[]) => {
      const shown = moved.map((k) => k.slice(TILE.length)), order = newTabOrder(), slots = order.filter((k) => shown.includes(k));
      setNewTabOrder(order.map((k) => (slots.includes(k) ? shown[slots.indexOf(k)] : k)));
      page.render();
    },
  };
}
export function tilesMenu(x: number, y: number) {
  hideMenu(x, y, 'tiles', { ...tilesOpts(), remake: tilesOpts });
}
main.addEventListener('contextmenu', (ev) => {
  const e = ev as Pointed;
  if (!e.target.closest('.newtab')) return;
  const row = e.target.closest<HTMLElement>('.nt-tree .ti:not(.note-ti)');
  if (row) return treeMenu(e, row);
  e.preventDefault();
  tilesMenu(e.clientX, e.clientY);
});
