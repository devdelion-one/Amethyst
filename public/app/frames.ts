import { filesChanged, setMark, togglePin } from './actions.ts';
import { markMenu } from '../base/agentrow.ts';
import { chatShown, createChat, lastChatId, lastNewChat, toChat, usedNew } from '../chat/chat.ts';
import { createTerm } from '../terminal/term.ts';
import { agents, chatOfSession } from '../base/stream.ts';
import { createText } from './textfile.ts';
import { createDiff } from '../editor/diff.ts';
import { openReview, reviewView } from '../editor/review.ts';
import { loadEdits } from '../base/edits.ts';
import { ask } from '../base/dialog.ts';
import { agentPin, atWs, edShown, mode, S, toEditor } from '../base/model.ts';
import { moveAway, setsMenu } from '../decks/move.ts';
import { takeHere, toOrch } from '../decks/sets.ts';
import { agentHead, HEAD_SEL, headClick, paintHead, toolsSlot } from './chathead.ts';
import type { HeadCan } from './chathead.ts';
import { is } from '../base/binds.ts';
import { crystalOf, titleOf } from '../base/agentlook.ts';
import { page } from '../base/page.ts';
import { tell } from '../base/notify.ts';
import { chatsOn, pref, PREFS, setPref } from '../base/prefs.ts';
import { pinOf } from '../base/agentmenu.ts';
import { AM, baseName, chatTabOf, isChatTab, setSave } from '../base/util.ts';
import { gem } from '../base/kinds.ts';
import { heldElsewhere, POP } from '../base/windows.ts';
import { activate, activeGroup, addEditor, allEds, allTabs, chats, closeTab, closeTabAsking, commit, diffs, editors, eds, findTab, giveAway, goLineOf, group, groupById, groupOf, groups, lastEd, openExternal, openInTab, orchOn, panes, placeBeside, put, putAway, reviews, save, showEditor, shown, tab, tabById, targetGroup, terms, textTabs, use, W } from './tabs.ts';
import type { Agent } from '../base/stream.ts';
import type { FileDiff, Tab, TabGroup, TabNode, TabSplit } from '../base/types.ts';

export function textOf(t: Tab) {
  let x = textTabs.get(t.id);
  const file = t.abs ?? t.path;
  if (!x || x.path !== file) {
    x?.stop();
    textTabs.set(t.id, (x = Object.assign(createText(t), { path: file })));
  }
  if (t.abs) x.moveBtn();
  else x.seen(S.thoughts.get(t.path!));
  return x;
}

async function openBeside({ session, program, title }: { session: string; program?: string; title?: string }) {
  const a = chatOfSession(session);
  if (a) {
    if (!(await takeHere(a))) return 'none';
    if (inTab(a)) return void openAgent(a);
    page.showAgent(a);
    return 'left';
  }
  let to = pref('chat:beside');
  if (!to) {
    to = await ask({ title: 'Open it in a new group or a tab?', text: 'Amethyst keeps your answer; you can change it in settings.', choices: PREFS['chat:beside'].choices!.slice(1).map(([value, label]) => ({ label: value === 'tab' ? 'tab (recommended)' : label, value })) });
    if (!to) return 'none';
    setPref('chat:beside', to);
  }
  put(to === 'group' ? placeBeside(activeGroup(), group([]), 'right') : activeGroup(), { ...tab(chatTabOf(program)), resume: session, title: title || null });
  await commit();
}

