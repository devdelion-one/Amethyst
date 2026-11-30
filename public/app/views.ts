import { moveDir, moveItem, selectDir, selectInbox } from './actions.ts';
import { narrowQ, sideHere, sideOver, sidePlace, sideShown } from './side.ts';
import { barMenu, rowIcons } from '../base/controls.ts';
import { keepShown } from './treesel.ts';
import { nextFrame, onSize } from '../base/measure.ts';
import { span } from '../base/hitch.ts';
import { isOff } from '../base/prefs.ts';
import { renderWsx } from './wsx.ts';
import { checkDisk, renderLinks, renderWhere } from '../editor/editor.ts';
import { gitCount, gitShow, renderGit } from '../git/git.ts';
import { renderSetup } from '../setup/setup.ts';
import { ghNote, renderGithub } from '../github/ghpanel.ts';
import { handle, runWeb, web } from '../minds/minds.ts';
import { follow } from '../base/stream.ts';
import { renderModes, syncOrchUnder } from './modes.ts';
import { placeFiles } from '../orch/layout.ts';
import { placeAll } from './places.ts';
import { renderPins } from './pins.ts';
import { paintSides, railRight, sideOf } from './railside.ts';
import { api, atLaunch, atWs, dirGem, gemOf, inboxLoc, inboxTint, levelKey, matches, mode, pjColor, projectOf, rawUrl, S, sizeOf, tintOf } from '../base/model.ts';
import { load, patch, patchMeta, setLayout } from './load.ts';
import { deselect, placePanels } from './panel.ts';
import { col } from '../base/theme.ts';
import { $, amKey, amTag, baseName, setSave, showErr } from '../base/util.ts';
import { esc } from '../base/text.ts';
import { gem, NAME, NAMES } from '../base/kinds.ts';
import { level as tabsLevel, place } from './groups.ts';
import { renderTree, revealWaiting } from './tree.ts';
import { followNote, renderLaunch, renderStart } from './launch.ts';
import { loadArchive } from './archive.ts';
import { mindInUse, mindsShown, openQuick, prune, renamed, shows, TYPES } from './tabs.ts';
import { on, POP, send, SOLO, WIN } from '../base/windows.ts';
import { everyFrom, everyOn, paintEvery } from './every.ts';
import type { Cb } from '../minds/paint.ts';
import type { Folder, Note } from '../base/types.ts';
import { dropGoneFocus } from '../focus/focus.ts';

type GitEv = { type: 'git'; n: number; branch: string | null };
type Held = { paths: Set<string>; all?: boolean; count?: GitEv; shows?: FilesEv[] };
type FilesEv = { type?: 'files'; all?: boolean; paths?: string[]; git?: boolean } | GitEv;

let asked = 0, running: Promise<boolean> | null = null, next: Promise<unknown> | null = null;
let want: Set<string> | null | undefined;
const wantMore = (paths: Iterable<string> | null | undefined) => (want = paths && want !== null ? new Set([...(want ?? []), ...paths]) : null);
export function reload(paths?: string[] | Set<string>) {
  asked++;
  wantMore(Array.isArray(paths) || paths instanceof Set ? paths : undefined);
  if (!running) return start();
  return (next ||= running.catch(() => {}).then(() => ((next = null), start())));
}
export function reloadAll(paths?: string[] | Set<string>) {
  send('files', { lvl: levelKey(), ...(paths ? { paths: [...paths] } : {}) });
  return reload(paths);
}
function start() {
  const n = asked, job = want;
  want = undefined;
  running = refresh(() => n === asked, job).finally(() => (running = null));
  return running.then((drawn) => drawn || next);
}
async function refresh(keep: () => boolean, job: Set<string> | null | undefined) {
  const q = S.query, hits = q && searchHits(q);
  let back: 'full' | boolean | null = job ? await patch([...job], keep) : 'full';
  if (back === 'full') back = await load(keep);
  if (back === null) return wantMore(job), false;
  if (back) {
    web.level(levelKey());
    tabsLevel();
    sent = {};
  }
  if (atLaunch()) return render(), true;
  if (hits) {
    const h = await hits;
    if (q === S.query) S.hits = h as Set<string>;
  }
  prune();
  dropGoneFocus();
  render();
  if (shows('archive')) loadArchive();
  if (S.open) {
    if (!job || job.has(S.open.path!)) checkDisk();
    renderLinks();
  }
  return true;
}

