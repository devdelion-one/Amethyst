import { addPlace, findPlace, newFolder, removeAsked, removePlace, renameDir, renameFile, togglePin } from './actions.ts';
import { ask } from '../base/dialog.ts';
import { bands, chip, fileManager, flyFocus, focusInMenu, ICONS, keepMenu, menuHead, menuQuery, menuQueryAll, onMenu, onMenuClose, popMenu } from '../base/controls.ts';
import { dragKeys } from './treesel.ts';
import { pickStyle, styleRows } from './filestyle.ts';
import { pref } from '../base/prefs.ts';
import { bound, show } from '../base/binds.ts';
import { api, atWs, gemOf, imgUrl, isPinned, edShown, mode, pageUrl, S } from '../base/model.ts';
import { copyPicture } from '../base/images.ts';
import { isPicture } from '../base/follow.ts';
import { attachToChat } from './modes.ts';
import { inAway, isPlace, sortOf } from '../base/files.ts';
import { copyPath } from './tree.ts';
import { newFile, newInTab } from './newfile.ts';
import { setSave, showErr } from '../base/util.ts';
import { esc } from '../base/text.ts';
import { floatMake } from './float.ts';
import { gem } from '../base/kinds.ts';
import { col } from '../base/theme.ts';
import { hereOf, openFile } from './open.ts';
import { hasShortcut, toggleShortcut } from './shortcuts.ts';
import { createRows } from '../ue/create.ts';
import { fileBlame, fileHistory } from '../git/git.ts';
import type { Where } from './open.ts';
import type { Pin } from '../base/types.ts';
import { focusItem } from '../focus/focusmenu.ts';
import { upFirst } from '../base/words.ts';

interface Target {
  kind: string;
  path: string;
  dir: string;
  name: string;
}
interface Item {
  label: string;
  icon: string;
  svg?: string;
  run: (x: Target, e: MouseEvent) => unknown;
  key?: string;
  tip?: string;
  def?: boolean;
  pageOnly?: boolean;
}
type Row = Item | '-' | 'as' | 'style';

const file = (x: Target) => x.kind === 'file';
const folder = (x: Target) => x.kind === 'folder';
const isPage = (x: Target) => file(x) && !!pageUrl(x.path) && sortOf(x.path) === 'page';
const pinOf = (x: Target): Pin => ({ kind: 'file', path: x.path });
const styled = (x: Target) => dragKeys(x.path).flatMap((k) => (S.thoughts.has(k) ? [{ kind: 'file', path: k }] : S.dirs.get(k)?.kind === 'folder' ? [{ kind: 'dir', path: k }] : []));

const UE_KEY: Record<string, string> = { ueClass: 'ueNewClass', ueModule: 'ueNewModule', uePlugin: 'ueNewPlugin' };
const PLACES: Record<string, [string, string, string]> = {
  tab: ['open in a tab', 'tab', 'a tab in the editor, next to your other tabs'],
  editor: ['open in the editor', 'editor', 'a tab in the editor: it takes you there'],
  quick: ['open in the Quick Window', 'quick', "each file is a tab in this project's one Quick Window, and you stay where you are"],
  window: ['open in a new window', 'newWin', 'a full window of its own, a new one each time'],
  group: ['open in a new group', 'group', 'a new group to the right in the editor, beside what you are reading'],
  browser: ['open in default browser', 'outBrowser', 'outside Amethyst, in the browser set in settings'],
};
const ORDER: Record<string, Where[]> = { tab: ['tab', 'quick', 'window', 'group', 'browser'], quick: ['quick', 'window', 'tab', 'browser'] };

let text = false;
const how = (x: Target, w: Where) => (!isPage(x) || w === 'browser' ? '' : text ? ', as text' : ", as a page in Amethyst's browser");
function opens(x: Target): Row[] {
  const here = hereOf();
  const rows: Row[] = ORDER[here].filter((w) => w !== 'browser' || isPage(x)).map((w) => {
    const [label, icon, tip] = PLACES[w === 'tab' && here !== 'tab' ? 'editor' : w];
    return { label, icon, tip: `${upFirst(label)}\n${upFirst(tip)}${how(x, w)}.`, def: w === here, key: w === here ? 'double-click' : w === 'window' ? 'middle click' : '', pageOnly: w === 'browser', run: (t: Target) => openFile(t.path, w, { text: w !== 'browser' && text }) };
  });
  return isPage(x) ? ['as', ...rows] : rows;
}

