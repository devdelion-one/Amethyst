import { agentWord } from '../base/agents.ts';
import { ICONS, markBadge } from '../base/controls.ts';
import { dirIcon, fileIcon, fileTint, nameHtml } from '../base/filelook.ts';
import { DEFAULT, GLYPH, NAME, gem } from '../base/kinds.ts';
import { S, dirGem, hexOr, inboxLoc, inboxTint, levelKey, matches, styleMark, tintOf, within } from '../base/model.ts';
import { page } from '../base/page.ts';
import { chatOn, pref } from '../base/prefs.ts';
import { agentsOf, esc } from '../base/text.ts';
import { col } from '../base/theme.ts';
import type { Folder, Note } from '../base/types.ts';
import { parentOf, store } from '../base/util.ts';

export const agentsOn = (rel: string): string[] => (pref('agentMarks') ? agentsOf(rel).filter(chatOn) : []);
export const agentWords = (ags: string[]): string => ags.map(agentWord).join(' and ');
export const agentTag = (a: string): string => `<span class="ag-mk" data-ag="${a}" title="Read by ${agentWord(a)}&#10;A file ${agentWord(a)} reads for its instructions, skills or settings.">${agentWord(a)}</span>`;
export const agentMark = (rel: string): string => agentsOn(rel).map(agentTag).join('');
const folder = (loc: string) => S.dirs.get(loc)?.kind === 'folder';
const pkey = (loc: string) => levelKey() + '|' + loc;
export const isOpen = (loc: string, filter = true): boolean => (filter && !!S.query) || (folder(loc) ? S.expanded.has(pkey(loc)) : !S.collapsed.has(loc));
export function setOpen(loc: string, open: boolean) {
  if (folder(loc)) open ? S.expanded.add(pkey(loc)) : S.expanded.delete(pkey(loc));
  else open ? S.collapsed.delete(loc) : S.collapsed.add(loc);
  store.set('collapsed', [...S.collapsed]);
  store.set('expanded', [...S.expanded]);
}
export function pick(path: string | null) {
  S.picked = path;
}
let anchor: string | null = null;
export function mark(key: string | null, how: string): boolean {
  if (how === 'clear' || how === 'one') {
    S.marked = new Set(how === 'one' ? [key!] : []);
    anchor = how === 'one' ? key : null;
    return true;
  }
  if (!S.marked.size && S.picked) S.marked = new Set([S.picked]);
  if (how === 'toggle') {
    if (S.marked.has(key!)) S.marked.delete(key!);
    else S.marked.add(key!);
    anchor = key;
    return true;
  }
  const a = S.thoughts.get(anchor as string), t = S.thoughts.get(key!);
  if (!a || !t || a.dir !== t.dir) return false;
  const rows = (S.dirs.get(a.dir)?.thoughts ?? []).filter(matches).map((t) => t.path);
  const i = rows.indexOf(anchor as string), j = rows.indexOf(key!);
  if (i < 0 || j < 0) return false;
  S.marked = new Set(rows.slice(Math.min(i, j), Math.max(i, j) + 1));
  return true;
}
const marked = (key: string) => S.marked.size > 1 && S.marked.has(key);
export function dragKeys(key: string): string[] {
  const keys = S.marked.size > 1 && S.marked.has(key) ? [...S.marked] : [key];
  const parent = (k: string) => S.thoughts.get(k)?.dir ?? S.dirs.get(k)?.parent;
  return keys.filter((k) => !keys.some((f) => f !== k && S.dirs.has(f) && parent(k) != null && within(parent(k)!, f)));
}
const foldButton = (loc: string, has: unknown, filter = true) => (has ? `<b class="tg ${isOpen(loc, filter) ? 'open' : ''}" data-toggle="${esc(loc)}" aria-label="${isOpen(loc, filter) ? 'fold' : 'unfold'}"></b>` : '<b class="tg"></b>');
const hid = (name: unknown) => (String(name).startsWith('.') ? 'hid' : '');
const ROW_CLS: Record<string, string> = { inbox: 'inbox-ti', folder: 'tf' };

export const inboxGo = (): string => `<button class="ib-go" data-gotoinbox tabindex="-1" title="Inbox\nShows the files in the inbox." aria-label="show the inbox">${gem('inbox')}</button>`;
export type TreeRow = { key: string; depth: number; html: () => string };

function fileRow(t: Note, depth: number, lit: string | null | undefined): string {
  const drag = `data-th="${esc(t.path)}" draggable="true" data-drag="file:${esc(t.path)}"`;
  return `<div class="ti tt ${hid(t.title)} ${S.open?.path === t.path || lit === t.path ? 'on' : ''} ${(S.marked.size > 1 ? marked(t.path) : S.picked === t.path) ? 'sel' : ''}" data-open="${esc(t.path)}" ${drag} title="${esc(t.title)}" data-tip-cut=".nm" style="--d:${depth};--tc:${esc(col(t.color))}"><b class="tg"></b><i class="gl" style="${fileTint(hexOr(t.meta?.color, null) ? col(t.meta!.color as string) : t.board ? col(DEFAULT.board) : null)}">${fileIcon(t.board)}</i><span class="nm">${nameHtml(t.title)}</span>${agentsOf(parentOf(t.path) + '/').length ? '' : agentMark(t.path)}${markBadge(styleMark(t))}</div>`;
}

