import { setCtx, setSolo } from './actions.ts';
import { ask } from '../base/dialog.ts';
import { bands, colorRow, fileManager, focusInMenu, ICONS, inMenu, flyFocus, gripRow, gripRuns, keepMenu, menuHead, miRow, moveMenu, onMenu, onMenuClose, popMenu, topRow, trayName } from '../base/controls.ts';
import { sortable } from '../base/sortable.ts';
import { closeEditorNow, flushNow } from '../editor/editor.ts';
import { decks } from '../decks/decks.ts';
import { api, atLaunch, atWs, HOME, wsColor, mode, pjColor, projectOf, S, showPid } from '../base/model.ts';
import { blankTree, hydrateTree, setWorkspacePins, treeAsked } from './load.ts';
import { pjMark } from '../base/kinds.ts';
import { col } from '../base/theme.ts';
import { onWsAllMenu, peekProjectColor } from './dock.ts';
import { dockProjects, pjHidden, setDockOrder, setPjHidden } from './pjhide.ts';
import { setMode } from './modes.ts';
import { loadTabsAndChats } from './groups.ts';
import { dropExt, openExternal, openInTab, sync } from './tabs.ts';
import { $, amKey, setSave, showErr, store, baseName, joinPath, caseKey } from '../base/util.ts';
import { esc } from '../base/text.ts';
import { page } from '../base/page.ts';
import { refuse } from '../base/notify.ts';
import { clearSearch, leaveLoads, reload, takeLoads } from './views.ts';
import { switched } from './places.ts';
import { lastWorkspace, ordered } from './launch.ts';
import { announce, WIN } from '../base/windows.ts';
import type { Project, Tab, WorkspaceEntry } from '../base/types.ts';
import { plural } from '../base/words.ts';