const lost = (x: Target) => isPlace(x.path) && !!S.dirs.get(x.path)?.missing;
function rowsOf(x: Target): Row[] {
  const place = isPlace(x.path), away = inAway(x.path);
  const drop: Row = { label: 'remove from explorer', icon: 'x', key: 'del', tip: 'Remove from explorer\nTakes the folder off this list. Nothing on disk changes.', run: (t) => removePlace(t.path) };
  if (lost(x)) return [{ label: 'find it again…', icon: 'reveal', tip: 'Find it again\nPick where the folder is now.', run: (t) => findPlace(t.path) }, { label: 'copy path', icon: 'copy', run: (t) => copyPath(t.path) }, '-', drop];
  const rows: Row[] = [
    { label: 'new file…', icon: 'newFile', run: (t) => (!edShown() ? floatMake('text', '', t.dir) : newFile(t.dir)) },
    { label: 'new board', icon: 'newBoard', run: (t) => newInTab('board', null, t.dir) },
    { label: 'new folder…', icon: 'newFolder', run: (t) => newFolder(t.dir) },
  ];
  if (x.kind === 'project' && !atWs() && pref('explorer:away')) rows.push({ label: 'add a folder from elsewhere…', icon: 'reveal', tip: 'Add a folder from elsewhere\nShows a folder from another place or drive below this project. It stays where it is.', run: () => addPlace() });
  if (folder(x) || x.kind === 'project') rows.push(...createRows(x.dir).map((r) => ({ ...r, key: show(bound(UE_KEY[r.icon])) })));
  const focus = folder(x) || x.kind === 'project' ? focusItem(x.dir) : null;
  if (focus) rows.push('-', { label: focus.label === 'unfocus' ? 'show the whole project' : 'show only this folder', icon: '', svg: focus.svg, tip: focus.tip, run: focus.run });
  if (file(x)) {
    rows.push('-', ...opens(x));
    if (mode() === 'orch') rows.push({ label: 'add to chat', icon: 'toChat', key: 'ctrl right-click', run: (t) => attachToChat(t.path) });
  }
  rows.push('-');
  if (!place && (file(x) || folder(x))) rows.push({ label: 'rename…', icon: 'rename', key: 'f2', run: (t) => (file(t) ? renameFile(t.path) : renameFolder(t)) });
  rows.push({ label: 'copy path', icon: 'copy', run: (t) => copyPath(t.path) });
  if (x.kind !== 'project' && !away) rows.push({ label: 'copy relative path', icon: 'copy', run: (t) => copyPath(t.path, true) });
  if (file(x) && isPicture(x.path)) rows.push({ label: 'copy image', icon: 'copy', run: (t) => copyPicture(imgUrl(t.path)).then(() => setSave('copied the image'), () => setSave('could not copy', true)) });
  rows.push({ label: `show in ${fileManager()}`, icon: 'reveal', run: (t) => api('POST', '/api/reveal', { path: t.path }).catch(showErr) });
  if ((file(x) || folder(x)) && !away && !S.wsEditor) rows.push('-', { label: file(x) ? "show the file's history" : "show the folder's history", icon: 'git', run: (t) => fileHistory(t.path) });
  if (file(x) && !away && !S.wsEditor) rows.push({ label: 'show who changed each line', icon: 'git', run: (t) => fileBlame(t.path) });
  if (place) rows.push('-', drop);
  else if (file(x) || folder(x)) rows.push('-', { label: 'archive…', icon: 'archive', key: 'del', run: (t) => removeAsked(t.path) });
  if (file(x)) rows.push('-', { label: isPinned(pinOf(x)) ? 'unpin' : 'pin', icon: 'pin', run: (t) => togglePin(pinOf(t)) });
  if ((file(x) || folder(x)) && !S.wsEditor) {
    const k = file(x) ? 'file' : 'dir';
    rows.push({ label: hasShortcut(x.path, k) ? 'remove shortcut from dashboard' : 'pin shortcut to dashboard', icon: 'topDash', tip: 'Dashboard shortcut\nPins a quick-open icon to the Dashboard bar. You can also drag it onto the bar.', run: (t) => toggleShortcut(t.path, k) });
  }
  if ((file(x) || folder(x)) && pref('filestyle:on')) rows.push(...(file(x) ? ['style' as const] : ['-' as const, 'style' as const]));
  return rows;
}

