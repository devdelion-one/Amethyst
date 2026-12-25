import { is, show as keyName, bound } from '../base/binds.ts';
import { agents, chatOfSession, endAgent, onAgents } from '../base/stream.ts';
import { record } from '../base/undo.ts';
import { amElse, amKey, chatTabOf, CHATS, inText, isChatTab, quietly, showErr, store, uid } from '../base/util.ts';
import { dragSplit } from '../base/split.ts';
import { esc } from '../base/text.ts';
import { crystalOf, groupOf, onCleared, titleOf } from '../base/agentlook.ts';
import { cacheFlip, cacheRow, doneInner, fileDrag, markFly, markMenu, markPick, renameAsk, renameItem } from '../base/agentrow.ts';
import { createChatList, hideDrag, listMenu, listPrefs, orchHas, rowListBands, rowListPick, showDrag } from '../app/chatlist.ts';
import { page } from '../base/page.ts';
import { queue } from '../base/queue.ts';
import { api, levelKey, S } from '../base/model.ts';
import { chatOn, onPref, pref, setPref } from '../base/prefs.ts';
import { offTell, tell } from '../base/notify.ts';
import { arrowIntoSub, bands, barMenu, ICONS, menuHead, menuQuery, miRow, popMenu, rowIcons } from '../base/controls.ts';
import { canFile, folderOf, foldersOn, onFolders } from '../base/folders.ts';
import { listOrder, moveItem, moveMenu, moveSub } from '../base/chatfolders.ts';
import type { Group } from '../base/chatfolders.ts';
import { HEAD_SEL, headMenu as chatHeadMenu, offBtn, paintHead, toolsSlot } from '../app/chathead.ts';
import { icon } from '../base/icon.ts';
import { gem, modeGem } from '../base/kinds.ts';
import { launchAgent } from '../base/agentmenu.ts';
import { place as putIn } from '../base/place.ts';
import type { Agent } from '../base/stream.ts';
import type { Tab } from '../base/types.ts';
import { dragSection, MIN_W, orchLive, orchOrder, listSides, placeFiles } from './layout.ts';
import { build, heir, insert, landHint, leaves, MAIN, MAX_PANES, remove, rename, sideAt, sideBox, validTree } from './ocsplit.ts';
import type { Tree, Side } from './ocsplit.ts';
import { draggingTab } from '../app/tabdrop.ts';
import { giveAway, tabById } from '../app/tabs.ts';

type View = { el: HTMLElement; draft?: () => string; focus(): void; land?: (wait?: number) => unknown; detach(): void; stop?: () => void; bar?: HTMLElement; home?: () => void; attach?: (rel: string) => unknown; find?: () => unknown; take?: (e: DragEvent) => unknown; key?: (e: KeyboardEvent) => unknown };
type More = { html: string; pick: (b: HTMLElement) => unknown };
type TermView = { el: HTMLElement; focus(): void; detach(): void };
type Earlier = { session: string; program?: string; title?: string; pid: string; draft?: string };
type Cells = { t: Tree; c: Record<string, string> };
export type Closed = { id: string; end: boolean; session: string; program: string; title: string; pid: string; draft: string; k: string; before: Cells; after: Cells };
type MakeChat = (tab: Tab, o: { saved: () => void; filesChanged: () => void; openFile: (path: string) => unknown; titled: (title: string | null) => void; openBeside: (s: Earlier) => unknown }) => View;
type MakeTerm = (agent: { id?: string | null; program?: string | null }, o: { started?: (id: string) => void; ended?: () => void }) => TermView;
type Head = {
  html: (a: Agent, info: string) => string;
  act: (b: HTMLElement, a: Agent | null, done: () => void, e?: MouseEvent) => unknown;
};
type Opts = {
  head: Head;
  makeChat: MakeChat;
  makeTerm: MakeTerm;
  filesChanged: () => void;
  openFile: (path: string) => unknown;
  claim: (a: Agent) => Promise<boolean>;
  moveOut: (a: Agent, btn: Element, done: () => void, more: More | null, beside?: HTMLElement | null) => unknown;
  mark: (session: string, n: number) => unknown;
  close: (a: Agent, sure?: boolean) => Promise<string | null>;
  verb: (a: Agent) => string;
  report: (a: Agent, at: HTMLElement) => unknown;
};

const GROUPS: [string, string][] = [['asks', 'Needs you'], ['working', 'Working'], ['done', 'Done']];
const slotOf = (a: Agent) => (groupOf(a) === 'idle' ? 'done' : groupOf(a));
const TERM_IC = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5 6.5 8 3 11.5M8 12h5"/></svg>';
export const termBtn = (on: boolean) => `<button class="oc-tb${on ? ' on' : ''}" data-oc-term aria-pressed="${on}" title="${on ? 'Terminal\nHides the terminal under the chat. It keeps running.' : 'Terminal\nOpens a terminal under the chat, in the project folder.'}" aria-label="terminal">${TERM_IC}</button>`;
const MIN_FILES = 280, MIN_TERM = 120, MIN_CHAT = 200, MIN_FILES_H = 150;
const BACK_IC = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="2"/><path d="M10.5 2.5v11M3.5 8h4.5M6 5.5 8.5 8 6 10.5"/></svg>';
const splitBtns = () =>
  offBtn(`<button data-oc-split="row" title="Split right&#10;Shows the next chat from the list to the right of this one." aria-label="split right">${ICONS.splitRow}</button>`, !!pref('orch:splitBtn'), 'split right') +
  offBtn(`<button data-oc-split="col" title="Split down&#10;Shows the next chat from the list below this one." aria-label="split down">${ICONS.splitCol}</button>`, !!pref('orch:splitDownBtn'), 'split down');
const backBtn = () => offBtn(`<button data-oc-back title="Back to the list&#10;Takes the chat out of the split. It keeps running in the list." aria-label="back to the list">${BACK_IC}</button>`, !!pref('orch:backBtn'), 'back to the list');
const OUT = /<button(?=[^>]*\bdata-dk-out\b)/;
const beforeX = (html: string, b: string) => (!b ? html : OUT.test(html) ? html.replace(OUT, b + '<button') : html + b);
type Panel = { over: (x: number, y: number) => boolean; drop: (a: Agent, x: number, y: number) => boolean; hide: () => void };
let dropper: (Panel & { live: () => boolean }) | null = null;
export const orchPanel = (): Panel | null => (dropper?.live() ? dropper : null);
export const folderBtn = (on: boolean) => `<button class="oc-fb${on ? ' on' : ''}" data-oc-folder aria-haspopup="menu" title="${on ? 'Move to folder\nIt is in one of your folders: pick another, or take it out.' : 'Move to folder\nPick one of your folders in the list, or make one. The chat keeps running.'}" aria-label="move to folder">${icon('folder')}</button>`;

