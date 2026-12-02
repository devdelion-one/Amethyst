import { dragSection } from '../orch/layout.ts';
import { createBrowser, placeBrowsers } from '../browser/browser.ts';
import { agents, onAgents } from '../base/stream.ts';
import { ask } from '../base/dialog.ts';
import { bands, barMenu, flyFocus, focusInMenu, ICONS, keepMenu, keyChip, markBadge, markName, menuHead, miRow, popMenu } from '../base/controls.ts';
import { pickStyle, styleRows } from './filestyle.ts';
import { roving } from '../base/roving.ts';
import { keepMinds, mindOf } from '../minds/minds.ts';
import { mode, S, toEditor } from '../base/model.ts';
import { bound, show } from '../base/binds.ts';
import { crystalOf, titleOf } from '../base/agentlook.ts';
import { page } from '../base/page.ts';
import { isOff, onPref, pref, PREFS, setPref } from '../base/prefs.ts';
import { $, amElse, isChatTab } from '../base/util.ts';
import { esc } from '../base/text.ts';
import { busyNow } from '../base/kinds.ts';
import { POP, send } from '../base/windows.ts';
import { activate, activeGroup, allEds, allTabs, browsers, busyIn, chats, closeGroup, closeTab, closeTabAsking, commit, diffs, ED, group, groupById, groupOf, groups, keepTab, loadTabs, look, mayEnd, openBrowser, openInTab, orchOn, pages, panes, placeBeside, pull, put, reviews, save, shown, split, sync, tabById, textTabs, TYPES, use, W, writes } from './tabs.ts';
import { dragGap } from '../base/split.ts';
import type { Layout, OpenFile, Tab, TabGroup, TabNode, TabSplit } from '../base/types.ts';
import { chatOf, frameHead, frameOf, lastChat, projectChats, termOf, textOf, toPickedChat } from './frames.ts';
import { refreshNewTabs, setNewTabView, tabPage, tilesMenu } from './newtab.ts';
import { copyPath, renderTree, reveal } from './tree.ts';
import { hasShortcut, toggleShortcut } from './shortcuts.ts';
import { isOpen, setOpen } from './treesel.ts';
import { newOfType } from './newfile.ts';
import { draggingTab } from './tabdrop.ts';

type Pointed = PointerEvent & { target: HTMLElement };

const ICON = {
  row: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="2"/><path d="M8 2.5v11"/></svg>',
  col: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="2"/><path d="M1.5 8h13"/></svg>',
  x: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>',
  plus: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>',
  others: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 4.5h5v7h-5zM9.5 4.5h5v7h-5zM10.75 6.75l2.5 2.5M13.25 6.75l-2.5 2.5"/></svg>',
  toRight: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8h6M6 5.5 8.5 8 6 10.5M10.5 5.5l3.5 5M14 5.5l-3.5 5"/></svg>',
};
const MIN = 160;

const main = $('#main'), stash = $('#stash');
const tabDone = () => (document.documentElement.dataset.tabdone = pref('tab:done'));
tabDone();
onPref('tab:done', tabDone);
const EL: Record<string, HTMLElement> = { list: $('#list'), archive: $('#archive') };
const PARKED: Element[] = [...Object.values(EL), ED];

let drawnFor: Layout | null = null;
let built = '';
let host: string | null = null, floater: OpenFile | null = null;
const bars = new Map<string, string>();

export function loadTabsAndChats() {
  loadTabs();
  for (const e of allEds()) if (e !== W) for (const t of allTabs(e.root)) if (isChatTab(t.type) && t.chat) chatOf(t);
}

