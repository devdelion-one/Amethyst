import { actRow, barMenu, gripRow, ICONS, keepMenu, menuButton, moveMenu, popMenu, topRow } from '../base/controls.ts';
import { dirIcon, fileIcon } from '../base/filelook.ts';
import { gem, NAME } from '../base/kinds.ts';
import { atWs, mode } from '../base/model.ts';
import { pref, PREFS } from '../base/prefs.ts';
import { esc } from '../base/text.ts';
import { $, store } from '../base/util.ts';
import { bindBtn, paintBtn } from '../base/railbtn.ts';
import { upFirst } from '../base/words.ts';
import { cloneProject } from '../git/git.ts';
import { newFolder } from './actions.ts';
import { floatMake, padOut } from './float.ts';
import { newProject } from './levels.ts';
import { addAgent } from './modes.ts';
import { railChanged, setPinDrag, usePins } from './slots.ts';
import { activeGroup } from './tabs.ts';
import { newFile, newInTab, newOfType } from './newfile.ts';
import { topBarMenu, topBarRows } from './topbar.ts';

const deck = () => mode() !== 'editor';
const inDeck = (m: string) => addAgent(m, $('#btn-more'));
const folder = () => newFolder(deck() ? '' : undefined);
export const MAKE: Record<string, [pre: string, name: string, what: string, gem: string, run: () => unknown, drag?: string, tag?: string]> = {
  folder: ['', NAME.folder, `a new ${NAME.folder} (in the selected one: a ${NAME.subfolder})`, 'folder', folder, 'folder'],
  file: ['', 'file', 'a new file: any name, any extension', 'file', () => (deck() ? floatMake('text') : newFile()), 'text'],
  md: ['', '.md file', 'a new markdown file', 'file', () => (deck() ? floatMake('text', '.md') : newFile(null, null, '.md')), 'md', 'md'],
  txt: ['', '.txt file', 'a new text file', 'file', () => (deck() ? floatMake('text', '.txt') : newFile(null, null, '.txt')), 'txt', 'txt'],
  board: ['', 'board', 'a new board to draw on', 'board', () => (deck() ? floatMake('board') : newInTab('board')), 'board'],
  scratch: ['', 'scratch', 'one plain text that is always there', 'scratch', () => padOut('scratch')],
  sketch: ['', 'sketch', 'a board to paint on and drop images onto', 'sketch', () => padOut('sketch')],
  term: ['', 'terminal', 'a terminal in the project folder', 'term', () => (deck() ? inDeck('term') : newOfType('term', activeGroup()))],
  browser: ['', 'browser', 'a website in a tab: a local server or any address', 'link', () => newOfType('browser', activeGroup())],
  project: ['', 'project', 'a folder you work in, with its own tabs, chats and terminals; added to this workspace', 'project', newProject],
  clone: ['', 'project from git', 'a copy of a repository: an address, or one of yours on GitHub', 'project', cloneProject],
};
const KINDS: Record<string, string[]> = { pj: ['folder', 'file', 'md', 'txt', 'board', 'scratch', 'sketch', 'term', 'browser'], ws: ['project', 'clone'] };
const QUICK: Record<string, string[]> = { pj: ['folder', 'file', 'md', 'txt'], ws: ['project'] };
const MENU: Record<string, string[]> = { pj: ['folder', 'file', 'md', 'txt'], ws: ['project', 'clone'] };
const at = () => (atWs() ? 'ws' : 'pj');
const OWN = ['scratch', 'sketch'];
const quickable = (a = at()) => KINDS[a].filter((k) => !OWN.includes(k));
const pinned = (a = at()): string[] => (store.get('quick', {})[a] ?? QUICK[a]).filter((k: string) => quickable(a).includes(k));
const quickOrder = (a = at()): string[] => {
  const saved = (store.get('quick:order', {})[a] ?? pinned(a)).filter((k: string) => quickable(a).includes(k));
  return [...saved, ...quickable(a).filter((k) => !saved.includes(k))];
};
const shownQuick = (a = at()) => quickOrder(a).filter((k) => pinned(a).includes(k));
function setPinned(list: string[]) {
  store.set('quick', { ...store.get('quick', {}), [at()]: list });
  paintQuick();
}
function setQuickOrder(list: string[]) {
  store.set('quick:order', { ...store.get('quick:order', {}), [at()]: list });
  setPinned(list.filter((k) => pinned().includes(k)));
}
export function basicPins(basics: boolean) {
  const all = { ...store.get('quick', {}) };
  if (basics) all.pj = [];
  else delete all.pj;
  store.set('quick', all);
  paintQuick();
}
export const toggleQuickPin = (k: string) => setPinned(pinned().includes(k) ? pinned().filter((x) => x !== k) : [...pinned(), k]);
export const quickKinds = () => quickOrder().map((k) => [k, MAKE[k][1], pinned().includes(k), MAKE[k][3]]);
const drag = (k: string) => (MAKE[k][5] ? `draggable="true" data-drag="new:${MAKE[k][5]}"` : '');
const pinSay = (k: string) => PREFS['quick:pins'].tips?.[k] || upFirst(MAKE[k][2]) + '.';
const rowTip = (k: string) => ` title="${esc(`New ${MAKE[k][1]}\n${pinSay(k)}`)}"`;
const tip = (k: string) => `New ${MAKE[k][1]}\n${pinSay(k)}`;
const LOOK: Record<string, () => string> = { folder: () => dirIcon(false), file: () => fileIcon(), md: () => fileIcon(), txt: () => fileIcon(), board: () => fileIcon(true) };
const icon = (k: string) => (LOOK[k]?.() || gem(MAKE[k][3])) + (MAKE[k][6] ? `<b class="qk-tag">${MAKE[k][6]}</b>` : '');
let qDrag: HTMLElement | null = null;
const qBtn = (k: string) => `<button data-qk="${k}" draggable="true" ${MAKE[k][5] ? `data-drag="new:${MAKE[k][5]}"` : ''} title="${esc(tip(k))}" aria-label="${esc(MAKE[k][1])}">${icon(k)}</button>`;
export const pinsHtml = (all = false) => `<span class="q-${at()}">${(all ? quickOrder() : shownQuick()).map(qBtn).join('')}</span>`;
export const pinDefault = (k: string) => QUICK[at()].includes(k);
function paintQuick() {
  railChanged();
}
usePins({
  views: () => (['pj', 'ws'] as const).flatMap((a) => quickOrder(a).map((k) => ({ kind: 'btn', ref: `pin:${k}`, html: qBtn(k), shown: a === 'pj' && !atWs() && pinned(a).includes(k), g: 'make' }))),
});
for (const rail of [$<HTMLElement>('#switch'), $<HTMLElement>('#dash')]) {
  rail.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-qk]');
    if (b) MAKE[b.dataset.qk!][4]();
  });
  rail.addEventListener('dragstart', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-qk]');
    if (!b) return;
    qDrag = b;
    setPinDrag(`pin:${b.dataset.qk}`);
    if (!b.dataset.drag) e.dataTransfer!.setData('text/plain', '');
    requestAnimationFrame(() => qDrag?.classList.add('ph'));
  });
}
document.addEventListener('dragend', () => {
  setPinDrag('');
  if (!qDrag) return;
  qDrag.classList.remove('ph');
  qDrag = null;
  paintQuick();
});
paintQuick();