let seen = new Set<string>();
const sideKey = (p = sidePlace()) => `${atLaunch() ? '' : levelKey()}${amKey}${WIN > 1 ? '#' + WIN : ''}:${p.mode}:${p.place}`;
barMenu('#editor > .foot', 'edfoot', {
  make: () => {
    const o = S.open, board = !!o?.board, wide = board && !o?.tab;
    const name = o?.scratch ? (o.mode === 'board' ? 'sketch board' : 'scratch pad') : o?.title || (o?.path && baseName(o.path)) || (board ? 'board' : 'file');
    return { name, ic: gem(o?.scratch ? (o.mode === 'board' ? 'sketch' : 'scratch') : board ? 'board' : 'file'), items: wide ? [['tab', 'tab'], ['wide', 'wide']] : [['tab', 'tab']] };
  },
});
barMenu('#editor > #ed-head', '');
rowIcons({ 'edfoot:off:tab': () => '<b class="tb-tx">⇥</b>', 'edfoot:off:wide': () => '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 8h13M4 5.5 1.5 8 4 10.5M12 5.5l2.5 2.5-2.5 2.5"/></svg>' });
export function sideNow() {
  const app = $('#app');
  sideHere(sideKey());
  const wsed = S.wsEditor && mode() === 'editor';
  app.classList.toggle('side-hidden', !sideShown() || wsed);
  app.classList.toggle('side-over', sideOver());
  paintSides();
  app.classList.toggle('scm', S.sideView === 'git');
  app.classList.toggle('setup', S.sideView === 'setup');
  app.classList.toggle('ghv', S.sideView === 'github');
  $('#btn-index').classList.toggle('on', sideShown() && S.sideView === 'tree');
  $('#btn-git').classList.toggle('on', sideShown() && S.sideView === 'git');
  $('#btn-setup').classList.toggle('on', sideShown() && S.sideView === 'setup');
  $('#btn-github').classList.toggle('on', sideShown() && S.sideView === 'github');
  revealWaiting();
}
export function layout(fit = true) {
  const app = $('#app'), o = S.open;
  sideNow();
  app.classList.toggle('ws', atWs());
  app.classList.toggle('launch', atLaunch());
  app.classList.toggle('wsed', S.wsEditor && mode() === 'editor');
  app.classList.toggle('wsx', atWs() && !atLaunch() && sideShown() && S.sideView === 'tree');
  renderWsx();
  const bt = $<HTMLElement>('#side > .bt'), ex = S.sideView !== 'git' && S.sideView !== 'setup' && S.sideView !== 'github';
  bt.textContent = ({ git: 'Source control', setup: 'Agent Setup', github: 'GitHub' } as Record<string, string>)[S.sideView] || 'Explorer';
  bt.classList.toggle('opts', ex);
  bt.title = ex ? 'Explorer options\nWhat the explorer shows, and how.' : '';
  const ed = $('#editor').classList;
  ed.toggle('no-tab', isOff('edfoot:off', 'tab'));
  ed.toggle('no-wide', isOff('edfoot:off', 'wide'));
  ed.toggle('docked', !!o?.tab);
  ed.toggle('board-mode', !!o?.board);
  ed.toggle('board-wide', !!o?.board && !o.tab && S.boardWide);
  ed.toggle('scratch-mode', !!o?.scratch);
  ed.toggle('scratch-text', !!o?.scratch && o.mode === 'text');
  $('#ed-tab').hidden = !o || !!o.tab || (!o.path && !o.scratch);
  $('#btn-scratch').classList.toggle('on', !!o?.scratch && o.mode === 'text');
  $('#btn-sketch').classList.toggle('on', !!o?.scratch && o.mode === 'board');
  place();
  placePanels();
  placeAll();
  if (fit) fitOrch();
  for (const b of document.querySelectorAll('[data-view]')) b.classList.toggle('on', shows((b as HTMLElement).dataset.view!));
  const now = new Set(['archive'].filter(shows));
  runWeb(mindsShown());
  if (now.has('archive') && !seen.has('archive')) loadArchive();
  seen = now;
}