export function place() {
  if (W !== drawnFor) {
    drawnFor = W;
    built = '';
    host = floater = null;
    bars.clear();
    if (!W) main.innerHTML = '';
  }
  if (!W) {
    stash.append(ED);
    return;
  }
  const shape = shapeOf(W.root);
  if (shape !== built) {
    stash.append(...PARKED);
    const live = new Set(allEds().flatMap((e) => allTabs(e.root).map((t) => t.id)));
    for (const id of pages.keys()) if (!live.has(id)) pages.delete(id);
    bars.clear();
    main.innerHTML = skeleton(W.root, 1);
    built = shape;
  }
  const ot = S.open?.tab && tabById(S.open.tab);
  if (ot && S.open!.path && ot.path !== S.open!.path) {
    ot.path = S.open!.path;
    save();
  }
  floatHost();
  for (const g of groups()) paint(g);
  keepMinds(new Set(allEds().flatMap((e) => allTabs(e.root)).filter((t) => t.type === 'mind').map((t) => t.id)));
  placeBrowsers();
}
const shapeOf = (n: TabNode): string => (n.g ? n.g : `${n.split}(${n.kids!.map(shapeOf).join(',')})`);
function skeleton(n: TabNode, share: number): string {
  const flex = `style="flex:${share} 1 0"`;
  if (n.g) return `<section class="grp" data-edge-panel data-g="${n.g}" ${flex}><div class="tbar"></div><div class="gbody"></div></section>`;
  return `<div class="spl sp-${n.split}" data-s="${n.id}" ${flex}>${n.kids!.map((k, i) => (i ? `<div class="gut" data-gut="${n.id}" data-i="${i}"></div>` : '') + skeleton(k, n.sizes![i])).join('')}</div>`;
}
const floats = () => S.open && !S.open.tab;
function floatHost() {
  const who = floats() ? S.open : null;
  if (who == null) return (host = floater = null);
  if (who !== floater || !groupById(host)) {
    if (who !== floater) toEditor();
    floater = who;
    host = W!.active;
  }
}
export const tabBarPic = () => `<div class="tbar">${tabBar(activeGroup() || { g: '', tabs: [], on: '' }, true)}</div>`;
function paintBar(g: TabGroup, el: HTMLElement) {
  const bar = tabBar(g);
  if (bars.get(g.g) !== bar && !draggingTab()) {
    const had = el.firstElementChild!.contains(document.activeElement);
    el.firstElementChild!.innerHTML = bar;
    bars.set(g.g, bar);
    if (had) el.querySelector<HTMLElement>('.tab.on')?.focus();
  }
}

let asking = '';
onAgents(({ lineOnly }) => {
  if (lineOnly) return;
  const away = groups().flatMap((g) => g.tabs).filter((t) => isChatTab(t.type) && amElse(agents.all.get(t.chat as string)));
  if (away.length) {
    for (const t of away) closeTab(t.id, false);
    commit();
  }
  for (const [id, c] of chats) if (c.frame) frameHead(tabById(id), c);
  const now = [...agents.all.values()].filter((a) => a.status === 'asks' || a.status === 'done' || busyNow(a)).map((a) => a.id + (busyNow(a) ? 'working' : a.status)).sort().join();
  if (now === asking) return;
  asking = now;
  for (const g of groups()) {
    const el = main.querySelector<HTMLElement>(`.grp[data-g="${g.g}"]`);
    if (el) paintBar(g, el);
  }
});

function paint(g: TabGroup) {
  const el = main.querySelector<HTMLElement>(`.grp[data-g="${g.g}"]`);
  if (!el) return;
  el.classList.toggle('on', g.g === W!.active);
  paintBar(g, el);
  const t = shown(g);
  const els = t ? [content(t)] : [];
  if (host === g.g && floats()) els.push(ED);
  mount(el.lastElementChild as HTMLElement, els);
}
function content(t: Tab) {
  if (EL[t.type]) return EL[t.type];
  if (t.type === 'mind') return mindOf(t.id);
  if (isChatTab(t.type)) return frameOf(t);
  if (t.type === 'term') return termOf(t).el;
  if (t.type === 'browser') return browserOf(t).el;
  if (t.type === 'text' || t.type === 'ext') return textOf(t).el;
  if (t.type === 'diff') return diffs.get(t.id)?.el || tabPage(t);
  if (t.type === 'review') return reviews.get(t.id)?.el || tabPage(t);
  if (t.type === 'pane') return panes.get(t.id)?.el || tabPage(t);
  if (TYPES[t.type].doc && S.open?.tab === t.id) return ED;
  return tabPage(t);
}
function mount(body: HTMLElement, els: Element[]) {
  for (const c of [...body.children]) if (!els.includes(c)) PARKED.includes(c) ? stash.append(c) : c.remove();
  els.forEach((e, i) => body.children[i] !== e && body.insertBefore(e, body.children[i] || null));
}