function inboxRow(ib: Folder, depth: number, filter = true): string {
  const attrs = `data-drop="${esc(ib.loc)}"`;
  const n = filter ? ib.thoughts.filter(matches).length : ib.thoughts.length;
  return `<div class="ti inbox-ti ib-ti ${S.ctx === inboxLoc() ? 'on' : ''}" data-inbox ${attrs} style="--d:${depth};--bc:${esc(inboxTint())}">${foldButton('#inbox', ib.thoughts.length || ib.kids.length, filter)}<i class="sq">${gem('inbox')}</i><span class="nm">${NAME.inbox.toUpperCase()}</span><span class="n">${n || ''}</span></div>`;
}

function folderRow(c: Folder, depth: number, top: boolean, filter = true): string {
  const tip = top && c.path ? ` title="${esc(`${c.path}
Where this folder is on disk.`)}" data-tip-mono` : '';
  const attrs = `data-drop="${esc(c.loc)}" ${c.kind !== 'inbox' && !c.path.includes('/') ? 'data-fold' : ''} ${c.loc === '' ? '' : `draggable="true" data-drag="dir:${esc(c.loc)}"`}`;
  return `<div class="ti ${ROW_CLS[c.kind]} ${S.ctx === c.loc ? 'on' : ''} ${marked(c.loc) ? 'sel' : ''}" data-dir="${esc(c.loc)}"${tip} ${attrs} style="--d:${depth};--bc:${esc(tintOf(c))}">${foldButton(c.loc, c.thoughts.length || c.kids.length, filter)}${c.kind === 'inbox' && c.path ? `<i class="sq">${dirGem(c)}</i>` : `<i class="sq" style="${top ? '--ic:var(--bc)' : hexOr(c.meta?.color, null) ? `--ic:${esc(col(c.meta!.color as string))}` : ''}">${dirIcon(isOpen(c.loc, filter))}</i>`}<span class="nm">${esc(c.name)}</span>${c.path && !agentsOf(parentOf(c.path) + '/').length ? agentMark(c.path + '/') : ''}${markBadge(styleMark(c))}${!c.path && S.inbox && pref('inboxShortcut') ? inboxGo() : ''}</div>`;
}

let kept = '';
export const keepShown = (path: string) => (kept = path);

export function treeRows(root: Folder, filter = true): TreeRow[] {
  const out: TreeRow[] = [], lit = page.shownPath?.();
  const files = (list: Note[], depth: number) => {
    for (const t of list) if (!filter || matches(t)) out.push({ key: 'f:' + t.path, depth, html: () => fileRow(t, depth, lit) });
  };
  const folder = (c: Folder, depth: number) => {
    const at = out.length;
    out.push({ key: 'd:' + c.loc, depth, html: () => folderRow(c, depth, c === root, filter) });
    if (!isOpen(c.loc, filter) || depth > 40) return;
    for (const k of c.kids) folder(k, depth + 1);
    files(c.thoughts, depth + 1);
    if (filter && S.query && c !== root && out.length === at + 1 && kept !== c.loc && !kept.startsWith(c.loc + '/')) return void (out.length = at);
    const ib = S.inbox;
    if (c.path || !ib) return;
    out.push({ key: 'i', depth: depth + 1, html: () => inboxRow(ib, depth + 1, filter) });
    if (!isOpen('#inbox', filter)) return;
    for (const k of ib.kids) folder(k, depth + 2);
    files(ib.thoughts, depth + 2);
  };
  folder(root, 0);
  return out;
}

export function sidePic(focusIcon: string): string {
  const rows = [
    `<div class="ti tf" style="--d:0"><b class="tg open"></b><i class="sq">${dirIcon(true)}</i><span class="nm">Project</span>${inboxGo()}</div>`,
    `<div class="ti tf" style="--d:1"><b class="tg open"></b><i class="sq">${dirIcon(true)}</i><span class="nm">src</span></div>`,
    `<div class="ti tt" style="--d:2"><b class="tg"></b><i class="gl">${fileIcon()}</i><span class="nm">${nameHtml('CLAUDE.md')}</span>${agentTag('claude')}</div>`,
    `<div class="ti tt" style="--d:2"><b class="tg"></b><i class="gl">${fileIcon()}</i><span class="nm">${nameHtml('plan.md')}</span>${markBadge(1)}</div>`,
    `<div class="ti tt" style="--d:1"><b class="tg"></b><i class="gl">${fileIcon()}</i><span class="nm">${nameHtml('README.md')}</span></div>`,
  ].join('');
  return `<aside class="box hr-side" id="side"><span class="bt">Explorer</span><button class="x" id="tree-fold">${ICONS.foldAll}</button><button class="x" id="tree-focus">${focusIcon}</button><input id="search" placeholder="search (/)" readonly tabindex="-1"><div id="tree" class="hr-area">${rows}</div></aside>`;
}

export function containerOptions(skip: string | null = null, indent = 0): string {
  let h = '';
  const opt = (c: Folder, depth: number) => {
    if (c.loc === skip) return;
    const ib = c === S.inbox;
    h += `<option value="${esc(c.loc)}">${'&nbsp;&nbsp;'.repeat(depth + indent)}${ib ? GLYPH.inbox : c.kind === 'inbox' ? GLYPH.project : GLYPH[c.kind]} ${esc(ib ? NAME.inbox.toUpperCase() : c.kind === 'inbox' ? c.name.toUpperCase() : c.name)}</option>`;
    if (c.kind === 'inbox' && S.inbox) opt(S.inbox, depth + 1);
    if (depth < 40) for (const k of c.kids) opt(k, depth + 1);
  };
  for (const r of S.roots) opt(r, 0);
  return h;
}
