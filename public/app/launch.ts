import { hideMenu, ICONS, rowIcons } from '../base/controls.ts';
import { markdown } from '../base/markdown.ts';
import { isOff } from '../base/prefs.ts';
import { onPjHidden, pjHidden, setPjHidden } from './pjhide.ts';
import { icon } from '../base/icon.ts';
import { api, atLaunch, atWs, HOME, levelKey, pjColor, S } from '../base/model.ts';
import { page } from '../base/page.ts';
import { $, quietly, showErr, store } from '../base/util.ts';
import { esc } from '../base/text.ts';
import type { Project, WorkspaceEntry } from '../base/types.ts';
import { plural } from '../base/words.ts';

const stackm = (c: string) => `<span class="stackm" style="--pc:${esc(c)}"><i></i><i></i><i></i></span>`;
const COLS = [['folder', ''], ['eye', '24px']];
function pjRow(p: Project, lit: boolean) {
  const off = !p.missing && pjHidden(p.id), eye = off ? "Hidden from the dock\nThis project is hidden from this Amethyst's dock. Click to show it there." : "Hide from the dock\nTakes this project out of this Amethyst's dock. It stays in the workspace.";
  return `<div class="pjr${p.missing ? ' missing' : ''}${lit ? ' on' : ''}${off ? ' gone' : ''}" data-pjsel="${esc(p.id)}" title="${esc(p.path)}\nThe project's folder. Click to open the project.\n\nRight-click to rename it, color it or choose which projects show in the dock." data-tip-mono>
    ${stackm(pjColor(p))}<span class="pr-t"><b class="pr-n">${esc(p.name)}</b><span class="pr-p">${p.missing ? 'folder not found' : esc(p.path)}</span></span>${p.missing ? '<span class="pr-eye"></span>' : `<button class="pr-eye" data-pjeye="${esc(p.id)}" title="${esc(eye)}" aria-label="${off ? 'show in the dock' : 'hide from the dock'}">${icon(off ? 'eyeOff' : 'eye')}</button>`}</div>`;
}
export function ordered(list: WorkspaceEntry[], openedOf: (w: WorkspaceEntry) => number) {
  const pinned = list.filter((x) => x.pin).sort((a, b) => a.pin! - b.pin!);
  const rest = list.filter((x) => !x.pin).sort((a, b) => (openedOf(b) || 0) - (openedOf(a) || 0));
  return pinned.concat(rest);
}
function fillStart(el: HTMLElement, name: string, list: Project[], lit: Project | null, shown: string[][]) {
  const q = (s: string) => el.querySelector<HTMLElement>(s)!, pj = q('.st-pj');
  q('#st-title').textContent = name;
  q('#st-ic').innerHTML ||= ICONS.workspaces;
  q('#st-n').textContent = String(list.length);
  for (const [k] of COLS) pj.classList.toggle('no-' + k, !shown.some((c) => c[0] === k));
  q('#st-grid').innerHTML = list.map((p) => pjRow(p, p === lit)).join('');
  pj.style.setProperty('--pjr-cols', ['30px minmax(0, 1fr)', ...shown.map((c) => c[1]).filter(Boolean)].join(' '));
}
export function startPic(name: string, desc: string, note: string, list: Project[]) {
  const el = $('#start').cloneNode(true) as HTMLElement, q = (s: string) => el.querySelector<HTMLElement>(s)!;
  fillStart(el, name, list, list[0], COLS);
  q('#st-desc').textContent = desc;
  q('#st-desc').removeAttribute('contenteditable');
  q('#st-note .md').innerHTML = markdown(note);
  for (const s of ['.st-newg', '.pjr.head', '#st-desc', '#st-note']) q(s).hidden = false;
  for (const s of ['#st-hid', '#st-left']) q(s).remove();
  q('.st-cols').classList.remove('no-note');
  el.removeAttribute('data-edge');
  return el.outerHTML;
}
export function renderStart() {
  const opened = store.get('opened', {});
  const when = (p: Project): number => opened[levelKey(S.wid, p.id)] || 0;
  const list = S.projects;
  for (const el of [$('#st-title'), $('#st-ic')]) el.title = S.ws?.dir ? `${S.ws.dir}\nThe workspace's folder.` : '';
  const nh = list.filter((p) => !p.missing && pjHidden(p.id)).length;
  $('#st-hid').textContent = nh ? `· ${nh} hidden from the dock` : '';
  $('#st-hid').hidden = !nh;
  $<HTMLElement>('.st-sec .st-newg').hidden = isOff('wspage:off', 'newpj');
  $('.pjr.head').hidden = isOff('wspage:off', 'head');
  const last = list.reduce<Project | null>((m, p) => (when(p) && (!m || when(p) > when(m)) ? p : m), null);
  fillStart($('#start'), S.ws?.name || 'workspace', list, last, COLS.filter(([k]) => !isOff('wspage:off', k)));
  const desc = $('#st-desc');
  desc.hidden = isOff('wspage:off', 'desc');
  if (document.activeElement !== desc) desc.textContent = S.ws?.desc || '';
  const note = !isOff('wspage:off', 'note');
  $('#st-note').hidden = !note;
  $('.st-cols').classList.toggle('no-note', !note);
  const left = (S.roots[0]?.thoughts || []).filter((t) => !t.file).length;
  const el = $('#st-left');
  el.hidden = S.wid !== HOME || !left || !S.projects.some((p) => !p.missing);
  el.innerHTML = `${left} file${left === 1 ? ' is' : 's are'} still in the workspace folder. <button class="outline" data-movews>move ${left === 1 ? 'it' : 'them'} into a project</button>`;
}