function tabBar(g: TabGroup, all = false) {
  const tabs = g.tabs
    .map((t) => {
      const { name, mark, color, tip, st, badge } = look(t);
      return `<div class="tab ${t.id === g.on ? 'on' : ''}${t.preview ? ' pv' : ''}" data-tab="${t.id}"${st ? ` data-st="${st}"` : ''}${t.abs ? ' data-tip-mono' : ''}${textTabs.get(t.id)?.dirty?.() && pref('tabdirty:on') ? ' data-dirty' : ''} role="tab" aria-selected="${t.id === g.on}" tabindex="${t.id === g.on ? 0 : -1}" draggable="true"${tip || badge ? ` title="${esc(badge ? `${tip || name}\nMark: ${markName(badge)}.` : tip)}"` : ''} style="--tc:${esc(color)}"><i class="tm">${mark}</i><span class="nm">${esc(name)}</span><button class="tx" data-tabx="${t.id}" tabindex="-1" title="Close\nCloses this tab." data-tip-keys="closeTab:close" aria-label="close">×</button>${markBadge(badge)}</div>`;
    })
    .join('');
  const split = all || !isOff('tbar:off', 'split'), gclose = all || !isOff('tbar:off', 'gclose');
  return `<div class="tabs" role="tablist">${tabs}</div><div class="tb-tools"><button class="tb-plus" data-newtype="new" title="New tab\nPick what the tab is: a file, a chat, a browser and more.">${ICON.plus}</button>${split || gclose ? '<span class="vsep"></span>' : ''}${split ? `<button data-split="row" title="Split right\nA new group of tabs on the right." data-tip-keys="split:split right">${ICON.row}</button><button data-split="col" title="Split down\nA new group of tabs below.">${ICON.col}</button>` : ''}${gclose ? `<button data-gclose="1" title="Close group\nCloses this group and every tab in it.">${ICON.x}</button>` : ''}</div>`;
}