async function renameFolder(x: Target) {
  const name = await ask({ title: 'rename', value: x.name });
  if (name && name !== x.name) renameDir(x.path, name);
}
export type MenuTarget = HTMLElement | { dir: string } | { open: string };
function targetOf(el: MenuTarget | null | undefined): Target | undefined {
  if (!el) return undefined;
  const openPath = el instanceof HTMLElement ? el.dataset.open : 'open' in el ? el.open : undefined;
  if (openPath) {
    const t = S.thoughts.get(openPath);
    return t && { kind: 'file', path: t.path, dir: t.dir, name: t.name };
  }
  const dirKey = el instanceof HTMLElement ? (el.dataset.dir ?? '') : 'dir' in el ? el.dir : '';
  const c = S.dirs.get(dirKey);
  return c && { kind: c.path ? 'folder' : 'project', path: c.loc, dir: c.loc, name: c.name };
}

export function renameRow(el: HTMLElement) {
  const x = targetOf(el);
  if (x && file(x)) renameFile(x.path);
  else if (x && folder(x) && !isPlace(x.path)) renameFolder(x);
}

function headOf(x: Target) {
  const th = file(x) ? S.thoughts.get(x.path) : null;
  return th ? menuHead(gemOf(th), x.name, `color:${col(th.color)}`) : menuHead(gem(x.kind === 'project' ? 'project' : 'folder'), x.name);
}
const seg = (v: string) => `<span class="as-v${text === (v === 'text') ? ' on' : ''}" role="radio" tabindex="0" aria-checked="${text === (v === 'text')}" data-as="${v}">${v}</span>`;
const asRow = () => `<div class="as" role="radiogroup" aria-label="show as" title="Show as&#10;Page draws it in Amethyst's browser. Text shows its HTML, to edit.">${ICONS.page}<span>show as</span><span class="as-seg">${seg('page')}${seg('text')}</span></div>`;
const rowHtml = (it: Item, i: number) =>
  `<button class="mi${it.def ? ' def' : ''}" data-ti="${i}"${it.tip ? ` title="${esc(it.tip)}"` : ''}${it.pageOnly && text ? ' hidden' : ''}><i class="tb-ic">${it.svg ?? (ICONS[it.icon] || ICONS.blank)}</i><span class="mi-n">${esc(it.label)}</span>${chip(it.key || '')}</button>`;

let open: { x: Target; rows: Row[] } | null = null, fly = '';
function paint(x: Target) {
  const rows = rowsOf(x);
  let html = '', line = false;
  rows.forEach((it, i) => {
    if (it === '-') return void (line = !!html);
    if (line) html += '<div class="sep"></div>';
    line = false;
    html += it === 'as' ? asRow() : it === 'style' ? styleRows(styled(x), fly) : rowHtml(it, i);
  });
  open = { x, rows };
  return headOf(x) + bands({ actions: html });
}

export function treeMenu(e: MouseEvent, el: MenuTarget, again = false) {
  const x = targetOf(el);
  if (!x) return;
  e.preventDefault();
  if (!again) (text = false), (fly = '');
  const html = paint(x), rows = open!.rows;
  popMenu(e.clientX, e.clientY, html, (b) => {
    if (b.dataset.fly) {
      fly = fly === b.dataset.fly ? '' : b.dataset.fly;
      treeMenu(e, el, true);
      return fly ? flyFocus()?.focus() : focusInMenu(`[data-fly="${b.dataset.fly}"]`);
    }
    if (pickStyle(styled(x), b)) return treeMenu(e, el, true), flyFocus()?.focus();
    const it = rows[+b.dataset.ti!];
    if (it && typeof it === 'object') it.run(x, e);
  });
  keepMenu(() => treeMenu(e, el, true));
}

function pickAs(v: string) {
  if (!open || text === (v === 'text')) return;
  text = v === 'text';
  for (const s of menuQueryAll<HTMLElement>('[data-as]')) {
    const on = text === (s.dataset.as === 'text');
    s.classList.toggle('on', on);
    s.setAttribute('aria-checked', String(on));
  }
  for (const it of opens(open.x)) {
    if (typeof it !== 'object') continue;
    const i = open.rows.findIndex((r) => typeof r === 'object' && r.label === it.label);
    const b = menuQuery<HTMLElement>(`.mi[data-ti="${i}"]`);
    if (i < 0 || !b) continue;
    open.rows[i] = it;
    b.removeAttribute('data-tip');
    b.title = it.tip || '';
    b.hidden = !!it.pageOnly && text;
  }
}
onMenu('click', (e) => {
  const s = (e.target as Element).closest<HTMLElement>('[data-as]');
  if (s) pickAs(s.dataset.as!);
});
onMenu('keydown', (e) => {
  const k = e as KeyboardEvent;
  const s = (k.target as Element).closest<HTMLElement>('[data-as]');
  if (!s || (k.key !== 'Enter' && k.key !== ' ')) return;
  k.preventDefault();
  pickAs(s.dataset.as!);
});
onMenuClose(() => (open = null));