const px = (v: string) => parseFloat(v) || 0;
const flowW = (e: Element) => {
  const cs = getComputedStyle(e);
  return cs.display === 'none' || cs.display === 'contents' || cs.position === 'absolute' ? -1 : (e as HTMLElement).offsetWidth;
};
function keepWhileMoving(m: HTMLElement, put: () => void) {
  const kept = [m, ...m.querySelectorAll<HTMLElement>('*')].filter((e) => e.scrollTop || e.scrollLeft).map((e) => [e, e.scrollTop, e.scrollLeft] as const);
  const f = document.activeElement as HTMLElement | null, had = !!f && m.contains(f);
  put();
  for (const [e, t, l] of kept) {
    e.scrollTop = t;
    e.scrollLeft = l;
  }
  if (had && f!.isConnected) f!.focus({ preventScroll: true });
}
export const filesEl = (): HTMLElement | null => document.getElementById('main');
export function mountFiles(col: HTMLElement | null, heightPct?: string) {
  const m = document.getElementById('main'), home = document.getElementById('start'), app = document.getElementById('app');
  if (!m || !home || !app) return;
  if (heightPct != null) app.style.setProperty('--oc-fh', heightPct);
  if (col) {
    if (m.parentElement !== col) keepWhileMoving(m, () => col.append(m));
  } else if (m.nextElementSibling !== home) keepWhileMoving(m, () => home.before(m));
}

function underIf(on: boolean): boolean {
  if (!syncOrchUnder(on)) return false;
  placeFiles();
  return true;
}
const ORCH_VARS = ['--side-l', '--side-r', '--side-mw', '--pins-r', '--pins-mw'];
type OrchFit = { off: true } | { off: false; under: boolean | null; vars: Record<string, string | null> | null };
function readOrch(): OrchFit {
  const app = $('#app');
  if (!app.classList.contains('orch')) return { off: true };
  const shell = $('#shell');
  const rail = app.classList.contains('orch-nolist') ? undefined : [...document.querySelectorAll<HTMLElement>('#decks .oc:not([hidden]) > .oc-rail')].find((e) => !e.closest('[hidden]') && e.offsetParent);
  if (!rail && !app.classList.contains('orch-nolist')) return { off: true };
  const gap = px(getComputedStyle(shell).columnGap), ac = getComputedStyle(app), ar = app.getBoundingClientRect();
  const end = ar.right - px(ac.paddingRight) - px(ac.borderRightWidth);
  let under: boolean | null = false;
  if (app.classList.contains('orch-files')) {
    const main = $('#main'), ws = [...shell.children].filter((e) => e !== main).map(flowW).filter((w) => w >= 0);
    const need = ws.reduce((a, w) => a + w, 0) + (rail?.offsetWidth || 0) + px(ac.getPropertyValue('--oc-chat-min')) + px(ac.getPropertyValue('--oc-files-min')) + gap * (ws.length + 2);
    under = need > end - shell.getBoundingClientRect().left + 0.5 || ar.height > ar.width;
  }
  if (!rail) return { off: false, under, vars: null };
  const s = { left: shell.getBoundingClientRect().left, right: end }, r = rail.getBoundingClientRect(), a = $('#activity').getBoundingClientRect(), rr = railRight();
  const lw = a.width && !rr ? a.right - s.left : 0, rw = a.width && rr ? s.right - a.left : 0, vars: Record<string, string | null> = {};
  const atLeft = r.left - s.left - lw <= gap * 2 + 1, atRight = s.right - rw - r.right <= gap * 2 + 1;
  const leftMw = `${r.left - s.left - lw - gap * 2}px`, rightMw = `${s.right - rw - r.right - gap * 2}px`;
  vars['--side-l'] = null;
  vars['--side-r'] = null;
  if (sideOf() === 'right') {
    if (atRight) vars['--side-r'] = `${s.right - r.left + gap}px`;
    vars['--side-mw'] = atRight ? leftMw : rightMw;
  } else {
    if (atLeft) vars['--side-l'] = `${r.right - s.left + gap}px`;
    vars['--side-mw'] = atLeft ? rightMw : leftMw;
  }
  vars['--pins-r'] = atRight ? `${s.right - r.left + gap}px` : null;
  vars['--pins-mw'] = atRight ? leftMw : rightMw;
  return { off: false, under, vars };
}
function writeOrch(f: OrchFit): boolean {
  const app = $('#app'), st = app.style;
  const moved = underIf(!f.off && !!f.under);
  const vars = f.off ? null : f.vars;
  for (const k of ORCH_VARS) {
    const v = vars ? vars[k] : null;
    if (v == null) { if (st.getPropertyValue(k)) st.removeProperty(k); }
    else if (st.getPropertyValue(k) !== v) st.setProperty(k, v);
  }
  return moved;
}
const orchJob = { name: 'orch.fit', read: readOrch, write: (f: OrchFit) => { if (writeOrch(f)) nextFrame(orchJob); } };
function fitOrch() {
  nextFrame(orchJob);
}
onSize($('#shell'), { name: 'orch.fit', read: readOrch, write: (f: OrchFit) => { if (writeOrch(f)) nextFrame(orchJob); } });
narrowQ.addEventListener('change', () => layout());