const floating = (id: string | undefined) => (S.pages?.tabs || []).find((x) => x.id === id);
let titleSave = 0;
export function browserOf(t: Pick<Tab, 'id' | 'url'>) {
  let x = browsers.get(t.id);
  if (!x)
    browsers.set(
      t.id,
      (x = createBrowser(t, {
        changed: (seen) => {
          const own = allEds().flatMap((e) => allTabs(e.root)).find((o) => o.id === t.id) || floating(t.id);
          if (!own) return;
          Object.assign(own, seen);
          const g = Object.keys(seen).every((k) => k === 'title') && groupOf(t.id), el = g && main.querySelector<HTMLElement>(`.grp[data-g="${g.g}"]`);
          if (el) {
            paintBar(g as TabGroup, el);
            clearTimeout(titleSave);
            titleSave = setTimeout(() => save(false), 500);
            return;
          }
          save(false);
          page.render();
        },
        picked: () => {
          if (floating(t.id)) return;
          const g = groupOf(t.id);
          if (!g || g.g === W?.active) return;
          use(g);
          page.render();
        },
        chats: () => projectChats().map((a) => ({ id: a.id, title: titleOf(a), code: crystalOf(a.id).code })),
        last: lastChat,
        send: (item: Parameters<typeof toPickedChat>[1], to?: string | null) => toPickedChat(t, item, to),
      })),
    );
  return x;
}
window.amethyst?.onBrowserOpen?.(({ url, from, behind }) => {
  const id = [...browsers].find(([, b]) => b.guest() === from)?.[0];
  if (floating(id)) page.openPage(url);
  else openBrowser(url, id, behind);
});
main.addEventListener(
  'pointerdown',
  (ev) => {
    const e = ev as PointerEvent & { target: HTMLElement };
    const el = e.target.closest<HTMLElement>('.grp');
    if (!el || e.target.closest('.gut')) return;
    const g = groupById(el.dataset.g!);
    if (!g || g.g === W!.active) return;
    use(g);
    save();
    const t = shown(g);
    if (writes(t) && S.open?.tab !== t.id) return void sync();
    for (const x of main.querySelectorAll<HTMLElement>('.grp')) x.classList.toggle('on', x.dataset.g === W!.active);
  },
  true,
);
main.addEventListener('click', async (ev) => {
  const e = ev as Pointed;
  if (e.target.closest('.pview')) return sync();
  const nv = e.target.closest<HTMLElement>('[data-ntview]');
  if (nv) return setNewTabView(nv.dataset.ntview === 'explorer' ? 'explorer' : 'recent');
  const ntr = e.target.closest<HTMLElement>('.nt-tree [data-toggle], .nt-tree [data-open], .nt-tree [data-dir]');
  if (ntr) {
    const d = ntr.dataset;
    if ('toggle' in d) return setOpen(d.toggle!, !isOpen(d.toggle!, false)), renderTree(), refreshNewTabs();
    if ('open' in d) {
      const g = groupById(ntr.closest<HTMLElement>('.grp')?.dataset.g as string);
      return g && openInTab(d.open!, { into: g });
    }
    const loc = d.dir!;
    return setOpen(loc, !isOpen(loc, false)), renderTree(), refreshNewTabs();
  }
  const nm = e.target.closest<HTMLElement>('[data-ntmore]');
  if (nm) {
    const r = nm.getBoundingClientRect();
    return tilesMenu(r.left, r.bottom + 4);
  }
  const b = e.target.closest<HTMLElement>('[data-tabx],[data-tab],[data-newtype],[data-split],[data-gclose],[data-ntopen]');
  const g = b && groupById(b.closest<HTMLElement>('.grp')?.dataset.g as string);
  if (!g) return;
  const d = b!.dataset;
  if (d.tabx) return closeTabAsking([d.tabx], e.shiftKey);
  if (d.gclose) return askCloseGroup(g);
  if (d.tab) {
    const t = g.tabs.find((x) => x.id === d.tab);
    return t && activate(g, t);
  }
  if (d.split) return split(g, d.split);
  if (d.ntopen) return openInTab(d.ntopen, { into: g });
  if (d.newtype) return newOfType(d.newtype, g);
});
async function askCloseGroup(g: TabGroup) {
  const n = g.tabs.length, busy = n > 1 && busyIn(g.tabs).length;
  if (n > 1 ? !(await ask({ title: 'close this group?', text: `It closes all ${n} tabs in it.${busy ? ' Some are still at work, wait for you, have answers not read yet or text not sent.' : ''}`, confirm: true })) : !(await mayEnd(g.tabs))) return;
  return closeGroup(g);
}
main.addEventListener('dblclick', (ev) => {
  const e = ev as Pointed;
  const el = e.target.closest<HTMLElement>('[data-tab]');
  if (!el || e.target.closest('[data-tabx]')) return;
  keepTab(el.dataset.tab!);
  const path = tabById(el.dataset.tab!)?.path;
  if (path) POP ? send('shownq', { path, reveal: true }) : reveal(path);
});
roving(main, '.tab', { across: true, group: '.tabs', pick: true, on: { Delete: (r) => closeTabAsking([r.dataset.tab!]) } });
let tabFly = '';
function tabDoneItem(item: (k: string, ic: string, label: string, tip: string, key?: string) => string) {
  const e = PREFS['tab:done'], cs = e.choices as [string, string, string][], now = cs.find(([v]) => v === pref('tab:done')) || cs[0], next = cs.find((c) => c !== now)!;
  return item('tdone', ICONS.check, `${e.label}: ${now[1].toLowerCase()}`, `${now[2]}\nClick for ${next[1].toLowerCase()}. Also in Settings, Agents and chat, Providers and tools.`, now[0] === 'tint' ? 'on' : 'off');
}
function tabMenu(e: Pointed, el: HTMLElement, again = false) {
  const g = groupById(el.closest<HTMLElement>('.grp')?.dataset.g as string);
  const t = g?.tabs.find((x) => x.id === el.dataset.tab);
  if (!t) return;
  if (!again) tabFly = '';
  const i = g!.tabs.indexOf(t), styled = [{ kind: 'file', path: t.path! }];
  const item = (k: string, ic: string, label: string, tip: string, key: string | string[] = '') => miRow(`data-tm="${k}"`, ic, label, key as string, tip);
  const { mark: gemOfTab, color, name } = look(t), gap = '<div class="sep"></div>';
  const html = menuHead(gemOfTab, name, `color:${color}`) + bands({ actions:
    item('row', ICON.row, 'split right', 'Moves this tab into a new group on the right (with one tab, splits the group).', show(bound('split'))) +
    item('col', ICON.col, 'split down', 'Moves this tab into a new group below (with one tab, splits the group).') +
    (t.path ? gap + item('reveal', ICONS.explorer, 'show in the explorer', 'Shows the file in the explorer.', 'double-click') + item('copy', ICONS.copy, 'copy path', "Copies the file's full path.") + (!t.abs ? item('dashsc', ICONS.topDash, hasShortcut(t.path) ? 'remove shortcut from dashboard' : 'pin shortcut to dashboard', 'Pins a quick-open icon to the Dashboard bar. You can also drag the tab onto the bar.') : '') : '') +
    (isChatTab(t.type) ? gap + tabDoneItem(item) : '') +
    gap +
    item('close', ICON.x, 'close', 'Closes this tab.', [show(bound('closeTab')), 'del', 'middle click']) +
    (g!.tabs.length > 1 ? item('others', ICON.others, 'close the others', 'Closes every other tab in the group.') : '') +
    (i < g!.tabs.length - 1 ? item('right', ICON.toRight, 'close the ones to the right', 'Closes the tabs to the right of this one.') : '') +
    item('gclose', ICON.x, 'close this group', 'Closes the group and all its tabs (asks first if it holds several).') +
    (!t.abs && S.thoughts.has(t.path!) && pref('filestyle:on') ? gap + styleRows(styled, tabFly) : '') });
  popMenu(e.clientX, e.clientY, html, (b) => (b.dataset.tm ? tabAction(b.dataset.tm, g!, t) : b.dataset.fly ? flyTab(e, el, b.dataset.fly) : pickStyle(styled, b) && (tabMenu(e, el, true), flyFocus()?.focus())));
  keepMenu(() => tabMenu(e, el, true));
}
function flyTab(e: Pointed, el: HTMLElement, k: string) {
  tabFly = tabFly === k ? '' : k;
  tabMenu(e, el, true);
  tabFly ? flyFocus()?.focus() : focusInMenu(`[data-fly="${k}"]`);
}
main.addEventListener('contextmenu', (ev) => {
  const e = ev as Pointed;
  const el = e.target.closest<HTMLElement>('[data-tab]');
  if (!el || !groupById(el.closest<HTMLElement>('.grp')?.dataset.g as string)?.tabs.some((x) => x.id === el.dataset.tab)) return;
  e.preventDefault();
  tabMenu(e, el);
});
const groupActs = () =>
  [['row', ICON.row, 'split right', keyChip('split')], ['col', ICON.col, 'split down', ''], ['gclose', ICON.x, 'close this group', '']].map(([k, ic, label, key]) => `<button class="mi" data-ga="${k}"><i class="tb-ic">${ic}</i><span class="mi-n">${label}</span>${key}</button>`).join('');
