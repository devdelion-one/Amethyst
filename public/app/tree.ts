import { showSide, sideOver } from './side.ts';
import { ask } from '../base/dialog.ts';
import { ICONS } from '../base/controls.ts';
import { isOpen, keepShown, LOADING_LINE, mark, pick, setOpen, treeRows } from './treesel.ts';
import type { TreeRow } from './treesel.ts';
import { onSize } from '../base/measure.ts';
import { pref, PREFS, setPref } from '../base/prefs.ts';
import { onExtColors } from '../base/filelook.ts';
import { absOf, atWs, dirLabel, S, within } from '../base/model.ts';
import { page } from '../base/page.ts';
import { $, setSave, store, uid } from '../base/util.ts';
import { crystalOf } from '../base/codes.ts';
import { esc } from '../base/text.ts';
import { gem } from '../base/kinds.ts';
import { unfoldTo } from './tabs.ts';
import { on, send, WIN } from '../base/windows.ts';
import type { Folder, Note } from '../base/types.ts';
import { focused } from '../focus/focus.ts';
import { paintFocusButton } from '../focus/focusbtn.ts';

type Naming = { dir: string; row: HTMLElement; input: HTMLInputElement; shown?: boolean; done(name: string | null): void };
let naming: Naming | null = null;

const SLOW_AFTER = 300, WINDOW_AT = 300, AROUND = 40, STEP = 20;
type Want = { key: string; html?: string; el?: HTMLElement };
let lines: TreeRow[] = [], drawn = new Map<string, { html?: string; el: HTMLElement }>(), spanned = '', dragged: string | null = null, frame = 0;
const keyOf = new WeakMap<Element, string>();
const view = { top: 0, h: 0, rh: 0 };
const treeBox = $<HTMLElement>('#tree');
const rowH = () => view.rh || 24;
const draftKey = (n: Naming) => 'd:' + n.dir;

export type TreeMark = { x?: string; by?: string[] };
export type TreeMarkInput = Record<string, TreeMark> | readonly (TreeMark & { path: string })[] | null | undefined;