export function moved(from: string, to: string, tell = true) {
  web.renamePath(from, to);
  renamed(from, to);
  if (tell) send('moved', { lvl: levelKey(), from, to });
}

let drew = false, again = false, hiddenDirty = false;
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && hiddenDirty) {
    hiddenDirty = false;
    render();
  }
});
export function render(force = false) {
  if (document.hidden && !force) return void (hiddenDirty = true);
  hiddenDirty = false;
  if (drew && !force) return void (again = true);
  if (!drew) {
    drew = true;
    requestAnimationFrame(() => {
      drew = false;
      if (again) {
        again = false;
        render();
      }
    });
  }
  return span('render', draw);
}
function draw() {
  span('render.layout', () => layout(false));
  span('render.modes', renderModes);
  span('render.pins', renderPins);
  span('render.fit', fitOrch);
  span('render.git', renderGit);
  span('render.setup', renderSetup);
  span('render.github', renderGithub);
  span('render.files', followFiles);
  followNote();
  if (atLaunch()) {
    span('render.launch', renderLaunch);
    return span('render.here', renderHere);
  }
  if (atWs()) {
    span('render.start', renderStart);
    return span('render.here', renderHere);
  }
  if (!S.data) return span('render.here', renderHere);
  span('render.tree', renderTree);
  span('render.list', renderList);
  span('render.where', renderWhere);
  span('render.here', renderHere);
  span('render.web', toWeb);
}

let sent: any = {};
function toWeb() {
  const color = pjColor(projectOf(S.pid));
  if (sent.data !== S.data || sent.color !== color) {
    web.setData({ roots: S.roots, inbox: S.inbox, layout: S.data!.layout, color });
    Object.assign(sent, { data: S.data, color });
  }
  const now = { open: S.open?.path ?? null, ctx: S.ctx };
  const v: Record<string, any> = {};
  for (const [k, x] of Object.entries(now)) if (!sent.view || sent.view[k] !== x) v[k] = x;
  if (!sent.view || sent.view.query !== S.query || sent.view.hits !== S.hits) v.match = S.query ? (p: string) => matches(S.thoughts.get(p) ?? { title: '' }) : null;
  sent.view = { ...now, query: S.query, hits: S.hits };
  if (Object.keys(v).length) web.setView(v);
}

