import { onTwice, show } from './binds.ts';
import { ICONS, MENU_SEL } from './controls.ts';
import { icon } from './icon.ts';
import { CAPTURE_NOTE, keyText, pressKey, pressTwice } from './keycap.ts';
import { raise } from './lift.ts';
import { resizing } from './measure.ts';
import { page } from './page.ts';
import { isSorting } from './sortable.ts';
import type { Box } from './sortable.ts';
import { esc } from './text.ts';
import { tipCard } from './tipcard.ts';
import type { TipKey } from './tipcard.ts';
import { $ } from './util.ts';

export const hint = (text: string): string => `<i class="hint" tabindex="0" role="img" aria-label="${esc(text)}"></i>`;
const TIPPED = '.hint,[title],[data-tip]';
const MODS = new Set(['Control', 'Shift', 'Alt', 'Meta']);
const TIP_WAIT = 800, TIP_NOW = 50, TIP_CROSS = 300;
let tipOf: HTMLElement | null = null, tipNext: HTMLElement | null = null, tipWait: ReturnType<typeof setTimeout> | 0 = 0, tipLeave: ReturnType<typeof setTimeout> | 0 = 0;
let tipCap: string | null = null, tipMsg = '';
let railBoxFn: (el: Element) => DOMRect | null = () => null;
export const setRailBox = (fn: (el: Element) => DOMRect | null) => void (railBoxFn = fn);
export function tipTo(el: HTMLElement, text: string) {
  if ((el.dataset.tip ?? el.getAttribute('title') ?? '') === text) return;
  el.removeAttribute('title');
  delete el.dataset.tip;
  if (text) el.title = text;
}
function untitle(el: HTMLElement) {
  if (!el.hasAttribute('title')) return;
  el.dataset.tip = el.title;
  if (!el.textContent!.trim() && !el.hasAttribute('aria-label')) el.setAttribute('aria-label', el.title);
  el.removeAttribute('title');
}
function tipIcon(el: HTMLElement): string {
  const named = el.dataset.tipIcon;
  if (named) return ICONS[named] || icon(named);
  const svg = el.querySelector<SVGSVGElement>('svg.ic') || el.querySelector<SVGSVGElement>('svg');
  if (!svg) {
    const drawn = el.querySelector('i.ic');
    if (drawn) return drawn.outerHTML;
    const g = el.textContent!.trim();
    return g && [...g].length <= 3 && !/[\p{L}\p{N}\s]/u.test(g) ? `<b class="tip-g">${esc(g)}</b>` : '';
  }
  const c = svg.cloneNode(true) as SVGSVGElement, cs = getComputedStyle(svg);
  c.removeAttribute('id');
  c.style.color = 'inherit';
  c.style.fill = cs.fill === 'none' ? 'none' : 'currentColor';
  c.style.stroke = cs.stroke === 'none' ? 'none' : 'currentColor';
  return c.outerHTML;
}
function tipKeys(el: HTMLElement): TipKey[] | null {
  const list = el.dataset.tipKeys;
  if (list == null) return null;
  return list.split(';').map((x) => x.trim()).filter(Boolean).map((x) => {
    const at = x.indexOf(':', x.startsWith('fn:') ? 3 : 0), key = (at < 0 ? x : x.slice(0, at)).trim(), what = at < 0 ? '' : x.slice(at + 1).trim();
    if (key.startsWith('=')) return { parts: show(key.slice(1)).split(' '), what };
    const t = keyText(key);
    return { parts: t ? t.split(' ') : [], what, id: key, on: tipCap === key };
  });
}
const tipLive = () => !!tipOf && $('#tip').classList.contains('live');
function menuBox(menu: HTMLElement): Box {
  const u = menu.getBoundingClientRect(), b = { left: u.left, top: u.top, right: u.right, bottom: u.bottom };
  for (const f of menu.querySelectorAll<HTMLElement>('.pk-fly, .sub-fly, [role="menu"]')) {
    if (!f.checkVisibility()) continue;
    const r = f.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    b.left = Math.min(b.left, r.left), b.top = Math.min(b.top, r.top), b.right = Math.max(b.right, r.right), b.bottom = Math.max(b.bottom, r.bottom);
  }
  return b;
}
function tipSpot(r: DOMRect, w: number, h: number, gem: boolean, menu: Box | null): [number, number] {
  const E = 8, G = 8, W = innerWidth, H = innerHeight;
  const cx = (x: number) => Math.max(E, Math.min(x, W - w - E)), cy = (y: number) => Math.max(E, Math.min(y, H - h - E));
  const on = (x: number, y: number, b: Box) => x < b.right && x + w > b.left && y < b.bottom && y + h > b.top;
  const midX = r.left + r.width / 2 - w / 2, midY = r.top + r.height / 2 - h / 2;
  type Way = (b: Box) => [number, number];
  const below: Way = (b) => [cx(midX), b.bottom + G], above: Way = (b) => [cx(midX), b.top - G - h];
  const right: Way = (b) => [b.right + G, cy(midY)], left: Way = (b) => [b.left - G - w, cy(midY)];
  const ways = [...(menu ? [right, left, below, above].map((f) => f(menu)) : []), ...(gem ? [above, below, right, left] : [below, above, right, left]).map((f) => f(r))];
  const fit = ([x, y]: [number, number]) => x >= E && y >= E && x + w <= W - E && y + h <= H - E && !on(x, y, r);
  const spot = ways.find(fit);
  if (spot) return spot;
  const over = ([x, y]: [number, number]) => (menu ? Math.max(0, Math.min(x + w, menu.right) - Math.max(x, menu.left)) * Math.max(0, Math.min(y + h, menu.bottom) - Math.max(y, menu.top)) : 0);
  const held = ways.map(([x, y]): [number, number] => [cx(x), cy(y)]), free = held.filter(([x, y]) => !on(x, y, r));
  return free.length ? free.reduce((a, b) => (over(b) < over(a) ? b : a)) : held[0];
}
function showTip(el: HTMLElement) {
  const t = $('#tip'), gem = el.matches('.hint');
  const out = !gem && document.body.classList.contains('out-mod') && el.dataset.tipOut;
  const text = gem ? el.getAttribute('aria-label') : out || el.dataset.tip;
  if (!text || el.matches('[data-sub], [data-fly]')) return hideTip();
  const cut = el.dataset.tipCut, part = cut == null ? null : cut ? el.querySelector<HTMLElement>(cut) : el;
  if (cut != null && (!part || (part.scrollWidth <= part.clientWidth + 1 && part.scrollHeight <= part.clientHeight + 1))) return hideTip();
  if (tipOf !== el) (tipCap = null), (tipMsg = '');
  const keys = gem || out ? null : tipKeys(el), set = gem || out ? '' : el.dataset.tipSet || '';
  const mono = !gem && !out && el.hasAttribute('data-tip-mono');
  t.innerHTML = tipCard(text, { gem, icon: gem ? '' : tipIcon(el), keys, set, setName: set && (page.settingsName?.(set) || set.split(':')[0]), gear: ICONS.settings, msg: tipMsg, code: mono ? +el.dataset.tipMono! || 1 : 0 });
  t.classList.toggle('live', !!set || !!keys?.some((k) => k.id));
  t.classList.toggle('of-gem', gem);
  t.classList.toggle('mono', mono);
  t.classList.toggle('wide', !gem && !out && el.hasAttribute('data-tip-wide'));
  t.hidden = false;
  raise(t);
  const menu = !gem && el.closest<HTMLElement>(`${MENU_SEL}, [role="menu"]`), railRect = !gem && !menu ? railBoxFn(el) : null;
  const [x, y] = tipSpot(el.getBoundingClientRect(), t.offsetWidth, t.offsetHeight, gem, menu ? menuBox(menu) : railRect);
  t.style.left = x + 'px';
  t.style.top = y + 'px';
  tipOf = el;
  tipNext = null;
}
export const retip = () => tipOf?.isConnected && showTip(tipOf);
export const untipIn = (box: Element) => (tipOf || tipNext) && box.contains(tipOf || tipNext) && hideTip();
export function hideTip() {
  clearTimeout(tipWait);
  clearTimeout(tipLeave);
  const t = $('#tip');
  t.hidden = true;
  t.classList.remove('live');
  tipOf = tipNext = null;
  tipCap = null;
  tipMsg = '';
}
const leaveTip = () => {
  clearTimeout(tipLeave);
  tipLeave = setTimeout(() => !tipCap && hideTip(), TIP_CROSS);
};
const held = () => isSorting() || resizing();
document.addEventListener('mouseover', (e) => {
  const at = e.target as HTMLElement;
  if (tipOf && at.closest?.('#tip')) return void clearTimeout(tipLeave);
  const el = at.closest?.<HTMLElement>(TIPPED);
  if (el && el === tipOf) return void clearTimeout(tipLeave);
  if (!el || el === tipNext || held() || tipCap) return;
  untitle(el);
  hideTip();
  if (el.matches('.hint')) return showTip(el);
  tipNext = el;
  tipWait = setTimeout(() => tipNext === el && el.isConnected && showTip(el), el.hasAttribute('data-tip-now') ? TIP_NOW : TIP_WAIT);
});
document.addEventListener('mouseout', (e) => {
  const t = $('#tip'), to = e.relatedTarget as Node | null;
  if (tipOf && t.contains(e.target as Node)) {
    if (!to || !(t.contains(to) || tipOf.contains(to))) leaveTip();
    return;
  }
  const cur = tipOf || tipNext;
  if (!cur || (e.target as HTMLElement).closest?.(TIPPED) !== cur || cur.contains(to) || (cur.matches('.hint') && document.activeElement === cur)) return;
  if (tipLive()) return void (to && t.contains(to) ? clearTimeout(tipLeave) : leaveTip());
  hideTip();
});
document.addEventListener('focusin', (e) => (e.target as HTMLElement).matches?.('.hint') && showTip(e.target as HTMLElement));
document.addEventListener('focusout', (e) => e.target === tipOf && hideTip());
document.addEventListener('scroll', (e) => (tipOf || tipNext) && !$('#tip').contains(e.target as Node) && hideTip(), true);
for (const ev of ['pointerdown', 'mousedown', 'keydown']) document.addEventListener(ev, (e) => (tipOf || tipNext) && !(e.type !== 'keydown' && $('#tip').contains(e.target as Node)) && !(e.type === 'keydown' && (tipCap || tipOf?.matches('.hint') || MODS.has((e as KeyboardEvent).key))) && hideTip(), true);
addEventListener('blur', () => hideTip());
addEventListener(
  'keydown',
  (e) => {
    if (e.key !== 'Escape' || !(tipCap || tipLive())) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!tipCap) return hideTip();
    tipCap = null;
    tipMsg = '';
    retip();
  },
  true,
);
document.addEventListener(
  'keydown',
  (e) => {
    if (!tipCap) return;
    e.stopPropagation();
    e.preventDefault();
    const r = pressKey(tipCap, e);
    if (!r) return;
    tipMsg = r.msg;
    if (r.done) tipCap = null;
    retip();
  },
  true,
);
onTwice(null, () => {
  const said = tipCap && pressTwice(tipCap);
  if (!said) return;
  tipMsg = said;
  tipCap = null;
  retip();
});
document.addEventListener('keys-changed', () => tipOf && !tipCap && retip());
document.addEventListener('click', (e) => {
  const t = $('#tip'), at = e.target as HTMLElement;
  if (!tipOf || !t.contains(at)) return;
  const go = at.closest<HTMLElement>('[data-tip-go]'), key = at.closest<HTMLElement>('[data-tip-bind]');
  if (go) {
    hideTip();
    return page.openSettingsAt?.(go.dataset.tipGo!);
  }
  if (!key) return;
  tipCap = key.dataset.tipBind!;
  tipMsg = CAPTURE_NOTE;
  retip();
});
new MutationObserver((list) => {
  for (const m of list) {
    if (!(m.target as Element).hasAttribute('title')) continue;
    untitle(m.target as HTMLElement);
    if (m.target === tipOf) showTip(tipOf);
  }
}).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['title'] });