const GIT_LABEL: Record<string, string> = { M: 'Modified', A: 'Added', D: 'Deleted', '?': 'Untracked', R: 'Renamed', C: 'Conflict' };
const normPath = (p: string) => p.replace(/\\/g, '/').replace(/^\.\//, '');
let treeMarks = new Map<string, TreeMark>();

export const treeGitOn = (): boolean => (PREFS['tree:git'] ? !!pref('tree:git') : !!store.get('tree:git', false));
export function setTreeGit(on: boolean) {
  if (PREFS['tree:git']) setPref('tree:git', on);
  else {
    store.set('tree:git', on);
    renderTree();
  }
}
export function setTreeMarks(marks: TreeMarkInput) {
  const next = new Map<string, TreeMark>();
  if (Array.isArray(marks)) {
    for (const m of marks) {
      if (!m?.path) continue;
      const by = m.by?.length ? [...new Set<string>(m.by)] : undefined;
      if (m.x || by) next.set(normPath(m.path), { x: m.x, by });
    }
  } else if (marks && typeof marks === 'object') {
    for (const [k, m] of Object.entries(marks as Record<string, TreeMark>)) {
      if (!m) continue;
      const by = m.by?.length ? [...new Set<string>(m.by)] : undefined;
      if (m.x || by) next.set(normPath(k), { x: m.x, by });
    }
  }
  treeMarks = next;
  if (treeGitOn()) renderTree();
}
export const treeMarksOf = (path: string): TreeMark | undefined => treeMarks.get(normPath(path));

function markHtml(path: string): string {
  if (!treeGitOn()) return '';
  const m = treeMarks.get(normPath(path));
  if (!m) return '';
  const dots = (m.by ?? []).slice(0, 3).map((id) => {
    const c = crystalOf(id);
    return `<i class="ti-dot" data-by="${esc(id)}" style="--dot:${esc(c.color)}" title="${esc(`Changed by ${c.code}`)}"></i>`;
  }).join('');
  const x = m.x ? `<span class="ti-gx x-${m.x === '?' ? 'U' : esc(m.x)}" data-gx="${esc(m.x)}" title="${esc(GIT_LABEL[m.x] || m.x)}">${esc(m.x)}</span>` : '';
  return dots || x ? `<span class="ti-git">${dots}${x}</span>` : '';
}

function decorateRow(row: TreeRow): string {
  const html = row.html();
  if (!row.key.startsWith('f:')) return html;
  const extra = markHtml(row.key.slice(2));
  return extra && html.endsWith('</div>') ? html.slice(0, -6) + extra + '</div>' : html;
}

addEventListener('amethyst:gitmarks', (e) => setTreeMarks((e as CustomEvent<TreeMarkInput>).detail));
store.watch('tree:git', () => renderTree());

onExtColors(() => renderTree());
let slow = false, slowTimer = 0, slowFor = '';
export function paintLoading() {
  const now = !S.data && S.pid ? `${S.wid}/${S.pid}` : '';
  if (now === slowFor) return;
  slowFor = now;
  slow = false;
  clearTimeout(slowTimer);
  if (now) slowTimer = window.setTimeout(() => ((slow = true), page.render()), SLOW_AFTER);
}
export function renderTree() {
  if (atWs()) return;
  const top = treeTop();
  lines = top ? treeRows(top) : [];
  const cut = S.cut;
  if (cut) lines.push({ key: 'n', depth: 1, note: true, html: () => `<div class="ti note-ti" style="--d:1"><b class="tg"></b><span class="nm">a big folder: the first ${cut.toLocaleString()} things show</span></div>` });
  if (slow && pref('explorer:loading')) lines.push({ key: 'n', depth: 1, note: true, html: () => LOADING_LINE });
  drawRows();
  placeDraft();
  renderFoldButton();
  paintFocusButton();
}

function spansOf(): [number, number][] {
  const n = lines.length;
  if (n <= WINDOW_AT) return [[0, n]];
  const first = Math.floor(view.top / rowH()), seen = Math.ceil((view.h || rowH() * 30) / rowH());
  const a = Math.max(0, Math.floor((first - AROUND) / STEP) * STEP), b = Math.min(n, Math.ceil((first + seen + AROUND) / STEP) * STEP);
  const held = [keyOf.get(document.activeElement!), dragged, naming && draftKey(naming)];
  const out = [...new Set(held.filter(Boolean).map((k) => lines.findIndex((r) => r.key === k)))].filter((i) => i >= 0 && (i < a || i >= b)).map((i): [number, number] => [i, i + 1]);
  return [...out, [a, b] as [number, number]].sort((x, y) => x[0] - y[0]);
}

function drawRows(scrolled = false) {
  const spans = spansOf(), n = lines.length;
  const key = spans.join('|');
  if (scrolled && key === spanned) return;
  spanned = key;
  const want: Want[] = [], name = naming && draftKey(naming);
  let pads = 0;
  const pad = (k: number) => want.push({ key: '#pad' + pads++, html: `<div class="tree-pad" style="height:${k * rowH()}px"></div>` });
  let at = 0;
  for (const [x, y] of spans) {
    if (x > at) pad(x - at);
    for (let i = x; i < y; i++) {
      want.push({ key: lines[i].key, html: decorateRow(lines[i]) });
      if (lines[i].key === name) want.push({ key: '#name', el: naming!.row });
    }
    at = y;
  }
  if (n > at) pad(n - at);
  patchRows(want);
}

function patchRows(want: Want[]) {
  const had = document.activeElement as HTMLElement | null, els: HTMLElement[] = [], fresh: number[] = [];
  want.forEach((w, i) => {
    const old = drawn.get(w.key);
    if (w.el) els[i] = w.el;
    else if (old && old.html === w.html) els[i] = old.el;
    else fresh.push(i);
  });
  if (fresh.length) {
    const t = document.createElement('template');
    t.innerHTML = fresh.map((i) => want[i].html).join('');
    const made = [...t.content.children] as HTMLElement[];
    fresh.forEach((i, j) => {
      if (made.length === fresh.length) return void (els[i] = made[j]);
      t.innerHTML = want[i].html!;
      els[i] = t.content.firstElementChild as HTMLElement;
    });
  }
  const next = new Map<string, { html?: string; el: HTMLElement }>();
  want.forEach((w, i) => {
    next.set(w.key, { html: w.html, el: els[i] });
    keyOf.set(els[i], w.key);
  });
  drawn = next;
  const keep = new Set<Element>(els);
  for (const c of [...treeBox.children]) if (!keep.has(c)) c.remove();
  let cur = treeBox.firstElementChild;
  for (const el of els) {
    if (el === cur) cur = cur.nextElementSibling;
    else treeBox.insertBefore(el, cur);
  }
  if (had && had !== document.activeElement && had.isConnected && treeBox.contains(had)) had.focus({ preventScroll: true });
}

export const rowPaths = (): string[] => lines.filter((r) => !r.note).map((r) => r.key.slice(2));

export function treeRow(key: string): HTMLElement | null {
  const got = drawn.get(key)?.el;
  if (got?.isConnected) return got;
  const i = lines.findIndex((r) => r.key === key);
  if (i < 0) return null;
  treeBox.scrollTop = view.top = Math.max(0, i * rowH() - (view.h || treeBox.clientHeight) / 2);
  drawRows();
  const el = drawn.get(key)?.el;
  return el?.isConnected ? el : null;
}

export function treeNear(r: HTMLElement, step: 'up' | 'down' | 'home' | 'end' | 'parent' | 'child'): HTMLElement | undefined {
  const last = lines.findLastIndex((x) => !x.note), k = keyOf.get(r), i = k == null ? -1 : lines.findIndex((x) => x.key === k);
  let j = -1;
  if (step === 'home') j = 0;
  else if (step === 'end') j = last;
  else if (i < 0) return undefined;
  else if (step === 'up') j = lines[i - 1]?.note ? i - 2 : i - 1;
  else if (step === 'down') j = lines[i + 1]?.note ? i + 2 : i + 1;
  else if (step === 'parent') j = lines.slice(0, i).findLastIndex((x) => x.depth < lines[i].depth);
  else if (step === 'child') j = lines[i + 1]?.depth > lines[i].depth ? i + 1 : -1;
  return j >= 0 && j <= last ? (treeRow(lines[j].key) ?? undefined) : undefined;
}

const soonRows = () => lines.length > WINDOW_AT && (frame ||= requestAnimationFrame(() => ((frame = 0), drawRows(true))));
treeBox.addEventListener('scroll', () => ((view.top = treeBox.scrollTop), soonRows()), { passive: true });
treeBox.addEventListener('dragstart', (e) => (dragged = keyOf.get((e.target as HTMLElement).closest?.('.ti') as Element) ?? null));
treeBox.addEventListener('dragend', () => (dragged = null));

const EDGE = 48, FAST = 1200, SLOW = 120;
const edge = { y: null as number | null, at: 0, frame: 0, t: 0, carry: 0 };
function edgeSpeed(y: number) {
  const r = treeBox.getBoundingClientRect(), box = $('#side').getBoundingClientRect();
  const k = y < r.top + EDGE && y >= box.top ? -Math.min(1, (r.top + EDGE - y) / EDGE) : y > r.bottom - EDGE && y <= box.bottom ? Math.min(1, (y - r.bottom + EDGE) / EDGE) : 0;
  if (!k || (k < 0 ? treeBox.scrollTop <= 0 : treeBox.scrollTop >= treeBox.scrollHeight - treeBox.clientHeight - 1)) return 0;
  return Math.sign(k) * (SLOW + (FAST - SLOW) * Math.abs(k));
}
function edgeStep(t: number) {
  edge.frame = 0;
  const v = edge.y == null || !S.dragging || performance.now() - edge.at > 150 ? 0 : edgeSpeed(edge.y);
  if (!v) return void ((edge.t = 0), (edge.carry = 0));
  edge.carry += (v * (edge.t ? Math.min(50, t - edge.t) : 16)) / 1000;
  edge.t = t;
  const px = Math.trunc(edge.carry);
  edge.carry -= px;
  if (px) treeBox.scrollTop += px;
  edge.frame = requestAnimationFrame(edgeStep);
}
document.addEventListener(
  'dragover',
  (e) => {
    if (!S.dragging || !(e.target as Element).closest?.('#side')) return void (edge.y = null);
    edge.y = e.clientY;
    edge.at = performance.now();
    if (!edge.frame && edgeSpeed(e.clientY)) edge.frame = requestAnimationFrame(edgeStep);
  },
  true,
);
onSize(treeBox, {
  name: 'tree.window',
  live: true,
  read: () => parseFloat(getComputedStyle(treeBox).getPropertyValue('--tree-row')) || 24,
  write: (rh, seen) => {
    const e = seen.at(-1);
    if (e) view.h = e.contentRect.height;
    if (rh !== view.rh) spanned = '';
    view.rh = rh;
    soonRows();
  },
});

function placeDraft() {
  const n = naming;
  if (!n) return;
  const at = n.row.previousElementSibling as HTMLElement | null;
  if (!n.row.isConnected || !at) return n.shown ? n.done(null) : undefined;
  n.row.style.setProperty('--d', String((parseInt(at.style.getPropertyValue('--d')) || 0) + 1));
  if (n.shown) return;
  n.shown = true;
  n.input.focus();
  n.row.scrollIntoView({ block: 'nearest' });
}

function freeName(dir: string, ext: string) {
  const c = S.dirs.get(dir);
  const used = new Set([...(c?.thoughts ?? []), ...(c?.kids ?? [])].map((x: Note | Folder) => x.name.toLowerCase()));
  let i = 1;
  while (used.has(`untitled-${i}${ext}`)) i++;
  return `untitled-${i}${ext}`;
}

export function nameInTree({ dir = '', kind = 'file', ext = '', value }: { dir?: string; kind?: string; ext?: string; value?: string } = {}) {
  if (WIN > 1) return nameAtLead({ dir, kind, ext, value });
  naming?.done(null);
  showSide('tree', true);
  page.sideNow();
  unfoldTo(dir);
  setOpen(dir, true);
  return new Promise<string | null>((resolve) => {
    const row = document.createElement('div'), input = document.createElement('input');
    row.className = 'ti name-ti';
    row.innerHTML = `<b class="tg"></b><i class="${kind === 'folder' ? 'sq' : 'gl'}">${gem(kind === 'folder' ? 'folder' : kind)}</i>`;
    input.setAttribute('aria-label', `name of the new ${kind}`);
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.value = kind === 'file' ? (value ?? ext) : '';
    row.append(input);
    const n: Naming = (naming = {
      dir,
      row,
      input,
      done(name) {
        if (naming !== n) return;
        naming = null;
        row.remove();
        resolve(name);
      },
    });
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') n.done(null);
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const typed = input.value.trim();
      n.done(typed && typed !== (kind === 'file' ? ext : '') ? typed : freeName(dir, kind === 'folder' ? '' : kind === 'board' ? '.svg' : ext || '.md'));
    });
    input.addEventListener('blur', () => setTimeout(() => naming === n && document.activeElement !== input && n.done(null)));
    renderTree();
    if (!n.shown) {
      naming = null;
      return resolve(ask({ title: `new ${kind}`, text: `Goes into ${dirLabel(dir)}.`, value: input.value, pick: [0, 0] }).then((x) => x?.trim() || null));
    }
    if (kind === 'file') input.setSelectionRange(0, value ? value.length - (ext && value.endsWith(ext) ? ext.length : 0) : 0);
    else input.select();
  });
}