let filesOf: string | null = null, stopFiles: (() => void) | null = null, held: Held | null = null;
function filesChanged(e: FilesEv) {
  if (document.hidden) {
    held ??= { paths: new Set() };
    if (e.type === 'git') held.count = e;
    else if ((e as { type?: string }).type === 'gitshow') (held.shows ??= []).push(e);
    else if (e.all || !e.paths) held.all = true;
    else e.paths.forEach((p) => held!.paths.add(p));
    return;
  }
  if (e.type === 'git') return void gitCount(e);
  if ((e as { type?: string; what?: string }).type === 'gitshow' && (e as { what?: string }).what === 'note') return void ghNote(e as any);
  if ((e as { type?: string }).type === 'gitshow') return void gitShow(e as any);
  if (e.all || !e.paths) reload().catch(showErr);
  else if (e.paths.length) reload(e.paths).catch(showErr);
}
on('files', (m) => m.lvl === levelKey() && filesChanged({ paths: m.paths }));
export function catchUp() {
  const h = held;
  held = null;
  if (!h) return Promise.resolve();
  if (h.count) gitCount(h.count);
  for (const ev of h.shows ?? []) (ev as { what?: string }).what === 'note' ? ghNote(ev as any) : gitShow(ev as any);
  return (h.all ? reload() : h.paths.size ? reload(h.paths) : Promise.resolve()).catch(showErr);
}
document.addEventListener('visibilitychange', () => document.hidden || catchUp());
function followFiles() {
  const key = S.pid ? S.wid + '/' + S.pid : null;
  if (key === filesOf) return;
  stopFiles?.();
  stopFiles = null;
  held = null;
  filesOf = key;
  if (key) stopFiles = follow({ files: true }, filesChanged, { pid: S.pid, wid: S.wid });
}

function renderHere() {
  const p = projectOf(S.pid), w = S.ws?.name || '…';
  const pj = atWs() ? 'no project open' : p?.name || 'project';
  const label = WIN === 1 ? 'Amethyst' : SOLO === 'qagent' ? 'Quick Agent' : SOLO.startsWith('review-') ? 'Review' : SOLO ? TYPES[SOLO]?.label || 'Agent Activity' : POP ? 'Quick Window' : `Window ${WIN}`;
  if (WIN === 1) document.title = amTag + (atLaunch() ? 'Amethyst' : `${atWs() ? w : p?.name || 'Project'} · Amethyst`);
  else document.title = amTag + (POP ? `${label} · ${pj}` : `${pj} · ${label}`);
  $('#winbar .xw-n').innerHTML = amTag + (everyOn() && everyFrom() ? `${label} · ${esc(everyFrom())}` : label);
  paintEvery();
}

function thoughtRow(t: Note) {
  const pv = t.board ? `<img class="thumb" src="${rawUrl(t.path, t.mtime)}" alt="" loading="lazy" draggable="false">` : `<span class="pv">${esc(`file · ${sizeOf(t.size)}`)}</span>`;
  return `<div class="th ${S.open?.path === t.path ? 'on' : ''}" style="--tc:${esc(col(t.color))}" draggable="true" data-drag="file:${esc(t.path)}" data-open="${esc(t.path)}" data-th="${esc(t.path)}" title="${esc(t.title)}" data-tip-cut=".tt">
    <span class="gl" style="color:${esc(col(t.color))}">${gemOf(t)}</span>
    <span class="tt">${esc(t.title)}</span>${pv}</div>`;
}

function rows(list: Note[]) {
  return list.filter(matches).map(thoughtRow).join('');
}

function containerBox(c: Folder, depth = 0): string {
  const own = rows(c.thoughts);
  const kids = c.kids.map((k) => containerBox(k, depth + 1)).join('');
  if (S.query && !own && !kids) return '';
  const cls = depth ? 'inner' : c.kind === 'inbox' ? 'inbox' : 'folder';
  const drag = c.loc === '' ? '' : `draggable="true" data-drag="dir:${esc(c.loc)}"`;
  const fold = c.kind !== 'inbox' && !c.path.includes('/') ? 'data-fold' : '';
  return `<div class="box ${cls} ${S.ctx === c.loc ? 'sel' : ''}" data-drop="${esc(c.loc)}" ${fold} style="--bc:${esc(tintOf(c))}">
    <span class="bt" ${drag} data-dir="${esc(c.loc)}"><i class="g">${dirGem(c)}</i> ${esc(c.name)}</span>
    ${own}${!own && !c.kids.length ? `<div class="empty">Empty. Drop files here.</div>` : ''}
    ${kids && depth < 40 ? `<div class="inners">${kids}</div>` : ''}</div>`;
}

