import { refText } from './chattext.ts';
import { copy } from './chips.ts';
import { icon } from './icon.ts';
import { band, hideMenu, ICONS, popMenu, rowIcons } from './controls.ts';
import { EDIT_ICONS, editRows } from './editmenu.ts';
import { nearCaret } from './lift.ts';
import { page } from './page.ts';
import { onPref, pref, PREFS, setPref } from './prefs.ts';
import { agentMenu, launchAgent } from './agentmenu.ts';
import { setSave, showErr } from './util.ts';
import { esc } from './text.ts';

type Sel = { text: string; from: string };
interface SelSrc {
  el?: Element;
  joins?: boolean;
  get(): Sel | null;
  at(): { x: number; y: number; top: number };
  clear(): unknown;
}

rowIcons({ 'quote:on': () => icon('compose'), 'tochat:on': () => ICONS.toChat, 'tochat:pick': () => ICONS.chevDown });

let sbar: HTMLDivElement | null = null, scur: SelSrc | null = null;
export const selBarHtml = (add = '') => `<button type="button" data-add>${add}</button><button type="button" class="sb-to" data-to aria-haspopup="menu">▾</button><button type="button" class="sb-copy" data-copy>${icon('copy')}</button>`;
function smake() {
  sbar = document.createElement('div');
  sbar.id = 'sel-bar';
  sbar.hidden = true;
  sbar.innerHTML = selBarHtml();
  sbar.addEventListener('mousedown', (e) => e.preventDefault());
  sbar.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button'), v = scur?.get();
    if (!b || !v) return selHide();
    if (b.matches('[data-copy]')) return copy(refText(v.from, v.text), b);
    if (b.matches('[data-to]')) return pickChat(b, scur!, v);
    toNew(b, scur!, v, 'beside');
  });
  sbar.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    hideMenu(e.clientX, e.clientY, 'quote');
  });
  document.body.append(sbar);
  onPref('tochat:on', () => pref('tochat:on') || selHide());
  onPref('tochat:pick', () => sbar && !sbar.hidden && label());
  addEventListener('scroll', () => scur && selPlace(), true);
}
type ChatRef = { id: string; title: string; code?: string };
const withFile = () => pref('tochat:place') === 'with';
const placeRows = () =>
  band('a new chat opens') +
  ((PREFS['tochat:place'].choices || []) as [string, string, string][]).map(([v, label, tip]) => `<button class="mi pick${pref('tochat:place') === v ? ' on' : ''}" data-place="${esc(v)}" title="${esc(`${label}\n${tip}`)}"><span class="mi-n">${esc(label.toLowerCase())}</span></button>`).join('');
const named = (c: ChatRef) => (c.code ? `${c.code}: ${c.title}` : c.title);
function addTip(src: SelSrc | null) {
  const f = page.chatsFor?.(src?.el);
  if (!f) return 'Add to chat\nAdds the selected text to the chat you used last.';
  const to = (c: ChatRef) => (c.code ? `${c.code} “${c.title}”` : `“${c.title}”`);
  if (f.to) return `Add to chat\nAdds the selected text to ${to(f.to)}, ${f.beside ? 'the chat beside this file' : 'the chat used last'}.`;
  if (!f.beside) return 'Add to chat\nStarts a new chat with the selected text.';
  return withFile() ? 'Add to chat\nOpens a chat as a tab right after this file, with the selected text.' : 'Add to chat\nOpens a chat beside this file with the selected text.';
}
function label() {
  const add = sbar!.querySelector<HTMLElement>('[data-add]')!, to = sbar!.querySelector<HTMLElement>('[data-to]')!, cp = sbar!.querySelector<HTMLElement>('[data-copy]')!;
  add.hidden = !page.toChat;
  to.hidden = add.hidden || !page.chatsFor || !pref('tochat:pick');
  add.textContent = '＋ add to chat';
  add.title = addTip(scur);
  to.setAttribute('aria-label', 'pick the chat');
  cp.title = "Copy\nCopies the selected text with the file and lines it is from, to paste into a chat.\n\nRight-click to choose this bar's buttons.";
  cp.setAttribute('aria-label', 'copy');
}
function pickChat(btn: HTMLElement, src: SelSrc, v: Sel) {
  const { to, beside, all } = page.chatsFor(src.el), r = btn.getBoundingClientRect();
  const row = (k: string, name: string, d = '') => `<button class="mi" data-to="${esc(k)}">${esc(name)}${d ? `<span class="d">${esc(d)}</span>` : ''}</button>`;
  const first = to ? row(beside ? 'beside' : '', named(to), beside ? 'beside this file' : 'used last') : '';
  const html = '<div class="ml">add the selected text to</div>' + first + all.map((c) => row(c.id, named(c))).join('') + row('new', 'a new chat', !beside ? '' : withFile() ? 'with this file' : to ? 'a tab beside this file' : 'beside this file') + (beside ? placeRows() : '');
  popMenu(r.left, r.bottom + 4, html, (b) => (b.dataset.place ? setPref('tochat:place', b.dataset.place) : toNew(btn, src, v, b.dataset.to!)), false, (b, e) => {
    if (b.dataset.to === 'new') agentMenu(e.clientX, e.clientY, (k) => addSel(src, v, 'new:' + k), '', 'chat:', false, { place: 'tochat' });
  });
}
function toNew(btn: HTMLElement, src: SelSrc, v: Sel, to: string) {
  if (to !== 'new' && (to !== 'beside' || page.chatsFor?.(src.el)?.to)) return addSel(src, v, to);
  const r = btn.getBoundingClientRect();
  launchAgent('tochat', r.left, r.bottom + 4, (k) => addSel(src, v, 'new:' + k));
}
async function addSel(src: SelSrc, v: Sel, to: string) {
  try {
    const name = await page.toChat(v, to, src.el);
    setSave(`added to ${name}`);
  } catch (e) {
    showErr(e);
  }
  src.clear();
  selHide(src);
}
export function selHide(src?: SelSrc) {
  if (src && scur !== src) return;
  if (sbar) sbar.hidden = true;
  if (sbar?.dataset.join) delete document.getElementById('fmt-bar')?.dataset.join;
  scur = null;
}
export function selShow(src: SelSrc) {
  const v = pref('tochat:on') && src.get();
  if (!v) return selHide(src);
  if (!sbar) smake();
  scur = src;
  label();
  sbar!.hidden = false;
  selPlace();
}
function selPlace() {
  const fb = document.getElementById('fmt-bar'), h = sbar!.offsetHeight, w = sbar!.offsetWidth;
  let x: number, y: number;
  delete sbar!.dataset.join;
  if (fb && !fb.hidden && scur!.joins) {
    const r = fb.getBoundingClientRect(), after = r.right - 1 + w <= innerWidth - 4;
    x = after ? r.right - 1 : r.left + 1 - w;
    y = r.top;
    fb.dataset.join = sbar!.dataset.join = after ? 'after' : 'before';
  } else {
    ({ left: x, top: y } = nearCaret(scur!.at(), w, h));
  }
  sbar!.style.top = Math.max(4, Math.min(y, innerHeight - h - 4)) + 'px';
  sbar!.style.left = Math.max(4, Math.min(x, innerWidth - w - 4)) + 'px';
}

editRows(({ target }) => {
  const s = scur;
  const v = s && sbar && !sbar.hidden && !sbar.querySelector<HTMLElement>('[data-add]')!.hidden && s.el?.contains(target) ? s.get() : null;
  return s && v ? [{ icon: EDIT_ICONS.add, label: 'add to chat', tip: addTip(s), run: () => addSel(s, v, 'beside') }] : [];
}, 1);