const waiting = new Map<string, (name: string | null) => void>();
function nameAtLead(opts: Parameters<typeof nameInTree>[0]) {
  const id = uid();
  return new Promise<string | null>((resolve) => {
    waiting.set(id, resolve);
    send('name', { id, opts });
  });
}
on('named', (m) => {
  waiting.get(m.id)?.(m.name);
  waiting.delete(m.id);
});
if (WIN === 1)
  on('name', (m) => {
    window.focus();
    nameInTree(m.opts).then((name) => send('named', { id: m.id, name }));
  });

export function treeTop(): Folder | undefined {
  return focused() ?? S.roots[0];
}
function foldables(): Folder[] {
  const top = treeTop();
  if (!top) return [];
  return [...S.dirs.values()].filter((c) => c !== top && (c.thoughts.length || c.kids.length) && (top.loc === '' || within(c.loc, top.loc)));
}

function renderFoldButton() {
  const foldable = foldables();
  const folded = foldable.every((c) => !isOpen(foldKey(c)));
  const b = $<HTMLElement>('#tree-fold');
  b.hidden = !foldable.length || !!S.query || !pref('foldAll');
  const want = folded ? '1' : '';
  if (b.dataset.unfold === want) return;
  const word = folded ? 'expand all' : 'collapse all';
  b.innerHTML = ICONS[folded ? 'unfoldAll' : 'foldAll'];
  b.title = folded ? 'Expand all\nOpens every folder in the explorer.' : 'Collapse all\nCloses every folder in the explorer.';
  b.setAttribute('aria-label', word);
  b.dataset.unfold = want;
}