let noteText: string | null | undefined, noteFor = '', noteBusy = false;
let noteShown = false, noteAsked = '', noteAgain = false;
export function followNote() {
  const c = $('#app').classList;
  const on = c.contains('ws') && !c.contains('launch') && !c.contains('wsed') && !c.contains('decked') && !isOff('wspage:off', 'note');
  if (on && (!noteShown || noteAsked !== S.wid)) loadNote();
  noteShown = on;
}
window.addEventListener('focus', () => noteShown && loadNote());
async function loadNote() {
  const wid = S.wid;
  if (!wid || !S.ws) return;
  if (noteBusy) return void (noteAgain = true);
  noteBusy = true;
  noteAsked = wid;
  let text: string | null = '';
  try {
    const r = await quietly(api('GET', '/api/wsnote', undefined, ''), { text: '' as string | null });
    text = r.text;
  } finally {
    noteBusy = false;
  }
  if (noteAgain) return void ((noteAgain = false), loadNote());
  if (S.wid !== wid || (text === noteText && wid === noteFor)) return;
  noteText = text;
  noteFor = wid;
  $('#st-note .md').innerHTML = text ? markdown(text, { front: true }) : '';
}
async function editNote() {
  try {
    const { path } = await api('POST', '/api/wsnote', {}, '');
    noteText = undefined;
    await page.openFiles([path]);
    loadNote();
  } catch (e) {
    showErr(e);
  }
}
$<HTMLElement>('#st-note').addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('[data-wsnote]') || ((e.target as HTMLElement).closest('.sn-body') && !(e.target as HTMLElement).closest('a') && !getSelection()!.toString())) editNote();
});