let listHtml: string | null = null;
export function renderList() {
  if (!shows('list')) return (listHtml = null);
  let h = '';
  if (S.solo != null) {
    h += `<div class="crumb"><button data-everything>‹ everything</button></div>`;
    h += containerBox(S.dirs.get(S.solo)!);
  } else {
    const root = S.roots[0], ib = S.inbox;
    if (root && ib) {
      const loose = rows(ib.thoughts), inner = ib.kids.map((k) => containerBox(k, 1)).join('');
      if (!S.query || loose || inner) {
        h += `<div class="box inbox ${S.ctx === inboxLoc() ? 'sel' : ''}" data-drop="${esc(ib.loc)}" style="--bc:${esc(inboxTint())}">
          <span class="bt" data-inbox><i class="g">${gem('inbox')}</i> ${NAME.inbox.toUpperCase()} <i>· ${esc(root.name)}</i></span>
          ${loose || (inner ? '' : '<div class="empty">Nothing unsorted.</div>')}
          ${inner ? `<div class="inners">${inner}</div>` : ''}</div>`;
      }
      const own = rows(root.thoughts);
      if (own) h += `<div class="box folder" data-drop="" style="--bc:${esc(tintOf(root))}"><span class="bt" data-dir=""><i class="g">${dirGem(root)}</i> ${esc(root.name)}</span>${own}</div>`;
      h += root.kids.map((k) => containerBox(k)).join('');
    }
    if (!S.roots.some((r) => r.kids.length)) h += `<div class="hello">No ${NAMES.folder} yet. Press <b>e</b> to make one.</div>`;
  }
  if (S.query && !h.includes('class="th')) h += `<div class="hello">Nothing matches “${esc(S.query)}”.</div>`;
  if (h !== listHtml) $('#list').innerHTML = listHtml = h;
  $('#list').classList.toggle('single', S.solo != null);
}

const WEB: Cb = {
  onOpen: (path) => openQuick(path),
  onSelect: (dir) => selectDir(dir, false, false, true),
  onInbox: () => selectInbox(false, false, true),
  onBlank: () => deselect(),
  onMove: async (path, dir, ring) => {
    const t = S.thoughts.get(path), r = ring === 2 ? 2 : null;
    if (t && (t.meta.pin || (t.meta.ring || null) !== r)) {
      patchMeta('file', path, { pin: null, ring: r });
      await api('PUT', '/api/meta', { path, kind: 'file', patch: { pin: null, ring: r } }).catch(showErr);
    }
    moveItem(path, dir);
  },
  onMoveDir: (path, to) => moveDir(path, to),
  onLayout: (layout) => {
    setLayout(layout);
    api('PUT', '/api/layout', { layout }).catch(showErr);
  },
  onPin: (path, pin, ring) => {
    const r = ring === 2 ? 2 : null;
    patchMeta('file', path, { pin, ring: r });
    api('PUT', '/api/meta', { path, kind: 'file', patch: { pin, ring: r } }).catch(showErr);
    setSave(pin ? 'parked — drop it on a ring to orbit again' : r ? 'orbiting on the outer ring' : 'orbiting on the inner ring');
  },
  cams: new Map(),
};
handle(WEB, mindInUse);

const searchHits = (q: string) => api('GET', '/api/search?q=' + encodeURIComponent(q)).then((r) => new Set<string>(r.paths), () => new Set<string>());
let searchTimer = 0, asking = false, wanted = '';

function askSearch(q: string) {
  wanted = q;
  if (asking) return;
  asking = true;
  const lvl = levelKey();
  (q ? searchHits(q) : Promise.resolve(null)).then((hits) => {
    asking = false;
    if (wanted !== q || lvl !== levelKey()) return wanted !== S.query || wanted ? askSearch(wanted) : undefined;
    S.query = q;
    S.hits = hits;
    keepShown('');
    drawSearch();
  });
}

function drawSearch() {
  if (atLaunch() || atWs() || !S.data) return render();
  renderTree();
  renderList();
  toWeb();
}

export function clearSearch() {
  clearTimeout(searchTimer);
  wanted = '';
  $('#search').value = '';
  S.query = '';
  S.hits = null;
}

$<HTMLElement>('#search').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => askSearch((e.target as HTMLInputElement).value.trim().toLowerCase()), 180);
});
