import { bound } from '../base/binds.ts';
import { toggleBottomBar } from '../base/bottombar.ts';
import { hideMenu, ICONS, keyChip, popMenu } from '../base/controls.ts';
import { icon } from '../base/icon.ts';
import { gem, pjMark, workGem } from '../base/kinds.ts';
import { nextFrame, onSize } from '../base/measure.ts';
import { atLaunch, atWs, pjColor, S } from '../base/model.ts';
import { page } from '../base/page.ts';
import { isOff, onPref } from '../base/prefs.ts';
import { sortable, sorting } from '../base/sortable.ts';
import { agentCounts, onAgents } from '../base/stream.ts';
import { esc } from '../base/text.ts';
import type { Project } from '../base/types.ts';
import { $, store } from '../base/util.ts';
import { WIN } from '../base/windows.ts';
import { andList } from '../base/words.ts';
import { dockProjects, onPjHidden, pjHidden } from './pjhide.ts';

type NavEl = HTMLElement & { _shape?: string };

let projectsDirty = false;
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && projectsDirty) paintProjects();
});

const BAR = [['usage', '#st-usage'], ['timer', '#btn-timer'], ['windows', '#aw-dock'], ['update', '#st-update'], ['hitch', '#st-hitch'], ['clips', '#btn-clips'], ['keys', '#btn-keys']];
const dock = $<HTMLElement | null>('#status');
const paintBar = () => {
  if (!dock) return;
  BAR.forEach(([k, sel]) => $(sel)?.classList.toggle('off', isOff('bar:off', k)));
  document.querySelectorAll<HTMLElement>('#status > .st-usage[data-usage-id]').forEach((el) => el.classList.toggle('off', isOff('bar:off', el.dataset.dk!)));
};
paintBar();
onPref('bar:off', paintBar);

export const dockTop = (): number => dock?.getBoundingClientRect().top ?? innerHeight;
export const projectTab = (pid: string): HTMLElement | null => document.querySelector<HTMLElement>(`#projects .pj-tab[data-pjsel="${CSS.escape(pid)}"]:not(.pj-ghost)`);
export const projectTabs = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#projects .pj-tab:not(.pj-ghost)')];
export function setAskOpen(pid: string | null, on: boolean) {
  if (!on) return void document.querySelectorAll('#projects [data-pjask].open').forEach((x) => x.classList.remove('open'));
  if (pid) projectTab(pid)?.querySelector('[data-pjask]')?.classList.add('open');
}
let pjPeek: { el: HTMLElement; was: string } | null = null;
export function peekProjectColor(pid: string | null, hex: string | null) {
  if (pjPeek) {
    pjPeek.was ? pjPeek.el.style.setProperty('--pc', pjPeek.was) : pjPeek.el.style.removeProperty('--pc');
    pjPeek = null;
  }
  if (!pid || !hex) return;
  const el = projectTab(pid);
  if (!el) return;
  pjPeek = { el, was: el.style.getPropertyValue('--pc') };
  el.style.setProperty('--pc', hex);
}
let dotPid = '', dotState = '';
function applyDot() {
  for (const t of projectTabs()) {
    const mine = !!dotState && t.dataset.pjsel === dotPid;
    if (mine) t.dataset.dbgDot = dotState;
    else delete t.dataset.dbgDot;
  }
}
export function setProjectDot(pid: string, state: string) {
  dotPid = state ? pid : '';
  dotState = state;
  applyDot();
}
const wsStack = `<svg class="ic ws-stk" viewBox="0 0 20 16" aria-hidden="true">${[0.3, 0.5, 0.75, 1].map((a, i) => `<rect x="${7.5 - 2 * i}" y="${1.5 + 2 * i}" width="11" height="7" rx="1" fill="var(--raised)" stroke="currentColor" stroke-opacity="${a}"/>`).join('')}</svg>`;
let wsGoCb: (() => unknown) | null = null, wsAllMenuCb: ((btn: HTMLElement) => unknown) | null = null;
export const onWsGo = (fn: () => unknown) => (wsGoCb = fn);
export const onWsAllMenu = (fn: (btn: HTMLElement) => unknown) => (wsAllMenuCb = fn);
export function paintHere() {
  if (!dock) return;
  const all = $<HTMLElement>('#ws-all');
  all.classList.toggle('on', atLaunch());
  const up = !!bound('up');
  all.title = 'All workspaces\nShows every workspace you have.\n\nRight-click to go straight to one.';
  up && atWs() ? (all.dataset.tipKeys = 'up:all workspaces') : delete all.dataset.tipKeys;
  const box = $<HTMLElement>('#ws-btn');
  box.hidden = atLaunch() || !!S.ws?.loose;
  if (box.hidden) return;
  const go = $<HTMLElement & { _h?: string }>('#ws-go'), on = atWs() && !S.wsEditor;
  if (!go._h) go.innerHTML = go._h = wsStack;
  go.classList.toggle('on', on);
  const name = S.ws?.name || 'workspace';
  go.title = on ? `${name}\nShows the projects of the workspace ${name}.` : `${name}\nBack to the projects of the workspace ${name}.`;
  up && !on ? (go.dataset.tipKeys = 'up:back to the workspace') : delete go.dataset.tipKeys;
}
if (dock) {
  $<HTMLElement>('#ws-all').innerHTML = ICONS.workspaces;
  $<HTMLElement>('#ws-all').addEventListener('contextmenu', (e: MouseEvent) => {
    e.preventDefault();
    wsAllMenuCb?.(e.currentTarget as HTMLElement);
  });
  $<HTMLElement>('#ws-go').addEventListener('click', () => wsGoCb?.());
}