const SHOWN = 10;
function pjCode(name: string) {
  const w = name.match(/\p{Lu}+(?!\p{Ll})|\p{Lu}?\p{Ll}+|\p{Lo}+|\p{N}+/gu) || [name];
  return (w.length > 1 ? w.slice(0, 3).map((x) => [...x][0]).join('') : [...w[0]].slice(0, 3).join('')).toUpperCase();
}
export function wsTile(w: WorkspaceEntry, pin = !isOff('launch:off', 'pin')) {
  const n = w.projects.length, k = n > SHOWN ? SHOWN - 1 : SHOWN;
  const wrong = w.missing ? 'folder not found' : w.locked ? 'click to open its folder again' : '';
  const top = w.projects.slice(0, k).map((p) => `<span class="wt-p" title="${esc(p.name)}&#10;A project in this workspace. Click to open the workspace.">${stackm(pjColor(p))}<small>${esc(pjCode(p.name))}</small></span>`).join('') + (n > k ? `<span class="wt-more">+${n - k}</span>` : '');
  const tip = `${w.path}\nThe folder this workspace keeps its projects in.\n\nRight-click to rename it, color it or remove it.`;
  return `<div class="ws-tile${w.missing ? ' missing' : ''}" data-wssel="${esc(w.id)}" tabindex="0" title="${esc(tip)}" data-tip-mono>
    <div class="wt-top">${top || '<span class="wt-none">no projects yet</span>'}</div>
    <div class="wt-b"><b>${esc(w.name)}</b>${w.home ? '<span class="tag" title="Home&#10;The workspace that earlier versions of the app made by themselves.">home</span>' : ''}<span class="wt-path">${esc(w.path)}</span><span class="wt-n">${[`${plural(n, 'project')}`, wrong].filter(Boolean).join(' · ')}</span></div>${!pin ? '' : `<button class="ib wt-pin${w.pin ? ' on' : ''}" tabindex="-1" data-wspin="${esc(w.id)}" title="${w.pin ? 'Unpin&#10;The workspace goes back among the last opened.' : 'Pin&#10;Keeps this workspace in its place, instead of moving with the last opened.'}">${ICONS.pin}</button>`}</div>`;
}
export function renderLaunch() {
  const opened = store.get('wsOpened', {});
  const list = ordered([...S.workspaces], (w: WorkspaceEntry) => opened[w.id]);
  const resetVis = list.some((w) => w.pin) ? '' : 'visibility:hidden';
  $('#la-reset').setAttribute('style', resetVis);
  $('#la-n').textContent = list.length;
  const first = !list.length || (list.length === 1 && list[0].home && !list[0].projects.length);
  $('#la-line').textContent = first ? 'a workspace is one place for the projects that belong together' : 'Pick a workspace, or make a new one.';
  $('#la-grid').innerHTML = list.map((w) => wsTile(w)).join('') + `<button class="ws-tile new" data-newws tabindex="-1" title="New workspace&#10;Makes a workspace: a place for project folders that belong together." data-tip-keys="newWorkspace:new workspace"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg><span>new workspace</span></button>`;
}
const laStops = () => [$<HTMLElement>('#launch .la-acts [data-newws]'), ...$<HTMLElement>('#la-grid').querySelectorAll<HTMLElement>('[data-wssel]')];
document.addEventListener('keydown', (e) => {
  if (!atLaunch() || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || !$('#modal').hidden) return;
  const menu = $<HTMLElement>('#colormenu');
  if (e.key === 'Tab' && !menu.hidden) menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  else if (!menu.hidden) return;
  const a = document.activeElement as HTMLElement | null;
  if (a && a !== document.body && !a.closest('#launch, #status')) return;
  if (e.key === 'Tab') {
    const stops = laStops(), i = a ? stops.indexOf(a) : -1;
    e.preventDefault();
    stops[i < 0 ? (e.shiftKey ? stops.length - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
  } else if ((e.key === 'Enter' || e.key === ' ') && a?.matches('#la-grid [data-wssel], #launch .la-acts [data-newws]')) {
    e.preventDefault();
    a.click();
  }
});
rowIcons({ 'launch:off:pin': () => ICONS.pin, 'wspage:off:desc': () => ICONS.note, 'wspage:off:note': () => icon('file'), 'wspage:off:newpj': () => icon('plus'), 'wspage:off:head': () => icon('findAll'), 'wspage:off:folder': () => icon('folder'), 'wspage:off:eye': () => icon('eye') });
$<HTMLElement>('#launch').addEventListener('contextmenu', (e) => {
  if ((e.target as HTMLElement).closest('[data-wssel], a')) return;
  e.preventDefault();
  hideMenu(e.clientX, e.clientY, 'launch');
});

$<HTMLElement>('#st-grid').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pjeye]');
  if (!b) return;
  e.stopPropagation();
  setPjHidden(b.dataset.pjeye!, !pjHidden(b.dataset.pjeye!));
});
onPjHidden(() => atWs() && renderStart());
$<HTMLElement>('#start').addEventListener('contextmenu', (e) => {
  if ((e.target as HTMLElement).closest('[data-pjsel], #st-desc:focus, a')) return;
  e.preventDefault();
  hideMenu(e.clientX, e.clientY, 'wspage');
});

export function lastWorkspace() {
  const opened = store.get('wsOpened', {});
  return [...S.workspaces].filter((w) => !w.missing).sort((a, b) => (opened[b.id] || 0) - (opened[a.id] || 0))[0] || null;
}