barMenu('.tbar', 'tbar', {
  order: false,
  make: (el) => {
    const g = groupById(el.closest<HTMLElement>('.grp')?.dataset.g as string);
    const only = (k: string) => mode() === 'orch' || !['orch:files', 'orch:under', 'orch:list'].includes(k);
    if (!g) return { only };
    return { only, acts: groupActs(), onPick: (b) => { const k = b.dataset.ga; if (k === 'gclose') return askCloseGroup(g); if (k) return split(g, k); } };
  },
});
async function tabAction(what: string, g: TabGroup, t: Tab) {
  if (what === 'close') return closeTabAsking([t.id]);
  if (what === 'others' || what === 'right') {
    const from = what === 'right' ? g.tabs.indexOf(t) + 1 : 0, xs = g.tabs.slice(from).filter((x) => x !== t);
    if (!(await mayEnd(xs))) return;
    for (const x of xs) closeTab(x.id, false);
    g.on = t.id;
    return commit();
  }
  if (what === 'row' || what === 'col') {
    if (g.tabs.length === 1) return split(g, what);
    const ng = placeBeside(g, group([]), what === 'row' ? 'right' : 'bottom');
    pull(t);
    put(ng, t);
    return commit();
  }
  if (what === 'gclose') return askCloseGroup(g);
  if (what === 'tdone') return setPref('tab:done', pref('tab:done') === 'tint' ? 'icon' : 'tint');
  if (what === 'reveal') return reveal(t.path!);
  if (what === 'copy') copyPath(t.path!);
  if (what === 'dashsc' && t.path) toggleShortcut(t.path);
}
main.addEventListener(
  'wheel',
  (ev) => {
    const e = ev as WheelEvent & { target: HTMLElement };
    const tabs = e.target.closest('.tabs');
    if (!tabs || tabs.scrollWidth <= tabs.clientWidth || !e.deltaY) return;
    e.preventDefault();
    tabs.scrollLeft += e.deltaY;
  },
  { passive: false },
);

main.addEventListener('auxclick', (ev) => {
  const e = ev as Pointed;
  const t = e.button === 1 && e.target.closest<HTMLElement>('[data-tab]');
  if (!t) return;
  e.preventDefault();
  closeTabAsking([t.dataset.tab!]);
});

main.addEventListener('pointerdown', (ev) => {
  const e = ev as PointerEvent & { target: HTMLElement };
  if (orchOn() && e.target.closest('.tbar') && !e.target.closest('[data-tab], button, input')) return dragSection(e, 'files');
  const gut = e.target.closest<HTMLElement>('.gut');
  if (!gut) return;
  const sp = (function find(n: TabNode): TabSplit | null | undefined {
    if (n.g) return null;
    return n.id === gut.dataset.gut ? (n as TabSplit) : n.kids!.map(find).find(Boolean);
  })(W!.root);
  if (sp) dragGap(e, gut, sp, MIN, save);
  else e.preventDefault();
});