const DOCK = ['windows', 'hitch', 'sep', 'timer', 'clips', 'forget', 'sep', 'usage', 'update', 'keys', 'settings'];
export function dockBarPic(opts: { away: string; usage: string }): string {
  const parts: Record<string, string> = {
    windows: `<span id="aw-dock" data-dk="windows">${opts.away}</span>`,
    update: `<button id="st-update" class="quiet" data-dk="update">${ICONS.update}</button>`,
    hitch: `<button id="st-hitch" class="quiet" data-dk="hitch">${ICONS.bug}</button>`,
    sep: '<i class="dock-sep" data-dk="sep"></i>',
    timer: `<button id="btn-timer" class="quiet" data-dk="timer">${gem('timer')}0:00</button>`,
    clips: `<button id="btn-clips" class="quiet" data-dk="clips">${ICONS.clip}</button>`,
    forget: '<button id="fg-btn" data-dk="forget">!</button>',
    usage: opts.usage,
    keys: `<button id="btn-keys" class="quiet" data-dk="keys">${ICONS.help}</button>`,
    settings: `<button id="btn-settings" data-dk="settings">${ICONS.settings}</button>`,
  };
  const saved: string[] = store.get('dock:order', DOCK);
  const want = saved.filter((k, i, all) => k === 'sep' || (k in parts && all.indexOf(k) === i));
  for (const k of DOCK) if (k !== 'sep' && !want.includes(k)) want.push(k);
  return `<footer id="status"><span class="grow"></span>${want.map((k) => parts[k] || '').join('')}</footer>`;
}
const DOCK_WORDS: Record<string, string> = { hitch: 'freeze log', forget: "don't forget", windows: 'minimized windows', keys: 'keys help' };
const dockOrderWords = () => {
  const w = DOCK.filter((k) => k !== 'sep').map((k) => DOCK_WORDS[k] || k);
  return `Puts the dock back as ${andList(w)}${DOCK.includes('sep') ? ', with lines between the groups' : ''}.`;
};
function updateBySettings() {
  const kept = store.get('dock:order', null);
  if (store.get('dock:update816', false) || !kept) return;
  store.set('dock:update816', true);
  const order = kept.filter((k: string) => k !== 'update'), at = order.indexOf('settings');
  order.splice(at < 0 ? order.length : at, 0, 'update');
  store.set('dock:order', order);
}
updateBySettings();
function keysBySettings() {
  const kept = store.get('dock:order', null);
  if (store.get('dock:keys1072', false) || !kept) return;
  store.set('dock:keys1072', true);
  const order = kept.filter((k: string) => k !== 'keys'), at = order.indexOf('settings');
  order.splice(at < 0 ? order.length : at, 0, 'keys');
  store.set('dock:order', order);
}
keysBySettings();
const tools = () => (dock ? [...dock.querySelectorAll<HTMLElement>(':scope > [data-dk]')] : []);
const keepDock = () => store.set('dock:order', tools().map((t) => t.dataset.dk));
function newSep() {
  const s = Object.assign(document.createElement('i'), { className: 'dock-sep' });
  s.dataset.dk = 'sep';
  return s;
}
function orderDock() {
  if (!dock) return;
  const have = tools(), seps = have.filter((t) => t.dataset.dk === 'sep'), one = new Map(have.filter((t) => t.dataset.dk !== 'sep').map((t) => [t.dataset.dk, t]));
  const want = store.get('dock:order', DOCK).filter((k: string, i: number, all: string[]) => k === 'sep' || (one.has(k) && all.indexOf(k) === i));
  for (const k of one.keys()) {
    if (want.includes(k)) continue;
    if (k!.startsWith('usage:')) {
      let at = -1;
      for (let i = 0; i < want.length; i++) if (want[i] === 'usage' || want[i].startsWith('usage:')) at = i;
      want.splice(at < 0 ? want.length : at + 1, 0, k);
    } else want.push(k);
  }
  for (const k of want) dock.append(k === 'sep' ? seps.shift() || newSep() : one.get(k)!);
  for (const t of seps) t.remove();
}
function paintSeps() {
  if (!dock) return;
  const all = tools(), keep = new Set<HTMLElement>();
  let seen = false, wait: HTMLElement | null = null;
  for (const t of all) {
    if (t.dataset.dk === 'sep') wait ??= seen ? t : null;
    else if (!t.hidden && !t.classList.contains('off')) {
      if (wait) keep.add(wait);
      wait = null;
      seen = true;
    }
  }
  for (const t of all) if (t.dataset.dk === 'sep' && t.classList.contains('lone') === keep.has(t)) t.classList.toggle('lone', !keep.has(t));
}
if (dock) {
  orderDock();
  paintSeps();
  const offIn = (c: string | null) => !!c && c.split(' ').includes('off');
  const turned = (r: MutationRecord) => {
    const t = r.target as HTMLElement;
    if (r.type === 'childList') return t === dock;
    return t.parentNode === dock && t.dataset.dk !== 'sep' && (r.attributeName === 'hidden' || offIn(r.oldValue) !== t.classList.contains('off'));
  };
  new MutationObserver((rs) => rs.some(turned) && paintSeps())
    .observe(dock, { childList: true, attributes: true, attributeFilter: ['hidden', 'class'], attributeOldValue: true, subtree: true });
  store.watch('dock:order', () => orderDock());
  sortable(dock, { item: '[data-dk]:not([hidden], .off, .lone)', drop: keepDock });
}
const DOCK_KEY: Record<string, string> = { usage: 'bar:off:usage', timer: 'bar:off:timer', windows: 'bar:off:windows', update: 'bar:off:update', hitch: 'bar:off:hitch', clips: 'bar:off:clips', forget: 'forget:on' };
const dockSeq = () => tools().map((t) => DOCK_KEY[t.dataset.dk!]).filter(Boolean);
function moveDock(keys: string[]) {
  const dks = keys.map((k) => Object.keys(DOCK_KEY).find((d) => DOCK_KEY[d] === k)!), all = tools().map((t) => t.dataset.dk!);
  const slots = all.map((d, i) => (dks.includes(d) ? i : -1)).filter((i) => i >= 0);
  slots.forEach((at, i) => (all[at] = dks[i]));
  store.set('dock:order', all);
  orderDock();
}
dock?.addEventListener('contextmenu', (e) => {
  if (e.defaultPrevented || (e.target as HTMLElement).closest('button:not([data-dk]), nav, #ws-btn, #pw-dock, #aw-dock, input')) return;
  e.preventDefault();
  const sep = (e.target as HTMLElement).closest('[data-dk="sep"]'), x = e.clientX;
  const acts = () => {
    const moved = JSON.stringify(store.get('dock:order', DOCK)) !== JSON.stringify(DOCK);
    return `<button class="mi" data-dk-add title="Add a separator here&#10;A line between the dock's buttons, here.&#10;&#10;Drag it anywhere."><i class="tb-ic">${ICONS.sepAdd}</i><span class="mi-n">add a separator here</span></button>`
      + (sep?.isConnected ? `<button class="mi" data-dk-del><i class="tb-ic">${ICONS.x}</i><span class="mi-n">remove this separator</span></button>` : '')
      + `<button class="mi" data-dk-reset ${moved ? '' : 'disabled'} title="${esc(`Default order
${dockOrderWords()}`)}"><i class="tb-ic">${ICONS.reset}</i><span class="mi-n">default order</span></button>`
      + `<button class="mi" data-sbhide><i class="tb-ic">${ICONS.dock}</i><span class="mi-n">hide the bottom bar</span>${keyChip('bottomBarKey')}</button>`;
  };
  hideMenu(x, e.clientY, 'bar', { up: true, remake: () => ({ acts: acts(), seq: dockSeq() }), move: moveDock, onPick: (b) => {
    if ('sbhide' in b.dataset) return toggleBottomBar(true);
    if ('dkAdd' in b.dataset) {
      const at = tools().find((t) => !t.hidden && !t.matches('.off, .lone') && t.getBoundingClientRect().left + t.offsetWidth / 2 > x);
      dock.insertBefore(newSep(), at || null);
    }
    if ('dkDel' in b.dataset) sep!.remove();
    if ('dkReset' in b.dataset) return store.set('dock:order', DOCK), orderDock();
    keepDock();
  } });
});