export function chatOf(t: Tab) {
  let c = chats.get(t.id);
  if (c) return c;
  chats.set(
    t.id,
    (c = createChat(t, {
      saved: save,
      filesChanged,
      openFile: (path) => openInTab(path, { beside: true }),
      openDiff: (d) => openDiff(d, true),
      openBeside,
      beside: () => edShown(),
      titled: (title) => {
        t.title = title || null;
        save();
        page.render();
      },
    })),
  );
  c.frame = null;
  return c;
}
export function frameOf(t: Tab) {
  const c = chatOf(t);
  if (!c.frame) {
    const f = (c.frame = document.createElement('div'));
    f.className = 'dk-cell ed-cell';
    f.dataset.chatHost = 'win';
    f.dataset.chatDrop = '';
    f.innerHTML = '<header class="dk-ch"></header><div class="dk-body"></div>';
    f.lastElementChild!.append(c.el);
    f.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>(HEAD_SEL);
      if (!b || !f.contains(b)) return;
      headClick(b, {
        agent: () => agents.all.get(t.chat as string),
        out: (_, sure) => closeTabAsking([t.id], sure),
        bench: () => agents.all.has(t.chat as string) && giveAway(t.id),
        orch: (at) => tabToOrch(t, at),
        set: (at) => chatToSet(t, at),
        pin: (a) => togglePin(agentPin(a, titleOf(a))),
        mark: (a, x, y) => markMenu(a, x, y, setMark),
      }, e);
    });
  }
  frameHead(t, c);
  return c.frame;
}
const toOrchHere = () => !atWs() && !orchOn();
const tabCan = (): HeadCan => ({ mark: !atWs(), pin: !atWs(), set: !atWs(), bench: atWs(), orch: toOrchHere(), where: 'tab' });
function tabToOrch(t: Tab, at?: Element | null) {
  const id = t.chat as string;
  if (!agents.all.has(id)) return tell(at || document.body, { title: 'This chat is still starting', line: 'Send it to Orchestration once it has started.', ms: 1500 });
  if (!toOrchHere()) return tell(at || document.body, { title: 'Already in Orchestration', line: "This tab is in Orchestration's own Editor.", ms: 1500 });
  return Promise.resolve(giveAway(t.id)).then(() => {
    toOrch([id]);
    page.render();
  });
}
document.addEventListener('keydown', (e) => {
  const key = is(e, 'benchKey') ? 'bench' : is(e, 'orchKey') ? 'orch' : '';
  if (!key) return;
  const cell = (document.activeElement as HTMLElement | null)?.closest?.('.ed-cell'), hit = cell && [...chats].find(([, c]) => c.frame === cell);
  if (!hit) return;
  const t = tabById(hit[0]);
  if (key === 'orch' && (!t || !toOrchHere())) return;
  e.preventDefault();
  if (e.repeat || !t) return;
  if (atWs()) giveAway(hit[0]);
  else tabToOrch(t, cell);
});
export function frameHead(t: Tab | undefined, c: any) {
  if (!t) return;
  const a = agents.all.get(t.chat as string), f = c.frame, hd = f.firstElementChild;
  const h = a
    ? agentHead(a, tabCan())
    : `<i class="dk-mark">${gem('ai')}</i><b class="dk-title">new chat</b><span class="grow"></span>${toolsSlot()}${pref('deck:closeBtn') ? '<button data-dk-out aria-label="close">×</button>' : ''}`;
  if (a) f.style.setProperty('--gem-c', crystalOf(a.id).color);
  hd.toggleAttribute('data-ask', a?.status === 'asks');
  paintHead(hd, h, { bar: c.bar, menu: c.el.querySelector('.ch-menu'), home: () => c.home() });
}

function chatToSet(t: Tab, btn: HTMLElement) {
  const id = t.chat!;
  if (!agents.all.has(id)) return setSave('this chat is still starting');
  setsMenu('chat', btn, null, async (set: any, how) => {
    if (!tabById(t.id) || t.chat !== id) return;
    if (set?.orch && how.am === AM) return tabToOrch(t, btn);
    const a = agents.all.get(id);
    if (!a || (how.am !== AM && !(await moveAway(a, how.am, set, how)))) return;
    await giveAway(t.id);
    if (how.am !== AM) return;
    if (set?.ed) return openAgent(a, set.ed, how.go);
    tabToOrch(t, btn);
  }, editors(), agents.all.get(id), toOrchHere());
}

