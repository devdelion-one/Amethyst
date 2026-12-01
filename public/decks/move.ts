import { icon } from '../base/icon.ts';
import { ICONS, holdFocus, menuEl, menuQuery, placeSubAgain, popMenu, subMenu } from '../base/controls.ts';
import { api, levelKey, S } from '../base/model.ts';
import { page } from '../base/page.ts';
import { pref, setPref } from '../base/prefs.ts';
import { place } from '../base/place.ts';
import { AM, quietly, setSave, showErr, store, uid } from '../base/util.ts';
import { esc } from '../base/text.ts';
import { gem, modeGem } from '../base/kinds.ts';
import { crystalOf, titleOf } from '../base/agentlook.ts';
import { ORCH_TIP } from '../app/chathead.ts';
import type { Agent } from '../base/stream.ts';
import { many, renameSet, setColor, sets } from './sets.ts';
import type { SetEntry, SetLayout } from './sets.ts';

const gemStyle = (id: string) => (id ? ` style="--gem-c:${crystalOf(id).color}"` : '');
const setChip = (icon: string, i: number, word: string, kind: string, own = '') => `<span class="set-ic" style="--ly-c:${setColor(i, kind, own) || 'var(--text-dim)'}">${icon}</span><span class="set-n">${i + 1}</span>${word}`;
const newChip = (ic: string) => `<span class="set-ic" style="--ly-c:var(--text-dim)">${ic}</span><span class="set-n set-plus">${icon('plus')}</span>new set`;
function setsOfAm(kind: string, n: number, pid = S.pid): SetEntry[] {
  const s = store.get(`deck:sets:${kind}:${levelKey(S.wid, pid)}${n > 1 ? '@' + n : ''}`, {});
  return Array.isArray(s.list) && s.list.length ? s.list : [{ id: '' }];
}
export type MoveHow = { go: boolean; am: number; label: string; open: boolean; draft?: boolean };
type NewChat = { chats: Agent[]; pid: string };
type AmRow = { n: number; open: boolean };
type Accts = { accounts?: { id: string; email?: string; signedIn?: boolean }[]; ams?: Record<number, string> };
let amsSeen: AmRow[] = [], acctsSeen: Accts | null = null;
const acctOf = (n: number) => acctsSeen?.ams?.[n] || acctsSeen?.ams?.[1] || '';
const acctName = (n: number) => acctsSeen?.accounts?.find((x) => x.id === acctOf(n))?.email || 'another account';
const CHEV = '<svg class="ic mv-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5"/></svg>';
export async function moveAway(a: Agent, n: number, to: any, how: MoveHow, quiet = false) {
  const where = to?.orch ? { orch: true } : to?.ed != null ? { ed: String(to.ed) } : { set: to == null ? '+' : String(to) };
  try {
    await api('PUT', '/api/agent/owner', { id: a.id, to: n, place: where, go: how.go }, a.pid ?? S.pid);
  } catch (e) {
    if (!quiet) showErr(e);
    return false;
  }
  a.am = n;
  place(a.id, null);
  if (quiet) return true;
  if (how.go) window.amethyst?.openAmethyst?.(n);
  else setSave(`Moved to Amethyst ${n}, ${how.label}. ${how.open ? 'You stayed here; it keeps running there.' : `It's there when you open Amethyst ${n}.`}`);
  return true;
}
type SetsMenu = {
  kind: string;
  btn: Element;
  here?: string | null;
  pick: (to: any, how: MoveHow) => unknown;
  layouts?: SetLayout[] | null | false;
  who?: Agent | Agent[] | NewChat | null;
  orch?: boolean;
  more?: { html: string; pick: (b: HTMLElement) => unknown } | null;
  look?: { verb: string; eds: string[] } | null;
  beside?: HTMLElement | null;
};
export function setsMenu({ kind, btn, here = null, pick, layouts = null, who = null, orch = false, more = null, look = null, beside = null }: SetsMenu) {
  const nc = who && !Array.isArray(who) && 'chats' in who ? who : null;
  const group = Array.isArray(who) ? who : null, a = nc ? null : group ? group[0] || null : (who as Agent | null);
  const { list } = sets(kind), r = btn.getBoundingClientRect(), ic = gem(kind === 'chat' ? 'ai' : 'term'), pid = a?.pid ?? nc?.pid ?? S.pid, token = uid();
  const unfold = new Set([AM]);
  let ctrl = false, shift = false;
  const away = () => (!!a || !!nc) && kind === 'chat' && !!window.amethyst?.amethysts && amsSeen.some((x) => x.n !== AM);
  const all = () => away() && pref('deck:setAms');
  const go = () => pref(nc ? 'scratch:chatGo' : 'deck:moveGo') !== ctrl;
  const tagOf = (n: number) => (n === AM ? '' : ` data-am="${n}"`);
  const setRow = (x: SetEntry, j: number, n: number, used: boolean) => `<button class="mi" data-set="${esc(x.id)}"${tagOf(n)} data-lbl="${esc(x.label || `set ${j + 1}`)}"${used ? ' disabled' : ''}>${setChip(ic, j, `<span class="set-name">${esc(x.label || 'set')}</span>`, kind, x.color)}${used ? '<span class="d">in use</span>' : ''}</button>`;
  const edRow = (x: SetLayout, i: number, n: number, used: boolean) => `<button class="mi" data-ed="${esc(x.id)}"${tagOf(n)} data-lbl="editor set ${i + 1}"${used ? ' disabled' : ''}>${setChip(modeGem('editor'), i, 'set', 'editor', x.color)}${used ? '<span class="d">in use</span>' : ''}</button>`;
  const newRow = (k: string, n: number, chip: string) => `<button class="mi" data-${k}="${k === 'ed' ? 'new' : '+'}"${tagOf(n)} data-lbl="a new set">${chip}</button>`;
  const rowsOf = (n: number) => {
    const own = n === AM, ss = own ? list : setsOfAm(kind, n, pid), eds = own ? layouts || null : layouts ? page.editorsOf(n, pid) : null;
    let h = kind === 'chat' ? '' : ss.map((x, j) => (group && own && x.id === here ? '' : setRow(x, j, n, own && x.id === here))).join('') + newRow('set', n, newChip(ic));
    if (kind === 'chat') {
      if ((orch || nc) && own) h += `<button class="mi" data-orch data-lbl="Orchestration" title="${esc(ORCH_TIP)}"><i class="dk-mark">${gem('orch')}</i>Orchestration${orch ? '<span class="d">out of this tab</span>' : ''}</button>`;
      else if (!own && (a || nc) && !group) h += `<button class="mi" data-orch${tagOf(n)} data-lbl="orchestration" title="${esc(`Orchestration of Amethyst ${n}\nMoves the chat into that Amethyst's orchestration list. It leaves this Amethyst and keeps running.`)}"><i class="dk-mark">${gem('orch')}</i>orchestration</button>`;
    }
    if (eds) h += (h ? '<div class="sep"></div>' : '') + eds.map((x, i) => edRow(x, i, n, look ? own && look.eds.includes(x.id) : !nc && own && !!x.on && here == null)).join('') + newRow('ed', n, newChip(modeGem('editor')));
    return h;
  };
  const amTip = (x: AmRow) => {
    if (x.n === AM) return `Amethyst ${x.n}\nThe Amethyst you're in. Click to show or hide its sets.`;
    const other = a?.program === 'claude' && !!acctsSeen && acctOf(x.n) !== acctOf(AM);
    return `Amethyst ${x.n}\nClick to show or hide its sets in ${a?.project || 'this project'}.${x.open ? '' : " It's closed: with follow on, moving the chat there opens it."}${other ? `\n\nIt signs in as ${acctName(x.n)}: ${group ? 'each chat keeps' : 'the chat keeps'} running and uses that account from its next message.` : ''}`;
  };
  const chatRow = (x: Agent) => `<button class="mi" data-chat="${esc(x.id)}" data-lbl="${esc(crystalOf(x.id).code)}"><i class="dk-mark">${gem('ai')}</i>${agentLine(x)}<span class="d">${esc(x.status)}</span></button>`;
  const chatRows = () => (nc?.chats.length ? `<div class="sep"></div><div class="ml">a chat</div>${nc.chats.map(chatRow).join('')}` : '');
  const body = () => (nc ? '<div class="ml">a new chat in</div>' : '') + places() + chatRows() + (more?.html || '');
  const places = () => {
    if (!all()) return rowsOf(AM);
    const rows = [{ n: AM, open: true }, ...amsSeen.filter((x) => x.n !== AM).sort((x, y) => x.n - y.n)];
    return rows.map((x) => `<div class="mv-am${unfold.has(x.n) ? ' open' : ''}${x.open ? '' : ' closed'}"><button class="mi mv-row" data-unfold="${x.n}" aria-expanded="${unfold.has(x.n)}" title="${esc(amTip(x))}">${CHEV}<span class="mv-n">Amethyst ${x.n}</span>${x.n === AM ? '<span class="d">this one</span>' : x.open ? '' : '<span class="d">closed</span>'}</button><div class="mv-fold">${rowsOf(x.n)}</div></div>`).join('');
  };
  const tg = (k: string, on: boolean, svg: string, tip: string, keys = '') => `<button type="button" class="mv-tg${on ? ' on' : ''}" data-mv="${k}" aria-pressed="${on}" title="${esc(tip)}"${keys ? ` data-tip-keys="${esc(keys)}"` : ''}>${svg}</button>`;
  const it = group ? 'them' : 'it', nn = kind === 'chat' ? 'chat' : 'terminal', the = group ? `the ${nn}s` : `the ${nn}`;
  const goTip = () => (nc ? `Follow: ${go() ? 'on' : 'off'}\n${go() ? 'You go to the chat.' : 'The chat gets it and you stay here.'} Click to turn it ${go() ? 'off' : 'on'}.` : `Follow: ${go() ? 'on' : 'off'}\n${go() ? `You go with ${the} to where you move ${it}.` : `The ${nn}${group ? 's move' : ' moves'} and you stay here.`} Click to turn it ${go() ? 'off' : 'on'}.`);
  const toggles = () => tg('go', go(), ICONS.follow, goTip(), `=ctrl+click:on a ${nc ? 'row' : 'set'}: ${go() ? 'stay here' : 'follow'}, just once`) + (away() ? tg('ams', all(), ICONS.window, `Other Amethysts: ${all() ? 'shown' : 'hidden'}\nLists every Amethyst, to ${nc ? 'start the chat in' : `move ${group ? 'these chats' : 'this chat'} into`} one of their sets. Click to ${all() ? 'hide' : 'show'} them.`, '') : '');
  const ncTip = () => (shift ? "Put in a chat's box\nPuts it in the box of the chat you pick, unsent." : 'Send to a chat\nSends it to a new chat in the set you pick, or to one of the chats below.');
  const head = () => (nc ? `<div class="mh mv-h" title="${esc(ncTip())}" data-tip-keys="=shift+click:put it in the box, unsent;=ctrl+click:${go() ? 'stay here' : 'follow'}, just once"><i class="mh-ic">${gem('ai')}</i><span class="mh-n">${shift ? "put in a chat's box" : 'send to a chat'}</span><span class="h">${shift ? 'unsent' : go() ? 'and go there' : 'you stay here'}</span><span class="mv-tgs">${toggles()}</span></div>` : a ? `<div class="mh mv-h mv-bare"><span class="mv-tgs">${toggles()}</span></div>` : '');
  const html = `${head()}<div class="set-rows" data-mv-menu="${token}">${body()}</div>`;
  const onPick = (b: HTMLElement) => {
    const d = b.dataset;
    if (more && d.mk != null) return more.pick(b);
    if (d.set == null && d.ed == null && d.chat == null && d.orch == null) return;
    const n = d.am ? +d.am : AM, to = d.orch != null ? { orch: true } : d.chat ? { chat: d.chat } : d.ed ? { ed: d.ed } : d.set === '+' ? null : d.set;
    pick(to, { go: go(), am: n, label: d.lbl || 'a set', open: n === AM || !!amsSeen.find((x) => x.n === n)?.open, draft: shift });
  };
  if (beside) subMenu(beside, html, onPick);
  else popMenu(r.left, r.bottom + 4, html, onPick);
  const m = menuEl()!;
  const ours = () => !m.hidden && !!m.querySelector(`.set-rows[data-mv-menu="${token}"]`);
  const fit = () => {
    const rows = m.querySelector<HTMLElement>('.set-rows');
    if (!rows) return;
    rows.style.maxHeight = '';
    if (beside) return placeSubAgain();
    const h = m.getBoundingClientRect().height, room = innerHeight - 16;
    m.style.top = `${Math.max(8, Math.min(r.bottom + 4, innerHeight - 8 - h))}px`;
    if (h > room) rows.style.maxHeight = `${Math.max(0, rows.getBoundingClientRect().height - (h - room))}px`;
  };
  const repaint = () => {
    if (!ours()) return;
    const was = m.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    const sel = was && [...was.attributes].filter((x) => x.name.startsWith('data-')).map((x) => `[${x.name}="${CSS.escape(x.value)}"]`).join('');
    const hd = m.querySelector('.mv-h');
    if (nc && hd) hd.outerHTML = head();
    const tgs = m.querySelector('.mv-tgs'), rows = m.querySelector<HTMLElement>('.set-rows')!, top = rows.scrollTop;
    if (tgs) tgs.innerHTML = toggles();
    rows.innerHTML = body();
    rows.scrollTop = top;
    fit();
    if (sel && !m.contains(document.activeElement)) m.querySelector<HTMLElement>(sel)?.focus({ preventScroll: true });
  };
  const off = () => {
    m.removeEventListener('click', click, true);
    removeEventListener('keydown', key, true);
    removeEventListener('keyup', key, true);
  };
  function key(e: KeyboardEvent) {
    if (!ours()) return off();
    if (e.key === 'Shift' && nc) shift = e.type === 'keydown';
    else if (e.key === 'Control' || e.key === 'Meta') ctrl = e.type === 'keydown';
    else return;
    repaint();
  }
  function click(e: MouseEvent) {
    if (!ours()) return off();
    const t = e.target as HTMLElement, tgl = t.closest<HTMLElement>('[data-mv]'), fold = t.closest<HTMLElement>('[data-unfold]');
    ctrl = e.ctrlKey || e.metaKey;
    shift = !!nc && e.shiftKey;
    if (!tgl && !fold) return;
    e.stopPropagation();
    e.preventDefault();
    ctrl = shift = false;
    if (tgl) {
      const k = tgl.dataset.mv === 'go' ? (nc ? 'scratch:chatGo' : 'deck:moveGo') : 'deck:setAms';
      setPref(k, !pref(k));
    } else {
      const n = +fold!.dataset.unfold!;
      unfold.has(n) ? unfold.delete(n) : unfold.add(n);
    }
    repaint();
    holdFocus(() => m.querySelector<HTMLElement>(tgl ? `[data-mv="${tgl.dataset.mv}"]` : `[data-unfold="${fold!.dataset.unfold}"]`));
  }
  if (a || nc) {
    m.addEventListener('click', click, true);
    addEventListener('keydown', key, true);
    addEventListener('keyup', key, true);
    m.addEventListener('menuclose', off, { once: true });
    fit();
    window.amethyst?.amethysts?.().then((got: AmRow[]) => {
      amsSeen = (got || []).map((x) => ({ n: x.n, open: !!x.open }));
      repaint();
    }).catch(() => {});
    if (a?.program === 'claude') quietly(api('GET', '/api/agents/usage?age=3600000'), null).then((u: any) => u?.claude && ((acctsSeen = u.claude), repaint()));
  }
  const rows = menuQuery<HTMLElement>('.set-rows')!;
  let leave: (() => void) | null = null;
  const offField = (e: MouseEvent) => {
    if (!leave || (e.target as HTMLElement).closest('input')) return false;
    e.preventDefault();
    e.stopPropagation();
    leave();
    return true;
  };
  rows.addEventListener('click', offField, true);
  rows.addEventListener('contextmenu', (e) => {
    if (offField(e)) return;
    const row = (e.target as HTMLElement).closest('[data-set]') as HTMLElement;
    if (leave || !row || row.dataset.set === '+' || row.dataset.am || !many(kind)) return;
    e.preventDefault();
    const edit = document.createElement('div'), word = row.querySelector('.set-name')!, input = document.createElement('input');
    edit.className = 'mi set-edit';
    edit.innerHTML = row.innerHTML;
    input.value = word.textContent!;
    input.setAttribute('aria-label', 'name of the set');
    edit.querySelector('.set-name')!.replaceWith(input);
    rows.style.width = rows.offsetWidth + 'px';
    leave = () => {
      leave = null;
      rows.style.width = '';
      edit.replaceWith(row);
      row.focus();
    };
    input.addEventListener('keydown', (k) => {
      k.stopPropagation();
      if (k.key === 'Escape') leave!();
      if (k.key !== 'Enter') return;
      k.preventDefault();
      word.textContent = renameSet(kind, row.dataset.set!, input.value) || 'set';
      leave!();
    });
    row.replaceWith(edit);
    input.select();
  });
}
export const agentLine = (a: Agent) => `<span class="dk-code"${gemStyle(a.id)}>${crystalOf(a.id).code}</span><span class="m-tt">${esc(titleOf(a))}</span>`;