export function paintProjects() {
  if (WIN > 1) return;
  if (document.hidden) return void (projectsDirty = true);
  projectsDirty = false;
  const nav = $<NavEl>('#projects');
  nav.hidden = atLaunch();
  if (nav.hidden) return void (nav._shape = '');
  if (sorting(nav)) return;
  const n = agentCounts();
  const bits = (p: Project) => {
    const c = n.get(p.id), st = c?.asks ? 'asks' : c?.done ? 'done' : '', k = st ? c![st] : 0;
    const ask = st === 'asks';
    const count = [c?.asks && `${c.asks} need${c.asks === 1 ? 's' : ''} you`, c?.done && `${c.done} finished`, c?.working && `${c.working} working`].filter(Boolean).join(', ');
    const say = [count && count + '.', pjHidden(p.id) && "It is hidden from this Amethyst's dock, and shows while it is open.", 'Click to open the project.', ask && 'Click the red count to answer here; shift + click it to go into the project.'].filter(Boolean).join(' ');
    const tip = `${p.name}\n${say}\n\nDrag to reorder. Right-click to rename it, remove it, color it or pick the projects the dock shows.`;
    const askTip = ask ? `${c!.asks} need${c!.asks === 1 ? 's' : ''} you\nClick to answer ${c!.asks === 1 ? 'it' : 'them'} here, without going into ${p.name}. Shift + click to go into ${p.name}.` : '';
    return { st, k: k > 9 ? '9+' : String(k || ''), tip, ask, askTip, wk: c?.working ? workGem() : '' };
  };
  const list = dockProjects().filter((p) => p.id === S.pid || !pjHidden(p.id));
  const shape = JSON.stringify(list.map((p) => [p.id, p.name, pjColor(p), p.id === S.pid, pjHidden(p.id)]));
  if (nav._shape !== shape) {
    nav._shape = shape;
    const tab = (p: Project, b = bits(p)) => `<button class="pj-tab ${p.id === S.pid ? 'on' : ''}${pjHidden(p.id) ? ' gone' : ''}" data-pjsel="${esc(p.id)}"${dotState && p.id === dotPid ? ` data-dbg-dot="${esc(dotState)}"` : ''} title="${esc(b.tip)}" data-tip-keys="=ctrl+click:open it in a window of its own" style="--pc:${esc(pjColor(p))}">${pjMark()}<span class="nm">${esc(p.name)}</span>${pjHidden(p.id) ? icon('eyeOff', 'pj-eo') : ''}<span class="pj-n" data-tip-icon="bell"${b.st ? ` data-st="${b.st}"` : ''}${b.ask ? ` data-pjask role="button" title="${esc(b.askTip)}"` : ''}>${b.k}</span><span class="pj-wk" data-st="working">${b.wk}</span></button>`;
    nav.innerHTML = list.map((p) => tab(p)).join('') + '<button class="pj-more" hidden></button>';
    return fitProjects();
  }
  const byId = new Map(list.map((p) => [p.id, p]));
  for (const t of nav.querySelectorAll<HTMLElement>('.pj-tab:not(.pj-ghost)')) {
    const b = bits(byId.get(t.dataset.pjsel!)!), cn = t.querySelector<HTMLElement>('.pj-n')!, wk = t.querySelector<HTMLElement>('.pj-wk')!;
    if ((t.getAttribute('title') ?? t.dataset.tip) !== b.tip) t.title = b.tip;
    if ((cn.dataset.st || '') !== b.st) b.st ? (cn.dataset.st = b.st) : delete cn.dataset.st;
    if (cn.textContent !== b.k) cn.textContent = b.k;
    if (cn.hasAttribute('data-pjask') !== b.ask) b.ask ? (cn.dataset.pjask = '', cn.setAttribute('role', 'button')) : (delete cn.dataset.pjask, cn.removeAttribute('role'), cn.removeAttribute('title'), delete cn.dataset.tip);
    if (b.ask && (cn.getAttribute('title') ?? cn.dataset.tip) !== b.askTip) cn.title = b.askTip;
    if (!wk.firstChild !== !b.wk) wk.innerHTML = b.wk;
  }
  const more = nav.querySelector<HTMLElement>('.pj-more')!;
  if (!more.hidden) paintMore(more, [...nav.querySelectorAll<HTMLElement>('.pj-tab[hidden]')]) && fitProjects();
}
const NM_MAX = 160, NM_MIN = 72;
type Tab = { t: HTMLElement; fixed: number; nat: number; on: boolean };
type TabsLook = { nav: NavEl; more: HTMLElement; avail: number; pad: number; gap: number; tabs: Tab[]; moreW: number | undefined } | null;
const tabSize = new WeakMap<Element, { fixed: number; nat: number }>();
let moreW: number | undefined;
function lookTabs(): TabsLook {
  const nav = $<NavEl>('#projects'), more = nav.querySelector<HTMLElement>('.pj-more');
  if (!more || nav.hidden || sorting(nav)) return null;
  const tabs: Tab[] = [];
  for (const t of nav.querySelectorAll<HTMLElement>('.pj-tab:not(.pj-ghost)')) {
    if (!t.hidden) {
      const nm = t.querySelector<HTMLElement>('.nm')!;
      tabSize.set(t, { fixed: t.getBoundingClientRect().width - nm.getBoundingClientRect().width, nat: nm.scrollWidth });
    }
    const z = tabSize.get(t);
    if (!z) return null;
    tabs.push({ t, ...z, on: t.classList.contains('on') });
  }
  if (!more.hidden) moreW = more.getBoundingClientRect().width;
  const st = $('#status'), grow = st.querySelector(':scope > .grow'), cs = getComputedStyle(nav);
  const border = (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0);
  const room = nav.getBoundingClientRect().width + (grow?.getBoundingClientRect().width || 0) - Math.max(0, st.scrollWidth - st.clientWidth);
  return { nav, more, avail: room - border, pad: (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0), gap: parseFloat(cs.columnGap) || 0, tabs, moreW };
}
function putTabs(l: TabsLook) {
  if (!l || !l.nav.isConnected) return;
  const { nav, more, avail, pad, gap, tabs } = l;
  const need = (nm: number, shown: Tab[], withMore: boolean) => pad + shown.reduce((a, x) => a + x.fixed + Math.min(x.nat, nm), 0) + gap * Math.max(0, shown.length + (withMore ? 1 : 0) - 1) + (withMore ? l.moreW! : 0);
  const fits = (nm: number, shown: Tab[], withMore = false) => need(nm, shown, withMore) <= avail + 1;
  let nm = NM_MAX, shown = tabs;
  if (!fits(NM_MAX, tabs)) {
    if (fits(NM_MIN, tabs)) {
      let lo = NM_MIN, hi = NM_MAX;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        fits(mid, tabs) ? (lo = mid) : (hi = mid);
      }
      nm = lo;
    } else {
      if (l.moreW == null) return tryRow(nav);
      nm = NM_MIN;
      shown = [...tabs];
      for (let i = tabs.length - 1; i >= 0 && !fits(nm, shown, true); i--) if (!tabs[i].on) shown.splice(shown.indexOf(tabs[i]), 1);
      if (!fits(nm, shown, true)) return tryRow(nav);
    }
  }
  const on = new Set(shown), folded = tabs.filter((x) => !on.has(x)).map((x) => x.t);
  if (nav.style.getPropertyValue('--nm') !== nm + 'px') nav.style.setProperty('--nm', nm + 'px');
  if (nav.style.minWidth) nav.style.minWidth = '';
  for (const x of tabs) if (x.t.hidden !== !on.has(x)) x.t.hidden = !on.has(x);
  if (more.hidden !== !folded.length) more.hidden = !folded.length;
  if (folded.length) paintMore(more, folded);
}
const tabsJob = { name: 'projects.fit', read: lookTabs, write: putTabs };
const fitProjects = () => nextFrame(tabsJob);
function tryRow(nav: HTMLElement) {
  const more = nav.querySelector<HTMLElement>('.pj-more')!;
  const tabs = [...nav.querySelectorAll<HTMLElement>('.pj-tab:not(.pj-ghost)')];
  const over = () => nav.scrollWidth > nav.clientWidth + 1;
  const nm = (w: number) => nav.style.setProperty('--nm', w + 'px');
  tabs.forEach((t) => (t.hidden = false));
  more.hidden = true;
  nav.style.minWidth = '';
  nm(NM_MAX);
  if (!over()) return;
  let lo = NM_MIN, hi = NM_MAX;
  nm(lo);
  if (!over()) {
    while (hi - lo > 2) {
      const mid = (lo + hi) >> 1;
      nm(mid);
      if (over()) hi = mid;
      else lo = mid;
    }
    return nm(lo);
  }
  more.hidden = false;
  const folded: HTMLElement[] = [];
  for (let i = tabs.length - 1; i >= 0 && over(); i--) {
    if (tabs[i].classList.contains('on')) continue;
    tabs[i].hidden = true;
    folded.unshift(tabs[i]);
    paintMore(more, folded);
  }
  if (over()) nav.style.minWidth = nav.scrollWidth + 'px';
}
function paintMore(more: HTMLElement, folded: HTMLElement[]) {
  const sts = folded.map((t) => t.querySelector<HTMLElement>('.pj-n')!),
    st = sts.some((x) => x.dataset.st === 'asks') ? 'asks' : sts.some((x) => x.dataset.st === 'done') ? 'done' : '';
  const k = sts.filter((x) => x.dataset.st === st).reduce((a, x) => a + (parseInt(x.textContent!) || 0), 0);
  const had = !!more.querySelector('.pj-n');
  more.innerHTML = `${st ? `<span class="pj-n" data-st="${st}">${k > 9 ? '9+' : k}</span>` : ''}+${folded.length} ▾`;
  return had !== !!st;
}
const seenW = new WeakMap<Element, number>();
if (dock) {
  onSize([dock, ...dock.children], {
    name: 'projects.fit',
    read: (es) => {
      let refit = false;
      for (const e of es) {
        const w = e.borderBoxSize[0].inlineSize;
        if (seenW.get(e.target) !== w) refit = true;
        seenW.set(e.target, w);
      }
      return refit ? lookTabs() : null;
    },
    write: putTabs,
  });
  sortable($('#projects'), {
    item: '.pj-tab:not([hidden])',
    drop(shown) {
      const ids = [...shown, ...$('#projects').querySelectorAll('.pj-tab[hidden]')].map((t: HTMLElement) => t.dataset.pjsel!);
      const all = dockProjects().map((p) => p.id), out = all.filter((id) => !ids.includes(id));
      for (const id of out) ids.splice(Math.min(ids.length, all.indexOf(id)), 0, id);
      store.set('dockOrder', { ...store.get('dockOrder', {}), [S.wid]: ids });
      paintProjects();
    },
  });
  onPjHidden(paintProjects);
  onAgents(({ lineOnly }) => {
    if (!lineOnly) paintProjects();
  });
  $('#projects').addEventListener('click', (e: MouseEvent) => {
    const more = (e.target as Element).closest('.pj-more');
    if (!more) return;
    const b = more.getBoundingClientRect();
    const item = (t: HTMLElement) => `<button class="mi pj-mi" data-pj="${esc(t.dataset.pjsel)}" style="${esc(t.getAttribute('style'))}">${t.innerHTML}</button>`;
    const html = [...$('#projects').querySelectorAll('.pj-tab[hidden]')].map(item).join('');
    popMenu(b.left, b.top - 6, html, (btn) => page.switchLevel(btn.dataset.pj!), true);
  });
}