export function openReviewTab(chat: string, path?: string | null) {
  if (!W || !chat) return;
  if (!edShown()) toEditor();
  if (mode() === 'orch' && !pref('orch:files')) setPref('orch:files', true);
  const hit = findTab((t) => t.type === 'review' && t.rev === chat && reviews.has(t.id));
  if (hit) {
    const r = activate(hit.g, hit.t);
    if (path) reviews.get(hit.t.id)?.show(path);
    return r;
  }
  const t = { ...tab('review'), rev: chat, title: `Review · ${agents.all.get(chat)?.title || 'chat'}` };
  const v = reviewView(chat, { docked: true, dock: () => (closeTab(t.id), openReview(chat)) });
  reviews.set(t.id, v);
  put(findTab((x) => x.type === 'review')?.g || targetGroup(true), t);
  if (path) v.show(path);
  return commit();
}
export function showReview(chat: string, path?: string | null) {
  if (!chat) return;
  if (!POP && edShown() && W) return void openReviewTab(chat, path);
  openReview(chat, path);
}
export async function openReviewFile(chat: string, abs: string, line = 1, from?: Element | null) {
  if (!W) return;
  await loadEdits(chat);
  if (from && !edShown()) return;
  const src = from ? grpOf(null, from) : null;
  if (!src && !edShown()) toEditor();
  await openExternal(abs, src ? { into: () => rightOf(src) } : {});
  goLineOf(abs, line);
}
function rightOf(src: TabGroup) {
  const box = (g: TabGroup) => document.querySelector(`.grp[data-g="${g.g}"]`)?.getBoundingClientRect();
  const r = box(src);
  const near = r
    ? groups()
        .flatMap((g) => {
          const c = g !== src && box(g);
          const over = c ? Math.min(c.bottom, r.bottom) - Math.max(c.top, r.top) : 0;
          return c && c.left >= r.right - 4 && over > 0 ? [{ g, gap: c.left - r.right, over }] : [];
        })
        .sort((a, b) => a.gap - b.gap || b.over - a.over)[0]
    : null;
  return near?.g || splitRight(src);
}
function parentIn(n: TabNode, k: TabNode): TabSplit | null {
  if (n.g || !n.kids) return null;
  const s = n as TabSplit;
  return s.kids.includes(k) ? s : s.kids.reduce<TabSplit | null>((f, x) => f || parentIn(x, k), null);
}
function splitRight(src: TabGroup) {
  const p0 = parentIn(W!.root, src), i = p0 && p0.split === 'row' ? p0.kids.indexOf(src) : -1;
  const host = i >= 0 ? document.querySelector(`.spl[data-s="${p0!.id}"]`) : null;
  const els = host ? [...host.children].filter((e) => !e.classList.contains('gut')) : [];
  const gut = host?.querySelector(':scope > .gut')?.getBoundingClientRect().width || 0;
  const w = p0 && els.length === p0.kids.length ? els.map((e) => e.getBoundingClientRect().width) : null;
  const ng = placeBeside(src, group([]), 'right');
  const p = parentIn(W!.root, ng);
  if (w && w.every((x) => x > 0) && p && p.kids.length === w.length + 1) {
    const half = Math.max(1, (w[i] - gut) / 2);
    p.sizes = [...w.slice(0, i), half, half, ...w.slice(i + 1)];
  }
  return ng;
}
export function openPane(key: string, title: string, make: (close: () => void) => { el: HTMLElement; stop?: () => void }) {
  if (!W) return;
  if (!edShown()) toEditor();
  const hit = findTab((t) => t.type === 'pane' && t.pane === key && panes.has(t.id));
  if (hit) return activate(hit.g, hit.t);
  const t = { ...tab('pane'), pane: key, title };
  panes.set(t.id, make(() => closeTab(t.id)));
  put(findTab((x) => x.type === 'pane')?.g || targetGroup(true), t);
  return commit();
}

export function openDiff(d: FileDiff, beside = false) {
  if (!W) return;
  if (!edShown()) toEditor();
  const same = (x: FileDiff) => x.path === d.path && x.oldText === d.oldText && x.newText === d.newText;
  const hit = findTab((t) => t.type === 'diff' && diffs.has(t.id) && same(diffs.get(t.id).data));
  if (hit) return activate(hit.g, hit.t);
  const t = { ...tab('diff'), title: `${baseName(d.path)} · diff` };
  diffs.set(t.id, { data: d, el: createDiff(d, { openFile: (rel) => openInTab(rel, { beside: true }) }) });
  put(findTab((x) => x.type === 'diff')?.g || targetGroup(beside), t);
  return commit();
}