function newMenu(e?: Event) {
  const from = e?.currentTarget as HTMLElement | null, page = from?.closest<HTMLElement>('.st-newg'), btn = page ? null : from?.closest<HTMLElement>(':is(#switch, #dash) .sv > *') || $<HTMLElement>('#btn-more');
  const b = (page || btn)!.getBoundingClientRect(), under = !page && !!btn!.closest('#dash');
  const row = (k: string) =>
    `<div class="qk-row"><button class="mi" data-mk="${k}" ${drag(k)}${rowTip(k)}><i class="qk-g">${icon(k)}</i>${esc(MAKE[k][1])}<span class="d">${esc(MAKE[k][2])}</span></button></div>`;
  popMenu(page || under ? b.left : b.right + 6, page || under ? b.bottom + 6 : b.top, MENU[at()].map(row).join(''), (btn) => btn.dataset.mk && MAKE[btn.dataset.mk][4]());
}
paintBtn('btn-more', 'act', (b) => {
  b.innerHTML = ICONS.newAny;
  b.setAttribute('aria-label', 'new');
});
bindBtn('btn-more', (b) => menuButton(b, newMenu));
$('#start [data-newpjmenu]').addEventListener('click', newMenu);
const moreTip = () => {
  const tip = `New\n${at() === 'ws' ? 'Adds a project to this workspace: a folder you work in, or a copy from git.' : 'Makes a new file or folder in the project.'}\n\nRight-click to choose its buttons.`;
  paintBtn('btn-more', 'title', (b) => (b.title = tip));
};
bindBtn('btn-more', (b) => b.addEventListener('mouseover', moreTip));
moreTip();
const quickRows = (grip = true, put?: { label: string; count: (k: string) => number | null }) => {
  const on = pinned();
  const make = (k: string) => `<button class="tb-open" data-qmake="${k}" title="${esc(`Create ${MAKE[k][1]}
Makes a new one now, pinned or not.`)}">create</button>`;
  return quickOrder().map((k) => {
    const n = put?.count(k) ?? null;
    const badge = n != null && n >= 2 ? `<span class="tb-n" title="${n} copies on screen">×${n}</span>` : '';
    const row = topRow(on.includes(k), `data-qpin="${k}"${rowTip(k)}`, icon(k), esc(MAKE[k][1]), badge);
    const putTip = put?.label === '+ here' ? `Add another copy\nPuts one more ${MAKE[k][1]} here. Right-click any copy to remove it.` : `Add another copy\nPuts one more ${MAKE[k][1]} on the rail. Right-click any copy to remove it.`;
    const putBtn = n != null && put ? `<button class="tb-open sub" data-qput="${k}" title="${esc(putTip)}">${put.label}</button>` : '';
    const open = pref('barmenu:open') ? make(k) : '';
    const acts = putBtn || open ? `<span class="tb-acts">${putBtn}${open}</span>` : '';
    return acts ? actRow(k, row, acts, grip) : grip ? gripRow(k, row) : row;
  }).join('');
};
const pinQuick = (b: HTMLElement) => {
  if (b.dataset.qmake) return MAKE[b.dataset.qmake][4](), true;
  const k = b.dataset.qpin;
  if (!k) return false;
  if (store.get('quick:order', {})[at()] == null) store.set('quick:order', { ...store.get('quick:order', {}), [at()]: quickOrder() });
  setPinned(pinned().includes(k) ? pinned().filter((p) => p !== k) : [...pinned(), k]);
  return true;
};
topBarRows('make', { rows: (grip = true, put) => (grip ? `<div class="tb-ords" data-mv="qk">${quickRows(true, put)}</div>` : quickRows(false, put)), pick: pinQuick, move: ['qk', (keys) => setQuickOrder(keys)] });
function makeMenu(x: number, y: number) {
  const rows = quickRows();
  topBarMenu(x, y, {
    tray: 'make',
    acts: `<button class="mi" data-qreset><i class="tb-ic">${ICONS.reset}</i><span class="mi-n">reset to ${QUICK[at()].map((k) => MAKE[k][1]).join(', ').replace(/, ([^,]*)$/, ' and $1')}</span></button>`,
    buttons: `<div class="tb-ords" data-mv="qk">${rows}</div>`,
    onPick: (b) => {
      const d = b.dataset;
      if (pinQuick(b)) return;
      if ('qreset' in d) {
        store.set('quick:order', { ...store.get('quick:order', {}), [at()]: undefined });
        setPinned(QUICK[at()]);
      }
    },
  });
  keepMenu(() => makeMenu(x, y));
  moveMenu('qk', (keys) => setQuickOrder(keys));
}
barMenu(':is(#switch, #dash > .slots) > .sv[data-g=make]', '', { open: (_el, e) => makeMenu(e.clientX, e.clientY) });