const DESKTOP = window.amethyst?.desktop ? window.amethyst : null;
const under = (parent: string, name: string) => joinPath(parent, name.replace(/[\\/:*?"<>|]/g, ' ').trim());
const dirKey = (p: string) => caseKey(String(p || '').trim().replace(/[\\/]+/g, '/').replace(/\/$/, ''));

async function leaveLevel() {
  await flushNow();
  closeEditorNow();
  S.wsEditor = false;
  store.del('wsEditor' + amKey);
}
function arrive() {
  showPid();
  announce();
  loadTabsAndChats();
  setCtx('');
  setSolo(null);
  clearSearch();
  page.render();
}

let trips = 0, leaving: Promise<void> | null = null, trip: Promise<boolean> = Promise.resolve(true);
const here = (wid: string, pid: string) => !leaving && wid === S.wid && pid === S.pid;
function go(wid: string, pid: string, made?: Project): Promise<boolean> {
  if (here(wid, pid)) return trip;
  const n = ++trips;
  S.switching = true;
  leaveLoads();
  leaving ||= leaveLevel().finally(() => (leaving = null));
  return (trip = leaving.then(() => n === trips && enter(wid, pid, () => n === trips, made)).catch((e) => (showErr(e), n === trips)).finally(() => {
    if (n !== trips) return;
    takeLoads();
    S.switching = false;
    switched();
  }));
}
async function enter(wid: string, pid: string, still: () => boolean, made?: Project): Promise<boolean> {
  if (wid !== S.wid) {
    S.wid = wid;
    S.projects = [];
    S.ws = null;
  }
  S.pid = pid;
  if (pid && !projectOf(pid)) {
    if (made) S.projects = [...S.projects, made];
    S.ws = null;
  }
  takeLoads();
  const kept = !!pid && !!S.ws && hydrateTree(), joined = !kept && treeAsked();
  if (!kept) blankTree();
  arrive();
  if (!kept) await reload();
  if (!still()) return false;
  await sync();
  if (!still()) return false;
  if (kept || joined) reload().catch(showErr);
  setSave('');
  return true;
}

export async function switchLevel(pid: string, over?: Element): Promise<boolean> {
  const p = pid && projectOf(pid);
  if (!here(S.wid, pid) && pid && (!p || p.missing)) return refuse(over, { title: "That project's folder is not there" }), true;
  return go(S.wid, pid);
}

export async function switchWorkspace(wid: string, over?: Element, pid = ''): Promise<boolean> {
  const w = (wid && S.workspaces.find((x) => x.id === wid)) as WorkspaceEntry | undefined;
  if (!here(wid, pid) && w?.missing) return refuse(over, { title: "That workspace's folder is not there" }), true;
  return go(wid, pid);
}

export const goUp = () => (S.pid ? switchLevel('') : S.wid ? switchWorkspace('') : null);
export function stepProject(d: number) {
  const list = S.projects.filter((p) => !p.missing && (p.id === S.pid || !pjHidden(p.id)));
  if (!list.length) return;
  const i = list.findIndex((p) => p.id === S.pid);
  return switchLevel(list[i < 0 ? (d > 0 ? 0 : list.length - 1) : (i + d + list.length) % list.length].id);
}

export async function newProject() {
  const r = await ask({
    title: 'new project',
    text: 'A project in this workspace: your next idea, or a folder already on disk, like *a game*, *a website*, *a research folder*. Amethyst keeps its tabs, chats and terminals for you.',
    label: 'name',
    about: 'Its name in Amethyst. The folder keeps its own. Change it any time: right-click the project.',
    placeholder: 'e.g. Portfolio',
    folder: {
      follow: (name) => under(S.wsSuggest, name),
      pick: DESKTOP && ((at) => DESKTOP.pickFolder({ title: "the project's folder", defaultPath: at })),
      about: "Type a new folder and it's made for you, or browse to one you already have: nothing in it changes. It can be anywhere on disk. The same folder can be several projects, each with its own tabs, chats and terminals.",
      note: twinNote,
    },
  });
  if (r) addProject({ name: r.name, path: r.path });
}
function twinNote(dir: string) {
  const t = S.projects.find((p) => dirKey(dir) && dirKey(p.path) === dirKey(dir));
  return t ? `“${t.name}” uses this folder too. This makes another project on it: the same files, its own tabs, chats and terminals.` : '';
}

export async function addProject(body: { id?: string; name: string; path: string }) {
  try {
    const wid = S.wid, p = body.id ? body : await api('POST', '/api/project', body, '');
    if (S.wid === wid) await go(wid, p.id, p);
    setSave(`new project: ${p.name}`);
  } catch (e) {
    showErr(e);
  }
}

async function putList(kind: 'projects' | 'workspaces', list: unknown[], saved: () => unknown = () => {}) {
  try {
    await (kind === 'projects' ? api('PUT', '/api/projects', { projects: list }, '') : api('PUT', '/api/workspaces', { workspaces: list }, '', ''));
    saved();
  } catch (e) {
    showErr(e);
  }
}

export async function updateProject(id: string, patch: Partial<Project>) {
  await putList('projects', S.projects.map((p) => (p.id === id ? { ...p, ...patch } : p)), () => Object.assign(projectOf(id) || {}, patch));
  if (atWs()) await page.reload();
  else page.render();
}

export async function removeProject(id: string) {
  const p = projectOf(id);
  if (!p) return;
  if (!(await ask({ title: `remove project`, text: `Take “${p.name}” off the workspace “${S.ws?.name}”? Nothing is deleted: its folder stays at ${p.path}.`, confirm: true }))) return;
  await putList('projects', S.projects.filter((x) => x.id !== id), () => decks.forget(`${S.wid}|${id}`));
  if (S.pid === id) return page.switchLevel('');
  page.reload();
}

export async function pinOrder(ids: string[]) {
  const rank = new Map<string, number>(ids.map((id, i) => [id, i + 1]));
  const next = S.workspaces.map((x) => ({ ...x, pin: rank.get(x.id) || null }));
  await putList('workspaces', next, () => setWorkspacePins(rank));
  page.reload();
}
export async function resetOrder() {
  if (!S.workspaces.some((x) => x.pin)) return;
  const next = S.workspaces.map((x) => ({ ...x, pin: null }));
  await putList('workspaces', next, () => setWorkspacePins(null));
  page.reload();
}

export async function showWsEditor(on: boolean) {
  if (mode() !== 'editor') setMode('editor');
  if (on === S.wsEditor || S.pid || !S.wid || S.switching) return;
  const wid = S.wid;
  await leaveLevel();
  if (S.switching || S.pid || S.wid !== wid) return;
  S.wsEditor = on;
  if (on) store.set('wsEditor' + amKey, S.wid);
  loadTabsAndChats();
  await sync();
}

export async function openFiles(paths: string[], opts?: Parameters<typeof openExternal>[1], over?: Element) {
  if (!paths.length) return;
  if (atLaunch()) await switchWorkspace(lastWorkspace()?.id || HOME);
  if (atLaunch()) return;
  if (atWs()) {
    if (WIN > 1) return refuse(over, { title: 'No project is open here', line: 'Open it in Window 1' });
    await showWsEditor(true);
  }
  for (const p of paths) await openExternal(p, opts);
}

export async function moveExt(t: Tab) {
  const live = S.projects.filter((p) => !p.missing);
  if (!live.length) return setSave('no project in this workspace yet');
  const name = baseName(t.abs!);
  const to = await ask({ title: `move “${name}”`, text: 'It leaves its folder and lands at the top of the project.', choices: live.map((p) => ({ label: p.name, value: p.id })) });
  if (!to) return;
  try {
    const { path } = await api('POST', '/api/ext/move', { path: t.abs, project: to }, '');
    dropExt(t.abs!);
    if (await switchLevel(to)) {
      if (!S.thoughts.has(path)) await reload();
      if (S.pid === to) await openInTab(path);
    }
    setSave(`moved “${name}” into ${projectOf(to)?.name}`);
  } catch (e) {
    showErr(e);
  }
}

export async function moveWsThoughts() {
  const list = (S.roots[0]?.thoughts || []).filter((t) => !t.file);
  const live = S.projects.filter((p) => !p.missing);
  if (!list.length || !live.length) return;
  const to = await ask({ title: `move ${plural(list.length, 'file')}`, text: 'Into which project? They land at its top, with the unsorted files. The originals go to the workspace archive.', choices: live.map((p) => ({ label: p.name, value: p.id })) });
  if (!to) return;
  try {
    await api('POST', '/api/paste', { cut: true, items: list.map((t) => ({ project: '', path: t.path })), project: to, dir: '' }, '');
    setSave(`moved ${plural(list.length, 'file')} into ${projectOf(to)?.name}`);
  } catch (e) {
    showErr(e);
  }
  reload();
}

export function askWorkspace(text = 'One place for the projects that belong together: *Games*, *Work*, *Studies*. They stay in their own folders; the workspace only lines them up.', value = '', note?: (path: string) => string, at?: { name: string; path: string }) {
  return ask({
    title: 'new workspace',
    text,
    value,
    label: 'name',
    about: 'Its name here. Change it any time: right-click its tile.',
    placeholder: 'e.g. Games',
    folder: {
      follow: (name) => (at && name === at.name ? at.path : under(S.wsNewSuggest, name)),
      pick: DESKTOP && ((dir) => DESKTOP.pickFolder({ title: "the workspace's folder", defaultPath: dir })),
      about: "Type a new folder and it's made for you, or browse… to one you already have: nothing in it changes, and the projects already in it show up. New projects are offered a place in it.",
      ...(note ? { note } : {}),
    },
  });
}
export async function newWorkspace() {
  const r = await askWorkspace();
  if (r) addWorkspace({ name: r.name, path: r.path });
}

async function addWorkspace(body: { name: string; path: string }) {
  try {
    const w = await api('POST', '/api/workspace', body, '', '');
    if (atLaunch()) await reload();
    await switchWorkspace(w.id);
    setSave(`new workspace: ${w.name}`);
  } catch (e) {
    showErr(e);
  }
}

let pjFly = '', menuPj = '';
let pjPeek: { els: HTMLElement[]; was: string[] } | null = null;
function unpeekPj() {
  peekProjectColor(null, null);
  pjPeek?.els.forEach((el, i) => (pjPeek!.was[i] ? el.style.setProperty('--pc', pjPeek!.was[i]) : el.style.removeProperty('--pc')));
  pjPeek = null;
}
function peekPj(sw: HTMLElement | null | undefined) {
  unpeekPj();
  if (!sw || !menuPj) return;
  const hex = sw.style.getPropertyValue('--pc');
  peekProjectColor(menuPj, hex);
  const at = CSS.escape(menuPj), els = [...document.querySelectorAll<HTMLElement>(`#st-grid .pjr[data-pjsel="${at}"] .stackm`)];
  pjPeek = { els, was: els.map((el) => el.style.getPropertyValue('--pc')) };
  for (const el of els) el.style.setProperty('--pc', hex);
}
onMenu('pointerover', (e) => peekPj((e.target as Element).closest<HTMLElement>('[data-pc]')));
onMenu('pointerout', (e) => {
  const rt = (e as PointerEvent).relatedTarget as Element | null;
  peekPj(inMenu(rt) ? rt!.closest<HTMLElement>('[data-pc]') : null);
});
onMenuClose(() => (unpeekPj(), (menuPj = '')));
const cardItem = (attrs: string, ic: string, label: string, key = '') => `<button class="mi" ${attrs}>${ic}<span class="mi-n">${esc(label)}</span>${key ? `<span class="k">${esc(key)}</span>` : ''}</button>`;
export function projectMenu(id: string, x: number, y: number, again = false) {
  const p = projectOf(id);
  if (!p) return;
  if (!again) pjFly = '';
  const color = colorRow({ k: 'pc', label: 'color', tip: "the project's color: its mark in the dock, the Projects list and the workspace page", chip: `<i class="pk-ic" style="--pc:${esc(pjColor(p))}">${pjMark()}</i>`, now: p.color ? trayName(p.color) : 'default', title: 'color of the project', attr: 'pc', cls: 'sw-pj', dfltCls: 'sw-pj', dfltTip: 'default, no color of its own', dfltStyle: `--pc:${pjColor(null)}`, style: (h) => `--pc:${col(h)}`, icon: pjMark(), line: true }, p.color, pjFly);
  const list = dockProjects();
  const rows = list.map((q) => ({ grip: true, html: gripRow(q.id, topRow(!pjHidden(q.id), `data-pjh="${esc(q.id)}" style="--pc:${esc(pjColor(q))}" title="${esc(q.name)}&#10;${esc(`Shows ${q.name} in this Amethyst's dock.${q.id === S.pid ? ' It is the project you are in.' : ''} Other Amethysts keep their own; the project stays in the workspace either way.`)}"`, pjMark(), esc(q.name))) }));
  const html = menuHead(pjMark(), p.name, `--pc:${pjColor(p)}`) + bands({ actions: miRow('data-pm="rename"', ICONS.rename, 'rename…', '', 'Asks for a new name.') + miRow('data-pm="remove"', ICONS.unlist, 'remove from the workspace…', '', 'Asks first. Nothing is deleted: the folder stays where it is.') + color, pick: ['projects', gripRuns('m', rows)] });
  menuPj = id;
  popMenu(x, y, html, async (b) => {
    const d = b.dataset;
    if (d.fly) {
      pjFly = pjFly ? '' : d.fly;
      projectMenu(id, x, y, true);
      return pjFly ? flyFocus()?.focus() : focusInMenu('[data-fly]');
    }
    if ('pc' in d) {
      if ((d.pc || null) !== (p.color || null)) await updateProject(id, { color: d.pc || null });
      projectMenu(id, x, y, true);
      return flyFocus()?.focus();
    }
    if (d.pjh) {
      setPjHidden(d.pjh, !pjHidden(d.pjh));
      projectMenu(id, x, y, true);
      return focusInMenu(`[data-pjh="${CSS.escape(d.pjh)}"]`);
    }
    if (d.pm === 'rename') {
      const name = await ask({ title: 'rename project', value: p.name });
      if (name?.trim() && name.trim() !== p.name) updateProject(id, { name: name.trim() });
    }
    if (b.dataset.pm === 'remove') removeProject(id);
  });
  keepMenu(() => projectMenu(id, x, y, true));
  moveMenu('m', (ids) => setDockOrder(ids));
}

let wsFly = '';
export function workspaceMenu(id: string, x: number, y: number, again = false) {
  const w = S.workspaces.find((v) => v.id === id);
  if (!w) return;
  if (!again) wsFly = '';
  const put = async (list: typeof S.workspaces) => {
    await putList('workspaces', list);
    await reload();
  };
  const own = (w.color as string | null) || null, icon = ICONS.workspaces;
  const color = colorRow({ k: 'wc', label: 'color', tip: "the workspace's color: its icon in the workspaces menu and in orchestration", chip: `<i class="pk-ic sw-ic" style="--ly-c:${esc(wsColor({ color: own }))}">${icon}</i>`, now: own ? trayName(own) : 'default', title: 'color of the workspace', attr: 'wmcolor', cls: 'sw-ic', dfltCls: 'sw-ic', dfltTip: 'default, no color of its own', dfltStyle: `--ly-c:${wsColor(null)}`, style: (h) => `--ly-c:${col(h)}`, icon, line: true }, own, wsFly);
  const html = menuHead(icon, w.name, `color:${wsColor({ color: own })}`) + bands({ actions: `${cardItem('data-wm="rename" title="rename&#10;Gives the workspace another name."', ICONS.rename, 'rename')}${cardItem(`data-wm="show" title="show in ${fileManager()}&#10;Opens the workspace's folder."`, ICONS.reveal, `show in ${fileManager()}`)}${cardItem('data-wm="remove" title="remove from the list&#10;Nothing is deleted: its folder and its projects stay where they are."', ICONS.unlist, 'remove from the list')}${color}` });
  popMenu(x, y, html, async (b) => {
    const d = b.dataset;
    if (d.fly) {
      wsFly = wsFly ? '' : d.fly;
      workspaceMenu(id, x, y, true);
      return wsFly ? flyFocus()?.focus() : focusInMenu('[data-fly]');
    }
    if ('wmcolor' in d) {
      if ((d.wmcolor || null) !== own) await put(S.workspaces.map((v) => (v.id === id ? { ...v, color: d.wmcolor || null } : v)));
      workspaceMenu(id, x, y, true);
      return flyFocus()?.focus();
    }
    if (d.wm === 'show') return api('POST', '/api/show-path', { path: w.path }, '', '').catch(showErr);
    if (d.wm === 'rename') {
      const name = await ask({ title: 'rename workspace', value: w.name });
      if (name?.trim()) put(S.workspaces.map((v) => (v.id === id ? { ...v, name: name.trim() } : v)));
    }
    if (d.wm === 'remove') {
      if (w.home && w.projects.length) return refuse(b, { title: `“${w.name}” still holds ${plural(w.projects.length, 'project')}`, line: 'move them into another workspace first' });
      if (await ask({ title: 'remove workspace', text: w.home ? `Take “${w.name}” off the list? Nothing is deleted.` : `Take “${w.name}” off the list? Nothing is deleted: its folder and its projects stay at ${w.path}, and opening that folder as a workspace brings it back.`, confirm: true })) put(S.workspaces.filter((v) => v.id !== id));
    }
  });
  keepMenu(() => workspaceMenu(id, x, y, true));
}
async function workspacesMenu(btn: HTMLElement) {
  let all: WorkspaceEntry[];
  try {
    all = (await api('GET', '/api/workspaces', undefined, '', '')).workspaces;
  } catch (e) {
    return showErr(e);
  }
  const r = btn.getBoundingClientRect(), opened = store.get('wsOpened', {});
  const row = (w: WorkspaceEntry) => {
    const n = w.projects.length, tip = w.missing ? `${w.name}\nThe folder is not there: ${w.path}` : `${w.name}\nGoes to ${w.name}: ${plural(n, 'project')}, in ${w.path}.`;
    return `<button class="mi pick chk tb-row ws-mi${w.id === S.wid ? ' on' : ''}"${w.missing ? ' aria-disabled="true"' : ''} data-shut data-wsm="${esc(w.id)}" title="${esc(tip)}" data-tip-mono style="--wc:${esc(wsColor({ color: w.color as string | null }))}"><i class="tb-ic">${ICONS.workspaces}</i><span class="nm">${esc(w.name)}</span></button>`;
  };
  const html = menuHead(ICONS.workspaces, 'all workspaces') + bands({ actions: miRow('data-wsm-all', ICONS.workspaces, 'show every workspace', 'click', 'Shows every workspace you have, the same as a click on the button.'), pick: ['workspace', `<div class="ws-ml">${ordered(all, (w) => opened[w.id]).map(row).join('')}</div>`] });
  popMenu(r.left, r.top - 6, html, (b) => {
    if ('wsmAll' in b.dataset) return switchWorkspace('');
    if (all.find((w) => w.id === b.dataset.wsm)?.missing) return refuse(btn, { title: "That workspace's folder is not there" });
    switchWorkspace(b.dataset.wsm!, btn);
  }, true);
}
onWsAllMenu(workspacesMenu);
async function orderProjects(ids: string[]) {
  const rank = new Map<string, number>(ids.map((id, i) => [id, i]));
  const at = (x: Project) => rank.get(x.id) ?? Infinity;
  const next = [...S.projects].sort((a, b) => at(a) - at(b) || 0);
  await putList('projects', next, () => S.projects.sort((a, b) => at(a) - at(b) || 0));
  page.reload();
}
$<HTMLElement>('#la-grid').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-wspin]');
  if (!b) return;
  e.stopPropagation();
  const id = b.dataset.wspin;
  const pinned = S.workspaces.filter((x) => x.pin && x.id !== id).sort((a, c) => a.pin! - c.pin!).map((x) => x.id);
  pinOrder(S.workspaces.find((x) => x.id === id)?.pin ? pinned : [...pinned, id!]);
});
$('#la-reset').addEventListener('click', () => resetOrder());
sortable($('#la-grid'), {
  item: '[data-wssel]',
  skip: '.wt-pin',
  drop(all, to) {
    const pinned = S.workspaces.filter((x) => x.pin).length;
    pinOrder(all.slice(0, Math.max(to + 1, pinned)).map((t) => t.dataset.wssel!));
  },
});
sortable($('#st-grid'), { item: '[data-pjsel]', skip: '.pr-eye', drop: (all) => orderProjects(all.map((t) => t.dataset.pjsel!)) });

const descEl = $<HTMLElement>('#st-desc');
descEl.setAttribute('contenteditable', 'plaintext-only');
descEl.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  e.stopPropagation();
  descEl.textContent = S.ws?.desc || '';
  descEl.blur();
});
descEl.addEventListener('blur', () => {
  const text = descEl.innerText.trim();
  descEl.scrollTop = 0;
  if (!S.ws || text === (S.ws.desc || '')) return;
  S.ws.desc = text;
  api('PUT', '/api/workspace', { desc: text }, '').catch(showErr);
});