const foldKey = (c: Folder) => c.loc;

export function foldAll(close: boolean) {
  for (const c of foldables()) setOpen(foldKey(c), !close);
  setOpen(treeTop()?.loc ?? '', true);
  renderTree();
}
$('#tree-fold').addEventListener('click', () => foldAll(!$('#tree-fold').dataset.unfold));

export function copyPath(path: string, rel = false) {
  const abs = absOf(path);
  const text = rel || !abs ? (abs?.includes('\\') ? path.split('/').join('\\') : path) : abs;
  navigator.clipboard?.writeText(text).then(() => setSave('copied ' + text), () => setSave(text));
}
let revealing: string | null = null;
const treeShown = () => !$('#app').classList.contains('side-hidden') && S.sideView === 'tree';
export function reveal(path: string, auto = false) {
  const dir = S.dirs.has(path);
  if (dir) keepShown(path);
  unfoldTo(path);
  if (dir) setOpen(path, true);
  else {
    pick(path);
    mark(null, 'clear');
  }
  if (!auto || pref(sideOver() ? 'explorer:linkOver' : 'explorer:linkDock')) showSide('tree', true);
  revealing = null;
  page.render();
  renderTree();
  if (!treeShown()) return void (revealing = path);
  scrollTo(path, true);
}
export function revealWaiting() {
  if (!revealing || !treeShown()) return;
  const path = revealing;
  revealing = null;
  requestAnimationFrame(() => scrollTo(path, false));
}
function scrollTo(path: string, flash: boolean) {
  const dir = S.dirs.has(path);
  const row = treeRow(`${dir ? 'd' : 'f'}:${path}`);
  row?.scrollIntoView({ block: 'center' });
  if (dir && row) {
    row.tabIndex = 0;
    row.focus({ preventScroll: true });
  }
  if (!flash) return;
  row?.classList.add('flash');
  setTimeout(() => row?.classList.remove('flash'), 900);
}