rowIcons({ 'orch:term': () => TERM_IC, 'orch:termBtn': () => TERM_IC, 'orch:termX': () => ICONS.x, 'orch:folderBtn': () => icon('folder'), 'orch:closeBtn': () => ICONS.x, 'orch:splitBtn': () => ICONS.splitRow, 'orch:splitDownBtn': () => ICONS.splitCol, 'orch:backBtn': () => BACK_IC, 'orch:files': () => ICONS.explorer, 'orch:under': () => ICONS.splitCol, 'orch:list': () => modeGem('orch') });
listMenu('orch', '.oc-rail', 'orch', { only: ['orch:files', 'orch:under', 'orch:list'] });
let headMenu = false;

export function createOrch({ head, makeChat, makeTerm, filesChanged, openFile, claim, moveOut, mark, close, verb, report }: Opts) {
  const pid = S.pid, key = 'orch:' + levelKey() + amKey, termKey = 'orch:shell:' + levelKey() + amKey;
  let cur: string | null = store.get(key, null), view: { id: string; v: View } | null = null, grip: (() => void) | null = null;
  let fresh = false, term: TermView | null = null, badgeDrawn = '';
  let pass: string[] = [], marksWas = '', landing = false;
  if (!headMenu) {
    headMenu = true;
    barMenu('.oc-bar', 'ochead', { order: false, at: () => 'oc', make: chatHeadMenu });
  }

  const el = document.createElement('div');
  el.className = 'oc';
  el.hidden = true;
  el.innerHTML = `
    <aside class="oc-rail" data-edge-panel><div class="oc-list dk-list"></div></aside>
    <div class="oc-col"><div class="oc-main" data-edge-panel data-chat-host="oc" data-chat-drop><header class="dk-ch oc-bar" title="Header&#10;Drag to move the chat.&#10;&#10;Right-click to choose what shows in this header."></header><div class="oc-chat"></div><span class="dk-done oc-done" data-oc-seen role="button" hidden></span><div class="oc-tgrip" hidden title="Resize&#10;Drag to make the terminal taller or shorter."></div><div class="oc-term" hidden></div></div><div class="oc-fgrip" title="Resize&#10;Drag to make the files taller or shorter."></div></div>
    <div class="oc-grip" title="Resize&#10;Drag to make the chat wider or narrower."></div>
    <div class="oc-lgrip" data-side="l"></div>
    <div class="oc-lgrip" data-side="r"></div>`;
  const $ = (s: string) => el.querySelector<HTMLElement>(s)!;
  type Pane = { k: string; id: string; el: HTMLElement; bar: HTMLElement; chat: HTMLElement; badge: HTMLElement; badgeDrawn: string; v: View | null; rev?: Earlier };
  const splitKey = 'orch:split:' + levelKey() + amKey, panes = new Map<string, Pane>(), col = $('.oc-col');
  let tree: Tree = MAIN, restored = false, last: Closed | null = null, activePane = MAIN;
  const rail = $('.oc-rail'), list = $('.oc-list'), chat = $('.oc-chat'), badge = $('.oc-done'), bar = $('.oc-bar'), main = $('.oc-main'), tbox = $('.oc-term'), tgrip = $('.oc-tgrip');

  const mine = (a: Agent) => orchHas(a, pid);
  const waiting = () => queue([...agents.all.values()].filter(mine), pid);
  const noneHere = () => 'No chats in this Amethyst yet.';
  const tabKey = () => keyName(bound('windowKey')) || 'tab';

  function tabGroups(): Group[] {
    const by: Record<string, Agent[]> = { asks: [], working: [], done: [] };
    for (const a of agents.all.values()) {
      if (!mine(a)) continue;
      by[slotOf(a)]?.push(a);
    }
    by.asks.sort((x, y) => (x.at || 0) - (y.at || 0));
    for (const k of ['working', 'done']) by[k].sort((x, y) => (y.at || 0) - (x.at || 0));
    return GROUPS.map(([k, label]) => ({ k, label, list: by[k] }));
  }
  const rows = () => listOrder('orch', tabGroups());
  const noneLeft = () => ([...agents.all.values()].some((a) => mine(a) && folderOf('orch', a)) ? 'Every chat here is in a folded folder.' : noneHere());
  const lst = createChatList({
    list: 'orch',
    el: list,
    attr: 'data-oc',
    mine,
    cur: () => cur,
    also: () => [...panes.values()].map((p) => p.id),
    shown: () => !el.hidden,
    open: (id) => pick(id),
    close: (a, sure) => closeRow(a, sure),
    mark: (a, x, y) => markMenu(a, x, y, mark, paint),
    sub: (c, s) => page.activity(c, s),
    newChat: (b, p) => (p ? startHere(p) : page.addAgent(b, 'list')),
    none: () => esc(noneHere()),
  });

  function paint() {
    lst.paint();
    paintBar();
    paintDone();
    for (const p of panes.values()) paintPane(p);
  }

  function paintDoneEl(id: string | undefined, badgeEl: HTMLElement, prev: string) {
    const a = id ? agents.all.get(id) : null;
    const html = a && a.status === 'done' && pref('deck:doneBadge', 'oc') ? doneInner(a, 'data-oc-down') : '';
    badgeEl.hidden = !html;
    badgeEl.title = html ? 'Done\nThe agent has finished. Click to mark it read.\n\nAnswering in the box marks it read too.' : '';
    if (html === prev) return prev;
    badgeEl.innerHTML = html;
    return html;
  }

  function paintDone() {
    badgeDrawn = paintDoneEl(cur && view?.id === cur ? cur : undefined, badge, badgeDrawn);
  }

  function seen(id = view?.id) {
    if (!id || agents.all.get(id)?.status !== 'done') return;
    quietly(api('POST', '/api/agents/seen', { id }));
  }

  function paintBar() {
    const v = view?.v, a = view?.id ? agents.all.get(view.id) || null : null;
        const on = !!pref('orch:term');
    const tb = offBtn(termBtn(on), !!pref('orch:termBtn'), on ? 'hide the terminal under the chat' : 'terminal under the chat');
    const pk = a && canFile('orch', a) ? offBtn(folderBtn(!!folderOf('orch', a)), !!pref('orch:folderBtn'), 'move to folder') : '';
    const info = '<span class="oc-info"></span>';
    const sp = splitBtns(), bk = tree !== MAIN ? backBtn() : '';
    const html = a
      ? beforeX(head.html(a, info), bk) + pk + sp + tb
      : v
        ? `<span class="dk-id"><i class="dk-mark">${gem('ai')}</i><b class="dk-title">new chat</b></span><span class="oc-info"></span><span class="grow"></span>${toolsSlot('oc')}${sp}${tb}${bk}`
        : `<span class="grow"></span>${tb}`;
    main.style.setProperty('--gem-c', a ? crystalOf(a.id).color : '');
    bar.toggleAttribute('data-ask', a?.status === 'asks');
    paintHead(bar, html, { bar: v?.bar, menu: v?.el.querySelector('.ch-menu'), home: () => v?.home?.() });
  }

  function empty() {
    const n = [...agents.all.values()].filter(mine).length;
    chat.innerHTML = `<div class="oc-empty"><p>${n ? `Press <kbd>${esc(tabKey())}</kbd>: the top chat in the list opens here.` : esc(noneHere())}</p>${pref('orch:list') ? '<p class="dim">Click a chat in the list to show it.</p>' : ''}</div>`;
  }

  const cells = (): Cells => ({ t: tree, c: { [MAIN]: view?.id || cur || '', ...Object.fromEntries([...panes.values()].map((p) => [p.k, p.id])) } });
  const slotNow = (id: string) => paneWith(id)?.k || ((view?.id || cur) === id ? MAIN : '');

  function closed(a: Agent, end: boolean, step = true) {
    const id = a.id, k = slotNow(id), before = cells(), draft = (k === MAIN ? view?.v : paneWith(id)?.v)?.draft?.() || '';
    shut(a, end);
    if (!step || (!k && !end)) return;
    last = { id, end, session: a.session || '', program: a.program || '', title: titleOf(a), pid: a.pid || pid, draft, k, before, after: cells() };
    record('orchclose', `closed “${last.title}”`, last);
  }

  function shut(a: Agent, end: boolean) {
    const id = a.id, shown = cur === id || view?.id === id;
    if (end) {
      const v = view?.id === id && view.v.stop ? view.v : null;
      endAgent(id, { kind: 'agent', closed: a, quiet: true, stop: v && (() => (v.stop!(), (view = null))) });
    }
    pass = pass.filter((x) => x !== id);
    const xp = paneWith(id);
    if (xp) return dropPane(xp);
    if (!shown) return paint();
    if (tree !== MAIN) return back(MAIN);
    const listed = new Set(rows()), next = waiting().find((x) => x.id !== id && listed.has(x.id));
    letGo();
    cur = next?.id || null;
    if (cur) store.set(key, cur);
    else store.del(key);
    mount(true);
    if (!view) list.focus();
  }

  function letGo() {
    fresh = false;
    if (!view) return;
    view.v.detach();
    view = null;
  }

  const paneWith = (id: string) => [...panes.values()].find((p) => p.id === id) || null;
  const shownIds = () => new Set([...(view?.id ? [view.id] : cur ? [cur] : []), ...[...panes.values()].map((p) => p.id)]);
  const keyOf = (m: Element | null) => (!m ? null : m === main ? MAIN : (m as HTMLElement).dataset.ocPane && panes.has((m as HTMLElement).dataset.ocPane!) ? (m as HTMLElement).dataset.ocPane! : null);
  const barOf = (k: string) => (k === MAIN ? bar : panes.get(k)?.bar || bar);
  const paneView = (k: string) => (k === MAIN ? view?.v || null : panes.get(k)?.v || null);

  function setActivePane(k: string, focus = false) {
    activePane = k === MAIN || panes.has(k) ? k : MAIN;
    const multi = panes.size > 0;
    main.classList.toggle('sel', multi && activePane === MAIN);
    for (const p of panes.values()) p.el.classList.toggle('sel', multi && activePane === p.k);
    if (focus) {
      const v = paneView(activePane);
      if (v) v.focus();
      else if (activePane === MAIN) list.focus();
    }
  }

  function stepPane(d: number) {
    const order = leaves(tree);
    if (order.length < 2) return;
    const i = order.indexOf(activePane);
    const next = order[(i < 0 ? 0 : i + d + order.length) % order.length];
    setActivePane(next, true);
  }

  function saveSplit() {
    if (tree === MAIN) return store.del(splitKey);
    store.set(splitKey, { t: tree, c: Object.fromEntries([...panes.values()].map((p) => [p.k, p.id])) });
  }

  function layout() {
    const old = col.querySelector<HTMLElement>(':scope > .oc-sp');
    if (tree === MAIN) {
      main.style.flexGrow = '';
      if (main.parentElement !== col) col.prepend(main);
      old?.remove();
    } else {
      const node = build(tree, (k) => (k === MAIN ? main : panes.get(k)!.el), saveSplit);
      if (old) old.replaceWith(node);
      else col.prepend(node);
    }
    setActivePane(activePane);
    placeFiles();
  }

  function paintPane(p: Pane) {
    const a = agents.all.get(p.id);
    const pk = a && canFile('orch', a) ? offBtn(folderBtn(!!folderOf('orch', a)), !!pref('orch:folderBtn'), 'move to folder') : '';
    const html = a ? beforeX(head.html(a, '<span class="oc-info"></span>'), backBtn()) + pk + splitBtns() : '';
    p.el.style.setProperty('--gem-c', a ? crystalOf(a.id).color : '');
    p.bar.toggleAttribute('data-ask', a?.status === 'asks');
    const v = p.v;
    paintHead(p.bar, html, { bar: v?.bar, menu: v?.el.querySelector('.ch-menu'), home: () => v?.home?.() });
    p.badgeDrawn = paintDoneEl(v ? p.id : undefined, p.badge, p.badgeDrawn);
  }

  function mountPane(p: Pane) {
    const a = agents.all.get(p.id), r = !a && !p.id && p.rev;
    if (!a && !r) return paintPane(p);
    p.v?.detach();
    const tab: Tab = (a ? { id: 'orch-' + uid(), type: chatTabOf(a.program), path: null, chat: a.id, pid: a.pid || pid } : revTab(r as Earlier)) as Tab;
    const v = makeChat(tab, {
      saved: () => {
        if (p.v !== v || !tab.chat || tab.chat === p.id) return;
        p.id = tab.chat;
        if (r) whenIn(tab.chat, () => putIn(tab.chat as string, { in: 'orch' }));
        saveSplit();
        if (!el.hidden) paint();
      },
      filesChanged,
      openFile,
      titled() {},
      openBeside: beside,
    });
    p.v = v;
    p.chat.replaceChildren(v.el);
    paintPane(p);
  }

  function bindSeenKey(chatEl: HTMLElement, badgeEl: HTMLElement, idOf: () => string | undefined) {
    chatEl.addEventListener('keydown', (e) => {
      if (badgeEl.hidden || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      if (e.key !== 'Enter' && e.key.length !== 1) return;
      if (!(e.target as HTMLElement).closest('textarea, input, [contenteditable="true"]')) return;
      seen(idOf());
    });
  }

  function newPane(id: string, k = 'x' + uid(), rev?: Earlier): Pane {
    const pe = document.createElement('div');
    pe.className = 'oc-main oc-xp';
    pe.dataset.ocPane = k;
    pe.dataset.edgePanel = '';
    pe.dataset.chatHost = 'oc';
    pe.dataset.chatDrop = '';
    pe.innerHTML = `<header class="dk-ch oc-bar" title="Header&#10;Drag to move the chat.&#10;&#10;Right-click to choose what shows in this header."></header><div class="oc-chat"></div><span class="dk-done oc-done" data-oc-seen role="button" hidden></span>`;
    const p: Pane = { k, id, el: pe, bar: pe.querySelector<HTMLElement>('.oc-bar')!, chat: pe.querySelector<HTMLElement>('.oc-chat')!, badge: pe.querySelector<HTMLElement>('.oc-done')!, badgeDrawn: '', v: null, ...(rev ? { rev } : {}) };
    bindSeenKey(p.chat, p.badge, () => p.id);
    panes.set(k, p);
    mountPane(p);
    return p;
  }

  function dropPane(p: Pane) {
    p.v?.detach();
    p.v = null;
    panes.delete(p.k);
    p.el.remove();
    tree = remove(tree, p.k);
    if (activePane === p.k) activePane = MAIN;
    layout();
    saveSplit();
    if (!el.hidden) paint();
  }

  function full(at: Element) {
    if (leaves(tree).length < MAX_PANES) return false;
    tell(at, { title: `Up to ${MAX_PANES} chats show at once`, line: 'Take one back to the list first.', ms: 2500 });
    return true;
  }

  function splitAt(k: string, dir: 'row' | 'col', id?: string, before = false) {
    const at = barOf(k);
    if (full(at)) return;
    const shown = shownIds(), next = id || rows().find((x) => !shown.has(x) && mine(agents.all.get(x)!));
    if (!next) return tell(at, { title: 'Every chat in the list is already showing', line: 'Start a new chat to show another one.', ms: 2500 });
    const p = newPane(next);
    tree = insert(tree, k, p.k, dir, before);
    activePane = p.k;
    layout();
    saveSplit();
    paint();
    requestAnimationFrame(() => p.v?.focus());
  }

  function back(k: string) {
    if (k !== MAIN) {
      const p = panes.get(k);
      return p && dropPane(p);
    }
    const h = heir(tree, MAIN), p = h ? panes.get(h) : null;
    if (!p) return;
    p.v?.detach();
    p.v = null;
    panes.delete(p.k);
    p.el.remove();
    tree = rename(remove(tree, MAIN), p.k, MAIN);
    layout();
    saveSplit();
    pass = [];
    letGo();
    cur = p.id;
    store.set(key, cur);
    mount(true);
  }

  function swapIn(k: string, id: string, at: Element) {
    const p = k === MAIN ? null : panes.get(k);
    const here = p ? p.id : view?.id || cur;
    if (here === id) return;
    const other = paneWith(id), inMain = (view?.id || cur) === id;
    if (p) {
      if (other) {
        other.id = p.id;
        mountPane(other);
      } else if (inMain) {
        pass = [];
        letGo();
        cur = p.id;
        store.set(key, cur);
        mount(false);
      }
      p.id = id;
      mountPane(p);
    } else {
      if (other) {
        if (!here) return tell(at, { title: 'This chat is already showing', ms: 2000 });
        other.id = here;
        mountPane(other);
      }
      pick(id);
    }
    saveSplit();
    paint();
  }

  function placeChat(a: Agent, k: string, side: Side, at: Element) {
    if (side === 'mid') return swapIn(k, a.id, at);
    if (shownIds().has(a.id)) return tell(at, { title: 'This chat is already showing', line: 'Drop it on the middle of a chat to swap the two.', ms: 2500 });
    splitAt(k, side === 'left' || side === 'right' ? 'row' : 'col', a.id, side === 'left' || side === 'top');
  }

  function restore() {
    if (restored || !agents.loaded) return;
    restored = true;
    const s = store.get(splitKey, null) as { t?: unknown; c?: Record<string, string> } | null;
    if (!s || !validTree(s.t) || s.t === MAIN) return;
    let t: Tree = s.t;
    const seen = new Set(cur ? [cur] : []);
    for (const k of leaves(t)) {
      if (k === MAIN) continue;
      const id = s.c?.[k], a = id ? agents.all.get(id) : null;
      if (!a || !mine(a) || seen.has(a.id)) {
        t = remove(t, k);
        continue;
      }
      seen.add(a.id);
      newPane(a.id, k);
    }
    tree = t;
    layout();
    saveSplit();
  }

  const hint = landHint();
  const spot = (x: number, y: number) => {
    if (el.hidden) return null;
    const m = document.elementFromPoint(x, y)?.closest('.oc-main') || null, k = m && el.contains(m) ? keyOf(m) : null;
    if (!k) return null;
    const r = m!.getBoundingClientRect(), side = sideAt(r, x, y);
    return { k, m: m as HTMLElement, side, box: sideBox(r, side) };
  };
  const myDrop: Panel & { live: () => boolean } = {
    live: () => !el.hidden && el.isConnected,
    over(x, y) {
      const s = spot(x, y);
      if (!s) return hint.hide(), false;
      hint.show(s.box);
      return true;
    },
    drop(a, x, y) {
      hint.hide();
      const s = spot(x, y);
      if (!s) return false;
      placeChat(a, s.k, s.side, s.m);
      return true;
    },
    hide: () => hint.hide(),
  };
  dropper = myDrop;
  const tabChat = () => {
    const t = tabById(draggingTab());
    return t && isChatTab(t.type) && t.chat ? t : null;
  };
  el.addEventListener('dragover', (e) => {
    if (!tabChat()) return;
    const s = spot(e.clientX, e.clientY);
    if (!s) return hint.hide();
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer!.dropEffect = 'move';
    hint.show(s.box);
  }, true);
  el.addEventListener('dragleave', (e) => !el.contains(e.relatedTarget as Node | null) && hint.hide());
  document.addEventListener('dragend', () => hint.hide());
  el.addEventListener('drop', (e) => {
    const t = tabChat();
    if (!t) return;
    const s = spot(e.clientX, e.clientY);
    hint.hide();
    if (!s) return;
    e.preventDefault();
    e.stopPropagation();
    const a = agents.all.get(t.chat as string);
    if (!a) return tell(s.m, { title: 'This chat is still starting', line: 'Drop it here once it has started.', ms: 2000 });
    Promise.resolve(giveAway(t.id)).then(() => {
      putIn(a.id, { in: 'orch' });
      placeChat(a, s.k, s.side, s.m);
    }).catch(showErr);
  }, true);

  async function beside(s: Earlier) {
    const live = chatOfSession(s.session);
    if (live && (live.pid || '') === pid && amElse(live) && !(await claim(live))) return 'none';
    if (live && mine(live)) return pick(live.id);
    startHere(s.program, s);
    return 'left';
  }

  function whenIn(id: string, fn: () => unknown) {
    if (agents.all.has(id)) return void fn();
    const off = onAgents(() => agents.all.has(id) && (off(), fn()));
  }

  function follow(tab: Tab, v: View) {
    return () => {
      if (view?.v !== v) return;
      const id = tab.chat;
      if (!id) {
        if (view.id) {
          const old = view.id;
          view.id = '';
          if (cur === old) cur = null;
          if (!el.hidden) paint();
        }
        return;
      }
      if (view.id === id) return;
      const old = view.id;
      view.id = id;
      fresh = false;
      cur = id;
      store.set(key, id);
      if (old) pass = pass.map((x) => (x === old ? id : x));
      putIn(id, { in: 'orch' });
      whenIn(id, () => putIn(id, { in: 'orch' }));
      if (!el.hidden) paint();
    };
  }

  const put = (v: View, a: Agent | null | undefined) => (landing && v.land ? v.land(a?.ask ? 1500 : 0) : v.focus());
  function mount(focus: boolean) {
    const a = cur ? agents.all.get(cur) : null;
    if (view && view.id === cur) return focus && put(view.v, a);
    letGo();
    if (!a) {
      empty();
      return paint();
    }
    const tab: Tab = { id: 'orch-' + uid(), type: chatTabOf(a.program), path: null, chat: a.id, pid: a.pid || pid } as Tab;
    let saved = () => {};
    const v = makeChat(tab, { saved: () => saved(), filesChanged, openFile, titled() {}, openBeside: beside });
    saved = follow(tab, v);
    view = { id: a.id, v };
    chat.replaceChildren(v.el);
    paint();
    const ld = landing;
    if (focus) requestAnimationFrame(() => view?.v === v && (ld && v.land ? v.land(a.ask ? 1500 : 0) : v.focus()));
  }

  function reveal() {
    const r = list.querySelector<HTMLElement>('.oc-row.here');
    if (!r) return;
    if (r === list.querySelector('.oc-row')) list.scrollTop = 0;
    else r.scrollIntoView({ block: 'nearest' });
  }

  function go(id: string, focus = true) {
    const xp = paneWith(id);
    if (xp) return setActivePane(xp.k, focus);
    if (id !== cur || fresh) {
      cur = id;
      store.set(key, id);
    }
    setActivePane(MAIN);
    mount(focus);
    reveal();
  }

  const revTab = (r: Earlier) => ({ id: 'orch-' + uid(), type: chatTabOf(r.program), path: null, pid: r.pid || pid, resume: r.session || undefined, title: r.title, ...(r.draft ? { draft: r.draft } : {}) });

  function startHere(program: string | undefined, from?: Earlier) {
    letGo();
    cur = null;
    pass = [];
    fresh = true;
    const tab = (from ? revTab({ ...from, program }) : { id: 'orch-' + uid(), type: chatTabOf(program), path: null, pid }) as Tab;
    let saved = () => {};
    const v = makeChat(tab, {
      saved: () => saved(),
      filesChanged,
      openFile,
      titled() {},
      openBeside: beside,
    });
    saved = follow(tab, v);
    view = { id: '', v };
    chat.replaceChildren(v.el);
    if (tab.chat) saved();
    else paint();
    requestAnimationFrame(() => view?.v === v && v.focus());
  }

  const atTop = () => {
    const r = rail.getBoundingClientRect();
    return [r.left + 8, r.top + 8] as const;
  };
  function newAgent(x: number, y: number, program?: string, place = 'top'): unknown {
    if (program) return startHere(program);
    return launchAgent(place, x, y, startHere);
  }

  function pick(id: string, focus = true) {
    pass = [];
    return go(id, focus);
  }

  function step(d: number) {
    const all = rows();
    if (!all.length) return tell(list, { title: noneLeft().replace(/\.$/, ''), ms: 1500 });
    if (all.length === 1 && all[0] === cur && !fresh) return tell(list, { title: 'This is the only chat in this orchestration', ms: 1500 });
    if (fresh || !cur || !pass.includes(cur)) pass = all;
    for (let i = fresh || !cur ? (d > 0 ? 0 : pass.length - 1) : pass.indexOf(cur) + d; ; i += d) {
      if (i < 0 || i >= pass.length) {
        pass = rows();
        const ends = d > 0 ? pass : [...pass].reverse();
        const to = ends.find((id) => id !== cur) || ends[0];
        return to && land(to);
      }
      const a = agents.all.get(pass[i]);
      if (a && mine(a) && !paneWith(a.id)) return land(a.id);
    }
  }
  function land(id: string) {
    landing = true;
    try {
      go(id);
    } finally {
      landing = false;
    }
  }

  const termH = () => Math.max(MIN_TERM, Number(store.get('orch:termH', 240)) || 240);
  const tx = document.createElement('button');
  tx.className = 'oc-tx';
  tx.dataset.ocTermx = '';
  tx.title = 'Hide the terminal\nHides it; it keeps running.';
  tx.setAttribute('aria-label', 'hide the terminal');
  tx.innerHTML = ICONS.wx;
  tx.addEventListener('click', () => setPref('orch:term', false));
  function termShown() {
    tx.hidden = !pref('orch:termX');
    const want = !!pref('orch:term') && !el.hidden;
    tbox.hidden = tgrip.hidden = !want;
    if (!want) {
      term?.detach();
      term = null;
      tbox.replaceChildren();
      return;
    }
    tbox.style.height = termH() + 'px';
    if (term) return;
    const old: string | null = store.get(termKey, null), at = Date.now();
    let id = old;
    const t = makeTerm(old ? { id: old } : { program: 'shell' }, {
      started(nid: string) {
        id = nid;
        store.set(termKey, nid);
        putIn(nid, { in: 'orch' });
      },
      ended() {
        if (id && store.get(termKey, null) === id) store.del(termKey);
        if (term !== t || !old || id !== old || Date.now() - at > 3000) return;
        t.detach();
        term = null;
        termShown();
      },
    });
    term = t;
    tbox.replaceChildren(t.el, tx);
  }

  const onKey = (e: KeyboardEvent) => {
    if (el.hidden || !el.isConnected) return;
    if (is(e, 'newChatN')) {
      const c = CHATS[+e.key - 1];
      if (!c) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      if (!chatOn(c[0])) return offTell(list, c[1]);
      return newAgent(...atTop(), c[0]);
    }
    const grp = is(e, 'grpNext') ? 1 : is(e, 'grpPrev') ? -1 : 0;
    const cell = is(e, 'cellNext') ? 1 : is(e, 'cellPrev') ? -1 : 0;
    const paneDir = cell || (grp && !document.activeElement?.closest('#main') ? grp : 0);
    if (paneDir && leaves(tree).length > 1) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) stepPane(paneDir);
      return;
    }
    if (!is(e, 'windowKey')) return;
    const f = document.activeElement;
    if (f && f !== document.body && (!el.contains(f) || f.closest('.oc-term, .dk-ask, .cf-name'))) return;
    if (document.querySelector('.ch-sug:not([hidden]) [data-sug], .ch-pop[role=listbox]:not([hidden])')) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) step(e.shiftKey ? -1 : 1);
  };
  window.addEventListener('keydown', onKey, true);
  const chatKey = (e: KeyboardEvent) => {
    if (el.hidden || !el.isConnected || inText() || !paneView(activePane)?.key?.(e)) return;
    e.preventDefault();
  };
  document.addEventListener('keydown', chatKey);

  const closeRow = (a: Agent, sure = false) => close(a, sure).then((r) => (r === 'end' || r === 'left' ? closed(a, r === 'end') : !el.hidden && paint()));
  const liveOf = (d: Closed) => {
    const a = agents.all.get(d.id) || (d.session ? chatOfSession(d.session) : null);
    return a && mine(a) ? a : null;
  };

  function bring(d: Closed) {
    const a = liveOf(d);
    if (!a && !d.session && !d.draft) return false;
    if (a && shownIds().has(a.id)) return go(a.id), true;
    const rev: Earlier = { session: d.session, program: d.program, title: d.title, pid: d.pid, draft: d.draft };
    const same = JSON.stringify(cells()) === JSON.stringify(d.after);
    if (same && d.k && d.k !== MAIN) {
      const p = newPane(a ? a.id : '', d.k, a ? undefined : rev);
      tree = d.before.t;
      activePane = p.k;
      layout();
      saveSplit();
      paint();
      requestAnimationFrame(() => p.v?.focus());
      return true;
    }
    if (same && d.k === MAIN && d.before.t !== MAIN) {
      const h = Object.keys(d.before.c).find((k) => k !== MAIN && d.before.c[k] === d.after.c[MAIN]);
      if (h) {
        newPane(d.after.c[MAIN], h);
        tree = d.before.t;
        layout();
        saveSplit();
      }
    }
    if (a) pick(a.id);
    else startHere(d.program, rev);
    return true;
  }

  async function again(d: Closed) {
    const a = liveOf(d);
    if (!a || !shownIds().has(a.id)) return false;
    last = null;
    if (d.end) await closeRow(a, true);
    else closed(a, false);
    if (!last) return false;
    Object.assign(d, last);
    return true;
  }

  el.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (lst.dragged()) return;
    if (t.closest('.dk-ask')) return;
    if (lst.click(e)) return;
    const fb = t.closest<HTMLElement>('[data-oc-folder]');
    if (fb) {
      const k = keyOf(fb.closest('.oc-main'));
      const p = k && k !== MAIN ? panes.get(k) : null;
      const id = p ? p.id : view?.id;
      const a = id ? agents.all.get(id) : null;
      const b = p ? p.bar : bar;
      return a && canFile('orch', a) && moveMenu('orch', a, fb, fb.offsetWidth ? fb : b.querySelector<HTMLElement>('.ch-more') || b);
    }
    if (t.closest('[data-oc-seen]')) {
      const k = keyOf(t.closest('.oc-main'));
      const p = k && k !== MAIN ? panes.get(k) : null;
      if (t.closest('[data-oc-down]')) (p ? p.chat : chat).querySelector<HTMLElement>('.ch-jump')?.click();
      return seen(p ? p.id : view?.id);
    }
    const sb = t.closest<HTMLElement>('[data-oc-split], [data-oc-back]'), sk = sb && keyOf(sb.closest('.oc-main'));
    if (sb && sk) return sb.dataset.ocSplit ? splitAt(sk, sb.dataset.ocSplit === 'col' ? 'col' : 'row') : back(sk);
    const xp = keyOf(t.closest('.oc-main')), pp = xp && xp !== MAIN ? panes.get(xp) : null, xb = pp && t.closest<HTMLElement>(HEAD_SEL);
    if (pp && xb && (pp.bar.contains(xb) || (xb.closest('.ch-menu') && pp.chat.contains(xb)))) {
      const a = agents.all.get(pp.id) || null;
      return Promise.resolve(head.act(xb, a, paint, e)).then((r) => (a && (r === 'end' || r === 'left') ? closed(a, r === 'end') : !el.hidden && paint()));
    }
    const hb = t.closest<HTMLElement>(HEAD_SEL);
    if (hb && (bar.contains(hb) || (hb.closest('.ch-menu') && chat.contains(hb)))) {
      const a = view?.id ? agents.all.get(view.id) : null;
      return Promise.resolve(head.act(hb, a || null, paint, e)).then((r) => (a && (r === 'end' || r === 'left') ? closed(a, r === 'end') : !el.hidden && paint()));
    }
    if (t.closest('[data-oc-term]')) return setPref('orch:term', !pref('orch:term'));
  });

  rail.addEventListener('contextmenu', (e) => {
    if ((e.target as HTMLElement).closest('.dk-ask')) return;
    const r = (e.target as HTMLElement).closest<HTMLElement>('[data-oc]'), a = r ? agents.all.get(r.dataset.oc!) : null;
    if (!r || !a) return;
    e.preventDefault();
    rowMenu(a, r, e.clientX, e.clientY);
  });
  function rowMenu(a: Agent, r: HTMLElement, x: number, y: number, fly = '') {
    const chat = a.kind === 'chat', redraw = () => !el.hidden && paint();
    const top = menuHead(gem(chat ? 'ai' : 'term'), titleOf(a));
    const move = chat ? `<button class="mi" data-oc-mv data-sub aria-haspopup="menu" aria-expanded="false"><i class="tb-ic">${icon('move')}</i><span class="mi-n">${esc(verb(a))}</span><span class="pk-ar">›</span></button>` : '';
    const pk = !chat || !foldersOn('orch') ? '' : canFile('orch', a) ? moveItem('orch', a) : `<button class="mi" disabled title="Move to folder&#10;A chat can go into a folder once it has its first message."><i class="tb-ic">${icon('folder')}</i><span class="mi-n">move to folder</span></button>`;
    const rep = chat && a.status !== 'ended' ? miRow('data-oc-rp', ICONS.bell, a.report ? 'stop notifying me' : 'notify me', '', a.report ? "A notification each time this chat is ready, while you aren't looking at it. Click to stop it." : "A notification each time this chat is ready, while you aren't looking at it. Click to turn it on.") : '';
    const cw = cacheRow(a);
    const mk = chat && a.session && pref('marks:on') ? markFly(a, fly) : '';
    const group = (...g: string[]) => g.filter(Boolean).join('');
    const actions = [group(renameItem(a), move, pk), miRow('data-oc-x', icon('close'), 'close', '', 'Asks where to close it from.'), group(rep, cw, mk)].filter(Boolean).join('<div class="sep"></div>');
    popMenu(x, y, top + bands({ actions, ...(chat ? rowListBands('orch') : {}) }), (b) => {
      const d = b.dataset;
      if (rowListPick('orch', b)) return;
      if (d.fly) return rowMenu(a, r, x, y, fly === d.fly ? '' : d.fly);
      if ('rename' in d) return renameAsk(a);
      if (d.mk != null) return (mark(a.session!, markPick(a, +d.mk)), redraw());
      if ('ocMv' in d) return moveOut(a, r, redraw, null, b);
      if ('ocRp' in d) return report(a, r);
      if ('ocCw' in d) return void cacheFlip(a, r);
      if ('cfMv' in d) return moveSub('orch', a, b);
      if ('ocX' in d) return closeRow(a);
    });
    arrowIntoSub(menuQuery<HTMLElement>('[data-oc-mv]'), '.sub-fly .set-rows button:not(:disabled)');
  }
  bindSeenKey(chat, badge, () => view?.id);
  el.addEventListener('focusin', (e) => {
    const k = keyOf((e.target as Element | null)?.closest('.oc-main') || null);
    if (k) setActivePane(k);
  });
  el.addEventListener('pointerdown', (e) => {
    const k = keyOf((e.target as Element | null)?.closest('.oc-main') || null);
    if (k) setActivePane(k);
  }, true);

  rail.addEventListener('keydown', (e) => lst.key(e));
  const dropRow = (e: DragEvent) => {
    const r = (e.target as HTMLElement).closest?.<HTMLElement>('[data-oc]');
    return r && fileDrag(e, S.dragging) && agents.all.get(r.dataset.oc!)?.kind === 'chat' ? r : null;
  };
  const unlight = () => rail.querySelector('.oc-row.drop')?.classList.remove('drop');
  rail.addEventListener('dragover', (e) => {
    const r = dropRow(e);
    if (!r?.classList.contains('drop')) unlight();
    if (!r) return;
    e.preventDefault();
    r.classList.add('drop');
  });
  rail.addEventListener('dragleave', (e) => !rail.contains(e.relatedTarget as Node) && unlight());
  rail.addEventListener('drop', (e) => {
    unlight();
    const r = dropRow(e);
    if (!r) return;
    e.preventDefault();
    pick(r.dataset.oc!);
    view?.v.take?.(e);
  });

  el.addEventListener('pointerdown', (e: PointerEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest('button')) return;
    if (t.closest('.dk-ask, .dk-strip, input, textarea')) return;
    if (t.closest('[data-oc], .cf-h')) return;
    if (t === list || t.closest('.oc-list .dk-gh, .oc-list .dk-none')) return dragSection(e, 'list');
    if (t.closest('.oc-bar')) return dragSection(e, 'chat');
  });

  for (const g of el.querySelectorAll<HTMLElement>('.oc-grip')) g.addEventListener('pointerdown', (e: PointerEvent) => {
    if (e.button !== 0) return;
    const o = orchOrder(), left = o.indexOf('files') < o.indexOf('chat');
    const w0 = main.getBoundingClientRect().width, room = w0 + Math.max(0, (document.getElementById('main')?.getBoundingClientRect().width || 0) - MIN_FILES);
    const host = el.parentElement!;
    const lo = left ? w0 - room : MIN_W - w0, hi = left ? w0 - MIN_W : room - w0;
    grip = dragSplit(e, g, 'x', lo, hi, (delta) => {
      const w = Math.min(room, Math.max(MIN_W, Math.round(w0 + (left ? -delta : delta))));
      host.style.setProperty('--orch-w', w + 'px');
      store.set('orch:cw', w);
    }, () => { grip = null; });
  });

  const lgripTip = () => {
    for (const g of el.querySelectorAll<HTMLElement>('.oc-lgrip')) g.title = pref('orch:list') ? 'Hide the list\nDrag it all the way to the edge to hide the list.' : 'Show the list\nClick, or drag it, to show the list again.';
  };
  lgripTip();
  let lgripX = 0;
  for (const g of el.querySelectorAll<HTMLElement>('.oc-lgrip')) {
    g.addEventListener('click', (e) => {
      if (!pref('orch:list') && (!e.detail || Math.abs(e.clientX - lgripX) < 3)) setPref('orch:list', true);
    });
    g.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      lgripX = e.clientX;
      if (!pref('orch:list')) {
        const ls = listSides();
        const dir = ls.l && ls.r ? 'mid' : g.dataset.side === 'r' ? 'r' : 'l';
        grip = showDrag(e, g, dir, () => setPref('orch:list', true));
        return;
      }
      grip = hideDrag(e, rail, g, g.dataset.side === 'r', () => setPref('orch:list', false));
    });
  }

  tgrip.addEventListener('pointerdown', (e: PointerEvent) => {
    if (e.button !== 0) return;
    const h0 = tbox.getBoundingClientRect().height, max = Math.max(MIN_TERM, main.clientHeight - MIN_CHAT);
    dragSplit(e, tgrip, 'y', h0 - max, h0 - MIN_TERM, (delta) => {
      const h = Math.min(max, Math.max(MIN_TERM, Math.round(h0 - delta)));
      tbox.style.height = h + 'px';
      store.set('orch:termH', h);
    });
  });

  const fgrip = $('.oc-fgrip');
  fgrip.addEventListener('pointerdown', (e: PointerEvent) => {
    if (e.button !== 0) return;
    const files = document.getElementById('main');
    if (!files) return;
    const h0 = files.getBoundingClientRect().height, total = col.clientHeight - fgrip.offsetHeight;
    if (total <= 0) return;
    const app = document.getElementById('app')!;
    const maxH = total - Math.max(MIN_CHAT, parseFloat(getComputedStyle(main).minHeight) || 0);
    dragSplit(e, fgrip, 'y', h0 - maxH, h0 - MIN_FILES_H, (delta) => {
      const h = Math.min(maxH, Math.max(MIN_FILES_H, h0 - delta));
      const pct = Math.max(0.1, Math.min(0.9, h / total));
      app.style.setProperty('--oc-fh', (pct * 100).toFixed(2) + '%');
      store.set('orch:filesH', parseFloat((pct * 100).toFixed(2)) / 100 || 0.5);
    });
  });

  const unwatch = onAgents(() => {
    if (el.hidden) return;
    const gone = cur && view?.id === cur ? agents.all.get(cur) : null;
    if (gone && !mine(gone)) return closed(gone, false, false);
    restore();
    if (agents.loaded) for (const p of [...panes.values()]) {
      const a = agents.all.get(p.id);
      if (a && p.rev) delete p.rev;
      if (!a && p.rev) continue;
      if (!a || !mine(a)) dropPane(p);
      else if (!p.v) mountPane(p);
    }
    paint();
    if (!view && cur && agents.all.has(cur) && mine(agents.all.get(cur)!)) mount(false);
  });
  const unprefs = [
    onCleared(() => !el.hidden && paint()),
    onFolders(() => !el.hidden && paint()),
    ...[...listPrefs('orch'), 'orch:splitBtn', 'orch:splitDownBtn', 'orch:backBtn', 'orch:folderBtn', 'orch:files', 'orch:list', 'deck:doneBadge', 'agents:off', 'orch:termBtn', 'orch:closeBtn'].map((k) => onPref(k, () => !el.hidden && paint())),
    onPref('orch:list', () => !el.hidden && (lgripTip(), !view && chat.querySelector('.oc-empty') && empty())),
    onPref('orch:termX', () => !el.hidden && (tx.hidden = !pref('orch:termX'))),
    onPref('orch:term', () => {
      if (el.hidden) return;
      termShown();
      paint();
    }),
  ];

  function start() {
    lgripTip();
    restore();
    if (fresh && view && !view.id) {
      paint();
      return termShown();
    }
    if (!cur || !agents.all.has(cur) || !mine(agents.all.get(cur)!)) {
      cur = rows()[0] || (cur && agents.all.has(cur) ? null : cur);
    }
    const same = !!(view && view.id === cur);
    mount(false);
    if (same) paint();
    termShown();
  }

  return {
    el,
    show(on: boolean) {
      if (on === !el.hidden) return;
      el.hidden = !on;
      orchLive(el, on);
      placeFiles();
      if (!on) {
        grip?.();
        termShown();
        return;
      }
      delete bar.dataset.sig;
      badgeDrawn = '';
      for (const p of panes.values()) p.badgeDrawn = '';
      start();
      requestAnimationFrame(reveal);
    },
    focus: () => (paneView(activePane) ? paneView(activePane)!.focus() : list.focus()),
    refresh: () => !el.hidden && paint(),
    paintPins() {
      const k = JSON.stringify(S.marks);
      if (k === marksWas) return;
      marksWas = k;
      if (!el.hidden) paint();
    },
    open: (id: string) => pick(id),
    resume: (from: Earlier) => startHere(from.program, from),
    back: (d: Closed) => bring(d),
    again: (d: Closed) => again(d),
    newAgent: (x: number, y: number, _into?: number, place?: string, program?: string) => newAgent(x, y, program, place),
    attach: (rel: string) => paneView(activePane)?.attach?.(rel),
    detach() {
      grip?.();
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('keydown', chatKey);
      unwatch();
      unprefs.forEach((u) => u());
      letGo();
      for (const p of panes.values()) p.v?.detach();
      panes.clear();
      hint.hide();
      if (dropper === myDrop) dropper = null;
      term?.detach();
      term = null;
      lst.off();
      orchLive(el, false);
      placeFiles();
    },
  };
}