export function projectChats() {
  const last = lastChatId();
  return [...agents.all.values()].filter((a) => a.kind === 'chat' && a.status !== 'ended' && a.pid === S.pid).sort((a, b) => ((b.id === last) as unknown as number) - ((a.id === last) as unknown as number) || (b.at || 0) - (a.at || 0));
}
type ChatRef = { id: string; title: string; code?: string };
const refOf = (a: Agent): ChatRef => ({ id: a.id, title: titleOf(a), code: crystalOf(a.id).code });
export function lastChat(): ChatRef | null {
  const id = lastChatId(), a = id ? agents.all.get(id) : null;
  if (a && a.pid === S.pid && a.status !== 'ended') return refOf(a);
  return lastNewChat() ? { id: lastNewChat()!, title: 'the new chat' } : null;
}
function liveChat(g: TabGroup) {
  const t = shown(g);
  if (!t || !isChatTab(t.type) || !chats.get(t.id)) return null;
  const a = t.chat ? agents.all.get(t.chat) : null;
  return !t.chat || (a && a.status !== 'ended') ? t : null;
}
function besideChat(src: TabGroup): { g: TabGroup | null; key: string; ref: ChatRef } | null {
  const all = groups(), i = all.indexOf(src), last = lastChatId(), fresh = lastNewChat();
  const far = (j: number) => (j > i ? j - i : all.length + i - j);
  const hits = all.flatMap((g, j) => {
    const t = g !== src && liveChat(g);
    return t ? [{ g, t, rank: (t.chat ? t.chat === last : t.id === fresh) ? 0 : far(j) }] : [];
  });
  const h = hits.sort((x, y) => x.rank - y.rank)[0];
  if (h) return { g: h.g, key: h.t.chat || h.t.id, ref: refOfTab(h.t) };
  const l = lastChat();
  return l && chatShown(l.id) ? { g: null, key: l.id, ref: l } : null;
}
const refOfTab = (t: Tab): ChatRef => (t.chat && agents.all.get(t.chat) ? refOf(agents.all.get(t.chat)!) : { id: t.id, title: 'the new chat' });
const grpOf = (bt: Tab | null, from?: Element | null) => (W && (groupById(from?.closest<HTMLElement>('.grp[data-g]')?.dataset.g || null) || (bt && groupOf(bt.id)))) || null;
export function chatsFor(from?: Element | null) {
  const src = grpOf(null, from), to = src ? besideChat(src)?.ref || null : lastChat();
  return { to, beside: !!src, all: projectChats().filter((a) => a.id !== to?.id).map(refOf) };
}
export async function toPickedChat(bt: Tab | null, item: any, to?: string | null, from?: Element | null) {
  const want = to?.startsWith('new:') ? to.slice(4) : '';
  if (want) to = 'new';
  const src = grpOf(bt, from);
  if (to === 'beside' && !src) to = undefined;
  const near = src && (to === 'beside' || to === 'new') ? besideChat(src) : null;
  if (near && to === 'beside') {
    await toChat(near.key, item);
    return near.ref.title;
  }
  const id = to || lastChatId(), a = to !== 'new' && to !== 'beside' && id ? agents.all.get(id) : null;
  if (a && a.pid === S.pid) {
    await toChat(a.id, item);
    const hit = findTab(tabIts(a));
    if (hit && hit.g !== (bt && groupOf(bt.id)) && hit.g.on !== hit.t.id) await activate(hit.g, hit.t);
    return titleOf(a);
  }
  const fresh = !to && lastNewChat();
  if (fresh) {
    await toChat(fresh, item);
    return 'the new chat';
  }
  const nt = tab(chatTabOf(want || pinOf('tochat') || chatsOn()[0][0]));
  await toChat(nt.id, item);
  if (src) {
    put(near?.g || placeBeside(src, group([]), 'right'), nt);
    use(src);
  } else put(activeGroup(), nt);
  await commit();
  usedNew(nt.id);
  return 'a new chat';
}
export const pickToChat = (pick: { label: string; title: string; text: string }) => toPickedChat(null, { pick });
export const refToChat = (quote: { text: string; from?: string }, to?: string | null, from?: Element | null) => toPickedChat(null, { quote }, to, from);
export function termOf(t: Tab) {
  let x = terms.get(t.id);
  if (!x)
    terms.set(
      t.id,
      (x = createTerm(t.term ? { id: t.term } : { program: 'shell' }, {
        started: (id, name) => {
          t.term = id;
          t.title ||= name;
          save();
          page.render();
        },
      })),
    );
  return x;
}

export const agentTab = (a: Agent) => {
  const type = a.kind === 'term' ? 'term' : chatTabOf(a.program);
  return { ...tab(type), [type === 'term' ? 'term' : 'chat']: a.id, title: a.title || (type === 'term' ? a.program : null) };
};
export async function openAgent(a: Agent, ed?: string, go = true) {
  if (!W) return;
  const t = agentTab(a);
  if (!go) return inTab(a) ? undefined : putAway(ed ?? W.id, t);
  if (ed === '') ed = lastEd();
  if (ed) await (ed === 'new' ? addEditor() : showEditor(ed));
  if (inTab(a)) return goToAgent(a);
  put(activeGroup(), t);
  return commit();
}
export const tabIts = (a: Agent) => (t: Tab) => (a.kind === 'term' ? t.type === 'term' : t.type === chatTabOf(a.program)) && (t.chat === a.id || t.term === a.id);
export const heldAnywhere = (a: Agent) => inTab(a) || heldElsewhere(a.id);
export const inTab = (a: Agent) => !!(W && (findTab(tabIts(a)) || allEds().some((e) => allTabs(e.root).some(tabIts(a)))));
function goToAgent(a: Agent): unknown {
  const its = tabIts(a), hit = findTab(its);
  if (hit) return activate(hit.g, hit.t);
  const there = eds.find((e) => e !== W && allTabs(e.root).some(its));
  if (there) return showEditor(there.id).then(() => W === there && goToAgent(a));
}
