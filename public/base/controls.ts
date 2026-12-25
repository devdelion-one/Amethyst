import type { TopRowRef } from '../app/topbar.ts';
import { bound, show } from './binds.ts';
import { every } from './life.ts';
import { icon } from './icon.ts';
import { gem, modeGem, workGem } from './kinds.ts';
import { lift, onLayer, pointIn, room as roomOf } from './layer.ts';
import { onOutside, raise } from './lift.ts';
import { tell } from './notify.ts';
import { page } from './page.ts';
import { BAR_LAST, BAR_ORDER, BAR_SHARE, BTN_OF, MENUS, PREFS, isOff, onPref, peek, pref, saved, savedOff, setAt, setOff, setPref } from './prefs.ts';
import type { Pref } from './prefs.ts';
import { onPrefUndo } from './prefundo.ts';
import { dragGhost, flipMove, holdClicks, isBo, layoutBox, setSortBox, sortBoxNow, sortable, wallOf } from './sortable.ts';
import { esc } from './text.ts';
import { COLORS, col } from './theme.ts';
import { setSave, store, track } from './util.ts';
import { upFirst } from './words.ts';

type Swatch = { hex: string; name: string };
type HideOpts = { name?: string; ic?: string; only?: (key: string) => boolean; items?: string[][]; fixed?: string[]; acts?: string; opts?: string; pick?: [string, string] | [string, string][]; other?: string; onPick?: (b: HTMLElement) => unknown; up?: boolean; again?: boolean; from?: Element | null; place?: string; seq?: string[]; move?: (keys: string[]) => unknown; remake?: () => HideOpts };
type BarOpts = HideOpts & { skip?: string; make?: (el: HTMLElement, e: MouseEvent) => HideOpts; open?: (el: HTMLElement, e: MouseEvent) => unknown; order?: string | false; flat?: boolean; at?: (el: HTMLElement) => string };
type BtnMenu = { sel: string; name: string; icon?: () => string; rows: (el: HTMLElement) => string; opts?: (el: HTMLElement) => string; band?: (el: HTMLElement) => [string, string] | undefined; pick: (b: HTMLElement, el: HTMLElement) => unknown };
type BarMenu = string | ((el: HTMLElement, e: MouseEvent) => string | null | undefined);
export type Rect = { x: number; y: number; w: number; h: number };
export const MARK_NOS = [1, 2, 3, 4, 5, 6];
export const markName = (n: number): string => pref('marks:names')[n - 1]?.trim() || `mark ${n}`;
export const markBadge = (n: number | undefined): string => (n && MARK_NOS.includes(n) ? `<i class="fs-mk m${n}">${ICONS['mark' + n]}</i>` : '');
export const colorTray = (): Swatch[] => {
  const t = store.get('colors:tray', null);
  return Array.isArray(t) ? t.filter((c: Swatch) => /^#[0-9a-f]{6}$/i.test(c?.hex)) : COLORS.map((c) => ({ ...c }));
};
export function setColorTray(list: { hex: string; name?: string }[]) {
  const seen = new Set<string>();
  store.set('colors:tray', list.map((c) => ({ hex: c.hex.toLowerCase(), name: String(c.name ?? '').trim() || c.hex.toLowerCase() })).filter((c) => !seen.has(c.hex) && seen.add(c.hex)));
}
const tray = colorTray;
export const SW_ADD = '<button class="sw-add" data-sw-add title="Add or change colors&#10;Opens the color tray in Settings, where you add, change or remove the colors of every color menu." aria-label="add or change colors">+</button>';
const trayAdd = () => (pref('colors:add') ? SW_ADD : '');
function toColorTray() {
  page.openSettingsAt?.('look:lktray', { block: 'start' });
}
export const swatches = (on: unknown, attr: string): string => tray().map((c) => `<button class="sw ${c.hex === on ? 'on' : ''}" data-${attr}="${c.hex}" aria-label="${esc(c.name)}" style="--c:${col(c.hex)}"></button>`).join('') + trayAdd();
function toSetColors() {
  page.openSettingsAt?.('look:sc-kind', { flash: true, block: 'start' });
}
export const trayName = (hex: string): string => tray().find((c) => c.hex === hex)?.name || hex;
type ColorPick = { k: string; label: string; tip: string; chip: string; now: string; title?: string; attr: string; cls: string; dfltCls: string; dfltTip: string; dfltStyle: string; style: (hex: string) => string; icon: string; name?: (c: Swatch) => string; pre?: string; foot?: string; line?: boolean; ic?: string; grid?: string };
export function colorRow(o: ColorPick, own: string | null | undefined, fly: string): string {
  const cell = (cls: string, on: boolean, v: string, tip: string, style: string) => `<button class="${cls}${on ? ' on' : ''}" data-${o.attr}="${esc(v)}" aria-label="${esc(tip)}"${style ? ` style="${esc(style)}"` : ''}>${o.icon}</button>`;
  const grid = o.grid ?? cell(`${o.dfltCls} dft`, !own, '', o.dfltTip, o.dfltStyle) + tray().map((c) => cell(o.cls, c.hex === own, c.hex, o.name ? o.name(c) : c.name, o.style(c.hex))).join('') + trayAdd();
  const open = fly === o.k, pop = `<div class="pk-fly"><div class="mh pk-h"><span class="mh-n">${esc(o.label)}</span></div>${o.pre || ''}<div class="pk-grid">${grid}</div>${o.foot || ''}</div>`;
  const tip = `${upFirst(o.label)}&#10;${esc(upFirst(o.tip))}${/[.!?]$/.test(o.tip) ? '' : '.'}`;
  return `<div class="pk-row"><button class="mi pk pk-line${open ? ' open' : ''}" data-fly="${o.k}" title="${tip}"><i class="tb-ic">${o.ic ?? ICONS.drop}</i><span class="mi-n">${esc(o.label)}</span><span class="pk-cur" title="${esc(o.now)}">${o.chip}</span><span class="pk-ar">›</span></button>${open ? pop : ''}</div>`;
}
export function setSwatches(icon: string, own: string | null | undefined, mark: string | null | undefined, base: string, place: string, fly = ''): string {
  const tint = (c: string) => (c ? ` style="--ly-c:${esc(c)}"` : '');
  const cfg = `<div class="sep"></div><button class="mi pk-cfg" data-pkcfg title="Place colors&#10;The colors sets get by their place. Opens them in Settings.">${ICONS.settings}place colors…</button>`;
  return colorRow({ k: 'col', label: 'color', tip: "the icon's color", chip: `<i class="pk-ic sw-ic"${tint(base)}>${icon}</i>`, now: own ? trayName(own) : 'by place', attr: 'sc', cls: 'sw-ic', dfltCls: 'sw-ic', dfltTip: 'By place: the color its place gives. The default.', dfltStyle: place ? `--ly-c:${place}` : '', style: (h) => `--ly-c:${col(h)}`, icon, foot: cfg }, own, fly) +
    colorRow({ k: 'mk', label: 'mark', tip: 'a bookmark on the button', ic: ICONS.mark2, chip: mark ? `<i class="pk-ic sw-mk mk" style="--mk:${col(mark)}">${icon}</i>` : '<i class="pk-ic"><i class="pk-none"></i></i>', now: mark ? trayName(mark) : 'none', attr: 'smk', cls: 'sw-mk mk', dfltCls: 'sw-mk', dfltTip: 'None: no bookmark. The default.', dfltStyle: '', style: (h) => `--mk:${col(h)}`, icon, name: (c) => `${c.name} mark` }, mark, fly);
}
export const flyFocus = () => (menuEl()?.querySelector('.pk-fly .on') || menuEl()?.querySelector('.pk-fly button')) as HTMLElement | null;

const slotMap = (k: string): Record<string, unknown> => {
  const m = pref(k);
  return m && typeof m === 'object' ? m : {};
};
const SLOT_MAPS = ['slot:big', 'slot:color'];
const bigMap = () => slotMap('slot:big') as Record<string, boolean>;
export function isBig(id: string): boolean {
  const m = bigMap();
  if (id in m) return !!m[id];
  if (id === 'list:newchat' || id === 'btn:newchat' || id.startsWith('btn:newchat~')) return !!pref('newbtn:big');
  if (id === 'btn:ue' || id.startsWith('btn:ue~')) return !!pref('ue:big');
  return false;
}
export function setBig(id: string, on: boolean) {
  setPref('slot:big', { ...bigMap(), [id]: on });
}
export const slotColor = (id: string): string | null => {
  const c = slotMap('slot:color')[id];
  return typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : null;
};
export function setSlotColor(id: string, hex: string | null) {
  const next = { ...slotMap('slot:color') };
  if (hex) next[id] = hex;
  else delete next[id];
  setPref('slot:color', next);
}
export function dropLooks(id: string) {
  for (const k of SLOT_MAPS) {
    const m = slotMap(k);
    if (!(id in m)) continue;
    const next = { ...m };
    delete next[id];
    setPref(k, next);
  }
}
export function moveLooks(from: string, to: string) {
  for (const k of SLOT_MAPS) {
    const m = slotMap(k);
    if (!(from in m) && !(to in m)) continue;
    const next = { ...m };
    if (from in m) next[to] = m[from];
    else delete next[to];
    delete next[from];
    setPref(k, next);
  }
}
function clearBigFamily(match: (k: string) => boolean) {
  const m = bigMap(), keys = Object.keys(m).filter(match);
  if (!keys.length) return;
  const next = { ...m };
  for (const k of keys) delete next[k];
  setPref('slot:big', next);
}

const NB_HEX = /^#[0-9a-f]{6}$/i;
export function newBtnColor(): string {
  const raw = String(pref('newbtn:color') || '').trim().toLowerCase();
  if (raw === 'clear' || raw === 'accent' || NB_HEX.test(raw)) return raw;
  return pref('accentNewBtn') ? 'accent' : '';
}
export function setNewBtnColor(v: string) {
  const raw = String(v || '').trim().toLowerCase();
  const next = raw === 'clear' || raw === 'accent' || NB_HEX.test(raw) ? raw : '';
  if (pref('newbtn:color') !== next) setPref('newbtn:color', next);
  const acc = next === 'accent';
  if (!!pref('accentNewBtn') !== acc) setPref('accentNewBtn', acc);
  paintNewBtn();
}
export function paintNewBtn() {
  const root = document.documentElement, c = newBtnColor();
  const mode = !c ? 'default' : c === 'clear' ? 'clear' : c === 'accent' ? 'accent' : 'custom';
  root.classList.toggle('newbtn-big', isBig('btn:newchat'));
  root.classList.toggle('accent-newbtn', mode === 'accent');
  root.dataset.newbtnColor = mode;
  if (mode === 'custom') root.style.setProperty('--nb-c', col(c));
  else root.style.removeProperty('--nb-c');
}
export const NB_LOOKS: [string, string, string][] = [
  ['', 'Default', 'The button is grey, with the violet star.'],
  ['clear', 'Clear', 'The button has no fill or border, only a grey star.'],
  ['accent', 'Accent', 'The button is in the accent colour.'],
];
const NB_CLS: Record<string, string> = { '': 'nb-dft', clear: 'nb-clr', accent: 'nb-acc' };
export function newBtnColorRow(fly = ''): string {
  const cur = newBtnColor(), isHex = NB_HEX.test(cur), star = gem('ai');
  const mode = (cls: string, on: boolean, v: string, label: string, tip: string) =>
    `<button class="nb-mode ${cls}${on ? ' on' : ''}" data-nbc="${esc(v)}" title="${esc(`${label}\n${tip}`)}" aria-label="${esc(label)}">${star}<span>${esc(label)}</span></button>`;
  const pre = `<div class="nb-modes">${NB_LOOKS.map(([v, label, tip]) => mode(NB_CLS[v], cur === v, v, label, tip)).join('')}</div><div class="sep"></div>`;
  const cell = (cls: string, on: boolean, v: string, tip: string, style = '') => `<button class="sw-ic nb-sw ${cls}${on ? ' on' : ''}" data-nbc="${esc(v)}" aria-label="${esc(tip)}"${style ? ` style="${esc(style)}"` : ''}>${star}</button>`;
  const grid = tray().map((c) => cell('nb-hex', cur === c.hex.toLowerCase(), c.hex.toLowerCase(), c.name, `--nb-c:${col(c.hex)}`)).join('') + trayAdd();
  const chipCls = !cur ? 'nb-dft' : cur === 'clear' ? 'nb-clr' : cur === 'accent' ? 'nb-acc' : 'nb-hex';
  const chipStyle = isHex ? ` style="--nb-c:${esc(col(cur))}"` : '';
  const now = isHex ? trayName(cur) : (NB_LOOKS.find(([v]) => v === cur)?.[1] || 'Default').toLowerCase();
  const foot = `<div class="sep"></div><label class="mi nb-pick" title="Any color&#10;Pick any custom color for the new agent button."><i class="tb-ic">${ICONS.drop}</i><span class="mi-n">any color…</span><input type="color" data-nbc-pick value="${esc(isHex ? cur : '#888888')}"></label>`;
  return colorRow({ k: 'nbc', label: 'color', tip: "the new agent button's color", chip: `<i class="pk-ic sw-ic nb-sw ${chipCls}"${chipStyle}>${star}</i>`, now, attr: 'nbc', cls: 'sw-ic nb-sw', dfltCls: 'sw-ic nb-sw nb-dft', dfltTip: 'Default', dfltStyle: '', style: (h) => `--nb-c:${col(h)}`, icon: star, pre, grid, foot }, cur, fly);
}

export const ICONS: Record<string, string> = {
  note: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2.5h6l3 3v8h-9z M6 8h4 M6 10.5h4"/></svg>',
  mark0: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5" stroke-dasharray="2 2.4"/></svg>',
  mark1: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2v12M2.8 5l10.4 6M13.2 5 2.8 11"/></svg>',
  mark2: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 14V2.5M4 3h8l-2 3 2 3H4"/></svg>',
  mark3: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 2.5h7v11L8 10.5l-3.5 3z"/></svg>',
  mark4: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5"/></svg>',
  mark5: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2 14 8 8 14 2 8z"/></svg>',
  mark6: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="m8 2 1.8 3.9 4.2.5-3.1 2.9.8 4.2L8 11.4l-3.7 2.1.8-4.2L2 6.4l4.2-.5z"/></svg>',
  foldAll: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3l3 3 3-3M5 13l3-3 3 3"/></svg>',
  unfoldAll: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 6l3-3 3 3M5 10l3 3 3-3"/></svg>',
  pin: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2.5h4l-.5 4 2.5 2.5h-8l2.5-2.5zM8 9v4.5"/></svg>',
  history: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.6 8a5.4 5.4 0 1 0 1.8-4M2.6 2.8v2.6h2.6M8 5.2V8l2 1.4"/></svg>',
  archive: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.4 3.4h11.2v3H2.4zM3.4 6.4v6.4h9.2V6.4M6.4 9h3.2"/></svg>',
  bell: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 11V7a4 4 0 0 1 8 0v4l1.2 1.5H2.8zM6.5 14h3"/></svg>',
  check: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8.5 3.2 3L13 4.5"/></svg>',
  bin: '<svg class="ic" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M8 6V4.5h4V6M6 6l.7 9.5h6.6L14 6"/></svg>',
  moon: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M12.5 10.2A5.2 5.2 0 0 1 5.8 3.5a5.2 5.2 0 1 0 6.7 6.7z"/></svg>',
  explorer: '<svg class="ic" viewBox="0 0 20 20" aria-hidden="true"><rect x="2.5" y="3" width="6" height="4.5" rx="1"/><rect x="10" y="9" width="7.5" height="3.5" rx="1"/><rect x="10" y="14.5" width="7.5" height="3.5" rx="1"/><path d="M5.5 7.5v9.25H10M5.5 10.75H10"/></svg>',
  search: '<svg class="ic" viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5"/><path d="m12.3 12.3 4.7 4.7"/></svg>',
  editor: '<svg class="ic" viewBox="0 0 20 20" aria-hidden="true"><rect x="2.5" y="3.5" width="15" height="13" rx="1.5"/><path d="M2.5 7h15M7 7v9.5"/></svg>',
  projects: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2" width="5" height="5" rx="1.2"/><rect x="9" y="2" width="5" height="5" rx="1.2"/><rect x="2" y="9" width="5" height="5" rx="1.2"/><rect x="9" y="9" width="5" height="5" rx="1.2"/></svg>',
  workspaces: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2 14 5 8 8 2 5Z"/><path d="M2 8l6 3 6-3M2 11l6 3 6-3"/></svg>',
  git: '<svg class="ic" viewBox="0 0 20 20" aria-hidden="true"><circle cx="6" cy="4.5" r="2"/><circle cx="6" cy="15.5" r="2"/><circle cx="14" cy="6.5" r="2"/><path d="M6 6.5v7M14 8.5c0 3.5-8 2.5-8 5"/></svg>',
  pr: '<svg class="ic" viewBox="0 0 20 20" aria-hidden="true"><circle cx="5.5" cy="4.5" r="2"/><circle cx="5.5" cy="15.5" r="2"/><circle cx="14.5" cy="15.5" r="2"/><path d="M5.5 6.5v7M14.5 13.5V8.5a3 3 0 0 0-3-3H9M11 3.5l-2 2 2 2"/></svg>',
  setup: '<svg class="ic" viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="3" width="14" height="14" rx="2"/><path d="M10 6.2l1.1 2.7 2.7 1.1-2.7 1.1-1.1 2.7-1.1-2.7-2.7-1.1 2.7-1.1z"/></svg>',
  settings: '<svg class="ic" viewBox="0 0 20 20" aria-hidden="true"><path d="M7.72 4.88L7.98 2.47A7.8 7.8 0 0 1 12.02 2.47L12.28 4.88A5.6 5.6 0 0 1 13.29 5.47L15.52 4.48A7.8 7.8 0 0 1 17.53 7.98L15.57 9.41A5.6 5.6 0 0 1 15.57 10.59L17.53 12.02A7.8 7.8 0 0 1 15.52 15.52L13.29 14.53A5.6 5.6 0 0 1 12.28 15.12L12.02 17.53A7.8 7.8 0 0 1 7.98 17.53L7.72 15.12A5.6 5.6 0 0 1 6.71 14.53L4.48 15.52A7.8 7.8 0 0 1 2.47 12.02L4.43 10.59A5.6 5.6 0 0 1 4.43 9.41L2.47 7.98A7.8 7.8 0 0 1 4.48 4.48L6.71 5.47A5.6 5.6 0 0 1 7.72 4.88Z"/><circle cx="10" cy="10" r="2.4"/></svg>',
  usage: '<svg class="ic" viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 14.5a7.5 7.5 0 1 1 13 0"/><path d="m10 11.5 3.5-4"/><circle cx="10" cy="11.5" r="1.25"/></svg>',
  ring: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5" opacity=".35"/><path d="M8 2.5A5.5 5.5 0 1 1 2.5 8"/></svg>',
  chev: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg>',
  chevDown: icon('chev'),
  bug: '<svg class="ic" viewBox="0 0 20 20" aria-hidden="true"><rect x="6.5" y="6" width="7" height="10.5" rx="3.5"/><path d="M8 6.5a2 2 0 0 1 4 0M10 9.5v7M3.5 9.5l3 1M16.5 9.5l-3 1M3.5 13.5h3M16.5 13.5h-3M4.5 17l2.5-2M15.5 17 13 15M8 3.5l1 1.5M12 3.5l-1 1.5"/></svg>',
  follow: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="8.5" y="2.5" width="6" height="11" rx="1.3"/><path d="M1.5 8h8.5M7.5 5.5 10 8l-2.5 2.5"/></svg>',
  window: '<svg class="ic" viewBox="0 0 20 20" aria-hidden="true"><rect x="2.5" y="6.5" width="10.5" height="9" rx="1.5"/><path d="M6.5 6.5V5a1.5 1.5 0 0 1 1.5-1.5h8A1.5 1.5 0 0 1 17.5 5v6.5A1.5 1.5 0 0 1 16 13h-3"/></svg>',
  info: '<svg class="ic" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.5"/><path d="M10 9v5M10 6.2v.1"/></svg>',
  wmin: '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M0 5.5h10"/></svg>',
  wx: '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M0 0l10 10M10 0L0 10"/></svg>',
  wplus: '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 0v10M0 5h10"/></svg>',
  ueClass: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8.5 4.2A4 4 0 1 0 8.5 11.8M11.8 6v4M9.8 8h4"/></svg>',
  ueModule: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="4.3" rx="1"/><rect x="2.5" y="9.2" width="11" height="4.3" rx="1"/><path d="M5 4.65h1.5M5 11.35h1.5"/></svg>',
  uePlugin: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2v3M10 2v3M4 5h8v2.5a4 4 0 0 1-8 0zM8 11.5V14"/></svg>',
  help: '<svg class="ic" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.5"/><path d="M7.7 7.9a2.4 2.4 0 1 1 3.4 2.2c-.7.35-1.1.9-1.1 1.6v.5"/><circle cx="10" cy="14.6" r=".45"/></svg>',
  clip: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="3.2" y="3" width="9.6" height="11" rx="1.2"/><path d="M6 3V2h4v1M5.8 7h4.4M5.8 9.6h3"/></svg>',
  newFile: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M9 2.5H4.5v11h7V5zM9 2.5V5h2.5M8 7.5v4M6 9.5h4"/></svg>',
  newAny: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.75"/><path d="M8 5.2v5.6M5.2 8h5.6"/></svg>',
  newBoard: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="11" rx="1.5"/><path d="M2.5 6.5h11M6.5 6.5v7"/></svg>',
  newFolder: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.5v8h12V6H8L6.5 4.5zM8 8v3M6.5 9.5h3"/></svg>',
  tab: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 13.5h13M3 13.5v-8h5v-2h5.5v10"/></svg>',
  quick: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="3" width="13" height="10.5" rx="1.5" stroke-dasharray="2 1.6" opacity=".55"/><rect x="6" y="6" width="7.5" height="6" rx="1"/><path d="M6 7.8h7.5"/></svg>',
  newWin: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="5.5" width="9" height="8" rx="1.3"/><path d="M5 5.5V4a1.3 1.3 0 0 1 1.3-1.3h6.9A1.3 1.3 0 0 1 14.5 4v5.6a1.3 1.3 0 0 1-1.3 1.3h-2.7"/></svg>',
  group: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5"/><path d="M8 2.5v11M10 8h2.6M11.3 6.7v2.6"/></svg>',
  outBrowser: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="9" r="5"/><path d="M2 9h10M7 4c-1.6 1.6-1.6 8.4 0 10M7 4c1.6 1.6 1.6 8.4 0 10M10 2h4v4M14 2l-4 4"/></svg>',
  page: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c-2 2-2 10 0 12M8 2c2 2 2 10 0 12"/></svg>',
  toChat: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11V11H7l-3 2.5V11H2.5zM8 5.5v3.6M6.2 7.3h3.6"/></svg>',
  drop: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2c2.4 3 4 5 4 7a4 4 0 0 1-8 0c0-2 1.6-4 4-7z"/></svg>',
  rename: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 2.8l2.7 2.7L6 12.7l-3.3.6.6-3.3zM9.3 4L12 6.7"/></svg>',
  copy: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.3"/><path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2"/></svg>',
  unlist: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4h11M2.5 8h11M2.5 12h5M10 12h4"/></svg>',
  reveal: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.5v8h12V6H8L6.5 4.5zM9 8.5l2 2M11 8.5v2H9"/></svg>',
  blank: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"></svg>',
  dock: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11v9h-11zM2.5 10h11M5 11.25h1M7.5 11.25h1M10 11.25h1"/></svg>',
  topBar: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11v9h-11zM2.5 6h11M4.75 4.75h1M7.25 4.75h1M9.75 4.75h1"/></svg>',
  modes: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 5.5h3.5v5h-3.5zM6.25 5.5h3.5v5h-3.5zM11 5.5h3.5v5h-3.5z"/></svg>',
  create: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>',
  strip: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 2.5h11v11h-11zM6.5 2.5v11M3.75 5h1.5M3.75 7.5h1.5M3.75 10h1.5"/></svg>',
  stripR: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 2.5h11v11h-11zM9.5 2.5v11M10.75 5h1.5M10.75 7.5h1.5M10.75 10h1.5"/></svg>',
  topDash: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 2.5h11v11h-11zM2.5 6.5h11M9.75 4.5h2"/></svg>',
  fmtBar: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 2.5h13v6h-13zM4.5 4.5v2M7 4.5v2M9.5 4.5v2M12 4.5v2M3 12.5h10"/></svg>',
  sepAdd: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v11M3.5 8h1.5M11 8h1.5"/></svg>',
  dash: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 13.5h11M4.5 11V8M8 11V4.5M11.5 11V6.5"/></svg>',
  bars: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 5.5h10M3 10.5h6"/></svg>',
  reset: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8a5 5 0 1 0 1.5-3.5M3 2v3h3"/></svg>',
  update: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v8M4.5 7.5 8 11l3.5-3.5M3 13.5h10"/></svg>',
  splitRow: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="2"/><path d="M8 2.5v11"/></svg>',
  splitCol: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="2"/><path d="M1.5 8h13"/></svg>',
  x: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>',
  at: '<b class="tb-tx">@</b>',
  bang: '<b class="tb-tx">!</b>',
  header: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11v9h-11zM2.5 6.5h11"/></svg>',
  rail: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11v9h-11zM9.5 3.5v9M11 6h1M11 8h1M11 10h1"/></svg>',
  guides: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5v11M8 5.5v8M5.5 5.5h6M9.5 9h4M9.5 12.5h4"/></svg>',
  tag: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 2.5h5l6 6-5 5-6-6zM5.25 5.25h.5"/></svg>',
  person: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 8a2.5 2.5 0 1 0 0-5a2.5 2.5 0 1 0 0 5zM3 13.5c.5-2.5 2.5-3.5 5-3.5s4.5 1 5 3.5"/></svg>',
  undo: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3.5 2.5 6.5l3 3M2.5 6.5h7a4 4 0 0 1 0 8h-2"/></svg>',
  defLayout: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3.5h4v4H3zM9.5 8.5h4v4h-4zM7 5.5h2.5v3"/></svg>',
  fit: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/></svg>',
  center: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3M8 5.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5z"/></svg>',
  editsList: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h7M2.5 7.5h7M2.5 11.5h4M12 2v4M10 4h4M10 11h4"/></svg>',
  review: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v6M5 5.5h6M5 12.5h6"/></svg>',
  keepAll: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8.5 3.2 3L13 4.5"/></svg>',
  usageRing: '<span class="ch-usage tb-ring"><span class="ch-ring" style="--ch-p:65"></span></span>',
};

const NOTE_MAX = 28;
let menuAgain: (() => unknown) | null = null, lastBack: HTMLElement | null = null, pops = 0, inPlace = false, offOut = () => {};
let menuMoves: Record<string, (keys: string[]) => unknown> = {};
let subPick: ((b: HTMLButtonElement) => unknown) | null = null, subLeave = 0;
const SUB_GAP = 2, EDGE = 8;
export function closeSub(focus = true) {
  clearTimeout(subLeave);
  subLeave = 0;
  const m = menuEl()!, f = m.querySelector('.sub-fly');
  if (!f) return false;
  const row = m.querySelector<HTMLElement>('[data-sub].on'), had = f.contains(m.ownerDocument.activeElement);
  f.remove();
  subPick = null;
  row?.classList.remove('on');
  row?.setAttribute('aria-expanded', 'false');
  if (focus || had) row?.focus({ preventScroll: true });
  return true;
}
function placeSub(row: HTMLElement, f: HTMLElement) {
  f.style.maxHeight = '';
  const m = menuEl()!, mr = m.getBoundingClientRect(), rr = row.getBoundingClientRect(), fw = f.offsetWidth, { w: vw, h: vh } = roomOf(m), fh = f.offsetHeight;
  const right = vw - EDGE - (mr.right + SUB_GAP), left = mr.left - SUB_GAP - EDGE;
  let x: number, y = rr.top + rr.height / 2, room = vh - 2 * EDGE;
  if (fw <= right || fw <= left) {
    x = fw <= right ? mr.right + SUB_GAP : mr.left - SUB_GAP - fw;
    if (y + fh > vh - EDGE) y = Math.max(EDGE, vh - EDGE - fh);
  } else {
    x = right >= left ? Math.max(EDGE, vw - EDGE - fw) : EDGE;
    const below = vh - EDGE - (rr.bottom + SUB_GAP), above = rr.top - SUB_GAP - EDGE;
    if (fh <= below || below >= above) (y = rr.bottom + SUB_GAP), (room = below);
    else (room = above), (y = rr.top - SUB_GAP - Math.min(fh, above));
  }
  if (fh > room) f.style.maxHeight = Math.max(0, room) + 'px';
  const fixed = m.classList.contains('scroll');
  f.style.position = fixed ? 'fixed' : '';
  f.style.left = x - (fixed ? 0 : mr.left) + 'px';
  f.style.top = y - (fixed ? 0 : mr.top) + 'px';
}
export function subMenu(row: HTMLElement, html: string, onPick: (b: HTMLButtonElement) => unknown) {
  const m = menuEl()!;
  closeSub(false);
  const f = m.ownerDocument.createElement('div');
  f.className = 'pk-fly sub-fly';
  f.setAttribute('role', 'menu');
  f.innerHTML = html;
  m.append(f);
  subPick = onPick;
  row.classList.add('on');
  row.setAttribute('aria-expanded', 'true');
  placeSub(row, f);
  return f;
}
export function arrowIntoSub(row: HTMLElement | null | undefined, first = '.sub-fly button:not(:disabled)') {
  row?.addEventListener('keydown', (k) => {
    if (k.key !== 'ArrowRight') return;
    k.preventDefault();
    k.stopPropagation();
    if (!row.classList.contains('on')) row.click();
    menuEl()!.querySelector<HTMLElement>(first)?.focus();
  });
}
export function placeSubAgain() {
  const m = menuEl()!, f = m.querySelector<HTMLElement>('.sub-fly'), row = m.querySelector<HTMLElement>('[data-sub].on');
  if (f && row) placeSub(row, f);
}
export const keepMenu = (fn: () => unknown) => (menuAgain = fn);
export const reopenMenu = (): boolean => !!menuAgain && (menuAgain(), true);
export const moveMenu = (id: string, fn: (keys: string[]) => unknown) => (menuMoves[id] = fn);
export function holdFocus(find: () => HTMLElement | undefined | null) {
  const m = menuEl()!, put = () => !m.hidden && !m.contains(m.ownerDocument.activeElement) && find()?.focus({ preventScroll: true });
  put();
  requestAnimationFrame(put);
  setTimeout(put, 150);
}
const rowSig = (b: HTMLElement) => JSON.stringify({ ...b.dataset });
function rowFinder(b: HTMLElement): () => HTMLElement | undefined {
  const m = menuEl()!, sig = rowSig(b), at = [...m.querySelectorAll('button')].indexOf(b as HTMLButtonElement);
  return () => {
    const bs = [...m.querySelectorAll<HTMLButtonElement>('button')];
    const got = bs.find((x) => rowSig(x) === sig) || bs[at];
    return got && !got.disabled ? got : m.querySelector<HTMLElement>('button:not(:disabled)') || undefined;
  };
}
function againInPlace(): boolean {
  if (!menuAgain || menuEl()!.hidden) return false;
  inPlace = true;
  try {
    menuAgain();
  } finally {
    inPlace = false;
  }
  return true;
}
export function redrawMenu() {
  const m = menuEl()!, act = m.ownerDocument.activeElement as HTMLElement | null;
  if (m.hidden || !menuAgain) return;
  const find = act && m.contains(act) && act.matches('button') ? rowFinder(act) : null;
  againInPlace();
  if (find) holdFocus(find);
}
onPrefUndo(redrawMenu);
let endEsc = () => {};
const flip = (b: HTMLElement) => b.classList.toggle('on');
function tick(b: HTMLButtonElement, onPick: (b: HTMLButtonElement) => unknown) {
  const find = rowFinder(b), n = pops;
  onPick(b);
  if (pops === n && !againInPlace() && b.isConnected) flip(b);
  holdFocus(find);
}
const KEEP = '.mi.chk';
const MENU_SORT: Parameters<typeof sortable>[1] = {
  item: '#colormenu .tb-ords[data-mv] > .tb-ord[data-ord]',
  grip: '.tb-grip',
  drop: (all: HTMLElement[]) => {
    const fn = menuMoves[all[0]?.parentElement?.dataset.mv || ''];
    if (!fn) return;
    fn(all.map((r) => r.dataset.ord!));
    againInPlace();
  },
};
sortable(document, MENU_SORT);
onLayer((d) => sortable(d, MENU_SORT));
let scrolled = 0;
function placeFly() {
  const m = menuEl()!, fly = m.querySelector<HTMLElement>('.pk-fly:not(.sub-fly)'), { w: vw, h: vh } = roomOf(m);
  if (!fly) return;
  if (!m.classList.contains('scroll')) {
    const f = fly.getBoundingClientRect();
    if (f.right > vw - EDGE) fly.classList.add('left');
    if (f.bottom > vh - EDGE) fly.style.top = `${fly.offsetTop - (f.bottom - vh + EDGE)}px`;
    return;
  }
  const rr = fly.parentElement!.getBoundingClientRect(), fw = fly.offsetWidth, fh = fly.offsetHeight;
  const x = rr.right + 10 + fw <= vw - EDGE ? rr.right + 10 : Math.max(EDGE, rr.left - 10 - fw);
  Object.assign(fly.style, { position: 'fixed', left: x + 'px', right: 'auto', top: Math.max(EDGE, Math.min(rr.top - 6, vh - EDGE - fh)) + 'px' });
}
let menuBy: Element | null = null, menuWas: Element | null = null, opener: Element | null = null, openAt = 0, shut = () => {};
export const MENU_SEL = '#colormenu';
let menuRef: HTMLElement | null = null;
export const menuEl = (): HTMLElement | null => menuRef?.isConnected ? menuRef : (menuRef = document.querySelector<HTMLElement>(MENU_SEL));
export const menuOpen = (): boolean => {
  const m = menuEl();
  return !!m && !m.hidden;
};
export const closeMenu = (): void => {
  if (menuOpen()) shut();
};
export const inMenu = (node: EventTarget | Node | null | undefined): boolean =>
  node instanceof Element ? !!node.closest(MENU_SEL) : node instanceof Node ? !!menuEl()?.contains(node) : false;
export const menuQuery = <T extends Element = HTMLElement>(sel: string): T | null => menuEl()?.querySelector<T>(sel) ?? null;
export const menuQueryAll = <T extends Element = HTMLElement>(sel: string): NodeListOf<T> => (menuEl()?.querySelectorAll<T>(sel) ?? ([] as unknown as NodeListOf<T>));
export const focusInMenu = (sel: string): void => menuQuery<HTMLElement>(sel)?.focus();
export function onMenu(type: string, fn: EventListener, opts?: boolean | AddEventListenerOptions): () => void {
  const m = menuEl();
  if (!m) return () => {};
  m.addEventListener(type, fn, opts);
  return () => m.removeEventListener(type, fn, opts);
}
let railBoxFn: () => { rect: DOMRect; right: boolean } | null = () => null;
export const setRailBox = (fn: () => { rect: DOMRect; right: boolean } | null) => void (railBoxFn = fn);
export const onMenuClose = (fn: () => void, opts?: { once?: boolean }): () => void => onMenu('menuclose', fn, opts);
document.addEventListener('pointerdown', (e) => (menuWas = menuBy && menuOpen() && menuBy.contains(e.target as Node) ? menuBy : null), true);
export function menuButton(btn: HTMLElement, open: (e: MouseEvent) => unknown) {
  btn.addEventListener('click', (e) => {
    const again = menuWas === btn;
    menuWas = null;
    if (again) return void closeMenu();
    opener = btn;
    openAt = Date.now();
    open(e);
  });
}
export function popMenu(x: number, y: number, html: string, onPick: (b: HTMLButtonElement) => unknown, up = false, onRight?: (b: HTMLButtonElement, e: MouseEvent) => unknown, opts?: { onClose?: () => void; keep?: Element | null }) {
  const m = menuEl()!;
  const fromDoc = lift(m) && m.ownerDocument.hasFocus() ? m.ownerDocument : document, doc = m.ownerDocument;
  [x, y] = pointIn(m, x, y);
  const { w: vw, h: vh } = roomOf(m);
  const back = m.contains(doc.activeElement) && lastBack ? lastBack : (fromDoc.activeElement as HTMLElement);
  const was = inPlace && !m.hidden ? [parseFloat(m.style.left), parseFloat(m.style.top)] : null, me = ++pops;
  lastBack = back;
  if (!inPlace || m.hidden) menuBy = opener && Date.now() - openAt < 1500 ? opener : null;
  opener = null;
  menuAgain = null;
  menuMoves = {};
  subPick = null;
  clearTimeout(subLeave);
  subLeave = 0;
  offOut();
  offOut = () => {};
  m.innerHTML = html;
  const top = m.firstElementChild;
  if (top?.matches('.ml')) top.className = 'mh';
  for (const d of m.querySelectorAll('.mi > .d') as NodeListOf<HTMLElement>) {
    const t = d.textContent!.trim();
    if (t.length <= NOTE_MAX) continue;
    const b = d.parentElement!;
    d.remove();
    b.title ||= `${upFirst(b.textContent!.trim())}
${upFirst(t)}${/[.!?]$/.test(t) ? '' : '.'}`;
  }
  m.hidden = false;
  raise(m);
  m.classList.remove('scroll');
  m.style.maxHeight = '';
  const flyNow = m.querySelector('.pk-fly') as HTMLElement | null;
  if (flyNow) flyNow.style.display = 'none';
  if (m.offsetHeight > vh - 2 * EDGE) {
    m.classList.add('scroll');
    m.style.maxHeight = vh - 2 * EDGE + 'px';
  }
  if (flyNow) flyNow.style.display = '';
  const r = m.getBoundingClientRect(), fitX = (v: number) => Math.max(8, Math.min(v, vw - r.width - 8)), fitY = (v: number) => Math.max(8, Math.min(v, vh - r.height - 8));
  const rb = railBoxFn(), rr = rb?.rect, railR = !!rb?.right;
  const byRail = !was && !!rr?.width && x >= rr.left - 1 && (railR || x <= rr.right + 1) && y >= rr.top && y <= rr.bottom;
  m.style.left = fitX(was ? was[0] : byRail ? (railR ? rr!.left - 6 - r.width : rr!.right + 6) : x) + 'px';
  m.style.top = fitY(was ? was[1] : up ? y - r.height : y) + 'px';
  m.scrollTop = was ? scrolled : 0;
  scrolled = m.scrollTop;
  placeFly();
  m.onscroll = () => {
    if (m.scrollTop === scrolled) return;
    scrolled = m.scrollTop;
    closeSub(false);
    placeFly();
  };
  endEsc();
  const onEsc = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    if (m.hidden) return endEsc();
    e.stopPropagation();
    e.preventDefault();
    close();
  };
  endEsc = () => doc.removeEventListener('keydown', onEsc, true);
  doc.addEventListener('keydown', onEsc, true);
  const close = () => {
    m.hidden = true;
    endEsc();
    offOut();
    offOut = () => {};
    if (m.contains(doc.activeElement)) back?.focus?.();
    opts?.onClose?.();
    m.dispatchEvent(new Event('menuclose'));
  };
  shut = close;
  setTimeout(() => me === pops && !m.hidden && (offOut = onOutside([m, opts?.keep], close)), 0);
  m.onclick = (e: MouseEvent) => {
    const b = (e.target as Element).closest('button');
    if (!b) return;
    if (b.dataset.sub != null && !b.closest('.sub-fly')) return closeSub() || onPick(b);
    const sub = b.closest('.sub-fly') ? subPick : null;
    if (!sub && b.matches(KEEP) && !('shut' in b.dataset)) return tick(b, onPick);
    close();
    if (sub) return sub(b);
    if ('swAdd' in b.dataset) return toColorTray();
    if ('pkcfg' in b.dataset) return toSetColors();
    onPick(b);
  };
  m.oncontextmenu = onRight
    ? (e: MouseEvent) => {
        const b = (e.target as Element).closest('button');
        e.preventDefault();
        if (b) onRight(b, e);
      }
    : null;
  m.onpointermove = (e: PointerEvent) => {
    const t = e.target as Element;
    if (m.querySelector('.sub-fly')) {
      if (!t.closest('.sub-fly, [data-sub]') && t.closest('button')) subLeave ||= window.setTimeout(() => closeSub(false), 300);
      else clearTimeout(subLeave), (subLeave = 0);
    }
    const b = t.closest<HTMLElement>('button.mi:not(:disabled)');
    if (b && b !== doc.activeElement && m.contains(doc.activeElement)) b.focus({ preventScroll: true });
  };
  m.onkeydown = (e: KeyboardEvent) => {
    const at = doc.activeElement as HTMLElement | null, fly = at?.closest('.sub-fly');
    const bs = [...(fly || m).querySelectorAll('button')].filter((b) => fly || !b.closest('.sub-fly')), i = bs.indexOf(at as HTMLButtonElement);
    if (e.key === 'Escape') closeSub() || close();
    else if (e.key === 'ArrowLeft' && fly) closeSub();
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') bs[(i + (e.key === 'ArrowDown' ? 1 : bs.length - 1)) % bs.length]?.focus();
    else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && at?.parentElement?.matches('.mk-strip')) (((e.key === 'ArrowLeft' ? at.previousElementSibling : at.nextElementSibling) || at) as HTMLElement).focus();
    else if (e.key === 'ArrowRight' && at?.dataset.fly != null && !at.classList.contains('open')) at.click();
    else if (e.key === 'ArrowLeft' && at?.closest('.pk-fly')) (m.querySelector('.pk.open') as HTMLElement | null)?.click();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
}

export const menuHead = (icon: string, name: string, style = '') => `<div class="mh">${icon ? `<i class="mh-ic"${style ? ` style="${esc(style)}"` : ''}>${icon}</i>` : ''}<span class="mh-n">${esc(name)}</span></div>`;
export const band = (name: string) => `<div class="ml tb-rule">${esc(name)}</div>`;
export const subLabel = (name: string) => `<div class="ml tb-rule sublbl">${esc(name)}</div>`;
type Bands = { actions?: string; options?: string; buttons?: string; pick?: [string, string] | [string, string][]; other?: string };
export const bands = ({ actions, options, buttons, pick, other }: Bands): string =>
  ([['actions', actions], ['options', options], ['buttons', buttons], ...(Array.isArray(pick?.[0]) ? (pick as [string, string][]) : [pick as [string, string] | undefined]).map((p) => [p?.[0] || '', p?.[1]]), ['other', other]] as [string, string | undefined][]).map(([n, h]) => (h ? band(n) + h : '')).join('');
export const foldBands = (html: string, open: boolean, attr = 'data-mfold'): string =>
  !html ? '' : `${open ? html : ''}<div class="sep"></div><button class="mi m-fold${open ? ' open' : ''}" ${attr} aria-expanded="${open}"><i class="tb-ic">${ICONS.chevDown}</i><span class="mi-n">${open ? 'show less' : 'more'}</span></button>`;
export const chip = (text: string | string[]): string => {
  const keys = ([] as string[]).concat(text).filter(Boolean);
  return keys.length ? `<span class="kc">${keys.map((k) => `<kbd>${esc(k)}</kbd>`).join('')}</span>` : '';
};
export const keyChip = (id: string): string => chip(show(bound(id)));
export const miRow = (attrs: string, ic: string, label: string, key = '', tip = '', cls = '') => `<button class="mi${cls ? ' ' + cls : ''}" ${attrs}${tip ? ` title="${esc(label)}&#10;${esc(tip)}"` : ''}><i class="tb-ic">${ic}</i><span class="mi-n">${esc(label)}</span>${chip(key)}</button>`;
export const fileManager =(): string => (/mac/i.test(navigator.platform) ? 'Finder' : /win/i.test(navigator.platform) ? 'File Explorer' : 'the file manager');
export const extColors = (): string => `<button class="mi" data-fextcol title="Colours of each extension&#10;Opens Settings at the colour of each extension."><i class="tb-ic">${ICONS.drop}</i><span class="mi-n">Colours of each extension</span>${chip('›')}</button>`;
const GRIP = '<span class="tb-grip" title="Move&#10;Drag to change the order.">⠿</span>';
export const gripRow = (key: string, html: string) => `<div class="tb-ord" data-ord="${esc(key)}">${html}${GRIP}</div>`;
export const actRow = (key: string, html: string, act: string, grip = true) => `<div class="tb-ord tb-use"${grip ? ` data-ord="${esc(key)}"` : ''}>${html}${act}${grip ? GRIP : ''}</div>`;
export const openBtn = (k: string, id: string, sel: string, name: string) => `<button class="tb-open" data-use="${esc(k)}" data-use-i="${esc(id)}" data-use-sel="${esc(sel)}" title="Open ${name}&#10;Uses it from here, even while it's hidden.">open</button>`;
const useRow = (k: string, id: string, sel: string | undefined, name: string, html: string, grip: boolean) => {
  if (!sel || !pref('barmenu:open')) return grip ? gripRow(id ? `${k}:${id}` : k, html) : html;
  return actRow(id ? `${k}:${id}` : k, html, openBtn(k, id, sel, name), grip);
};
const onScreen = (el: Element | null | undefined): el is HTMLElement => !!el && el.getClientRects().length > 0;
const findIn = (from: Element | null | undefined, sel: string): HTMLElement | null => {
  for (let a = from?.isConnected ? from : null; a; a = a.parentElement) {
    const hit = a.querySelector<HTMLElement>(sel);
    if (hit) return hit;
  }
  return document.querySelector<HTMLElement>(sel);
};
const hit = (el: HTMLElement) => el.querySelector<HTMLElement>('[data-mode]') || el;
const opens = (el: Element) => el.hasAttribute('aria-expanded') || el.hasAttribute('aria-haspopup');
export function useBtn(b: HTMLElement, from: Element | null | undefined) {
  const k = b.dataset.use!, id = b.dataset.useI || '', sel = b.dataset.useSel!, mode = k === 'modesHidden', now = findIn(from, sel);
  if (onScreen(now) || (now && !mode && !opens(now))) return void hit(now).click();
  peek(k, id, true);
  requestAnimationFrame(() => {
    const el = findIn(from, sel);
    if (!el) {
      peek(k, id, false);
      return void tell(from, { title: "It can't open here", line: "This button isn't in this bar right now" });
    }
    el.classList.add('peek');
    hit(el).click();
    if (mode) peek(k, id, false);
    else if (!opens(el)) return void (el.classList.remove('peek'), peek(k, id, false));
    let seen = false;
    const t0 = Date.now(), stop = every(200, () => {
      const cur = findIn(from, sel), open = mode ? onScreen(cur) : cur?.getAttribute('aria-expanded') === 'true';
      seen ||= open;
      if (open || (!seen && Date.now() - t0 < 1500)) return void cur?.classList.add('peek');
      stop();
      for (const p of document.querySelectorAll('.peek')) p.classList.remove('peek');
      if (!mode) peek(k, id, false);
    });
  });
}
export function gripRuns(id: string, rows: { html: string; grip: boolean }[]): string {
  let out = '', run = '';
  const end = () => {
    if (run) out += `<div class="tb-ords" data-mv="${esc(id)}">${run}</div>`;
    run = '';
  };
  for (const r of rows) {
    if (r.grip) run += r.html;
    else end(), (out += r.html);
  }
  end();
  return out;
}

const BTN_MENUS: BtnMenu[] = [];
export function buttonMenu(sel: string, o: Omit<BtnMenu, 'sel'>) {
  BTN_MENUS.push({ sel, ...o });
}
let ctxAt: Element | null = null;
document.addEventListener('contextmenu', (e) => (ctxAt = e.target instanceof Element ? e.target : null), true);
const ownOf = (from: Element | null | undefined) => {
  for (const m of BTN_MENUS) {
    const el = from?.closest?.<HTMLElement>(m.sel);
    if (el) return { m, el };
  }
  return null;
};
export const ROW_IC: Record<string, () => string> = {
  'bar:off:usage': () => ICONS.usage, 'bar:off:timer': () => gem('timer'), 'bar:off:windows': () => ICONS.window, 'bar:off:update': () => ICONS.update, 'bar:off:hitch': () => ICONS.bug, 'bar:off:clips': () => ICONS.clip, 'forget:on': () => ICONS.bang,
  'chrow:off:attach': () => icon('image'), 'chrow:off:usage': () => ICONS.usageRing, 'chat:worktree': () => icon('branch'), 'chat:wtStrip': () => icon('branch'), 'chat:quota': () => icon('clock'), 'chrow:off:mode': () => icon('default'), 'chat:mic': () => icon('mic'), 'chat:hint': () => ICONS.at, 'chat:shrinkRow': () => icon('shrink'),
  'tbar:off:split': () => ICONS.splitRow, 'tbar:off:gclose': () => ICONS.x,
  'act:off:explorer': () => ICONS.explorer, 'act:off:git': () => ICONS.git, 'act:off:github': () => ICONS.pr, 'act:off:agent setup': () => ICONS.setup,
  'drafts:off:scratch': () => modeGem('scratch'), 'drafts:off:sketch': () => gem('sketch'),
  'qterm:off:term': () => gem('term'), 'qterm:off:pwsh': () => modeGem('pwsh'), 'qterm:off:agent': () => gem('ai'), 'qterm:off:newchat': () => gem('ai') + '<b class="qk-tag">+</b>',
  'barend:off:more': () => ICONS.newAny, 'barend:off:pins': () => ICONS.pin, 'barend:off:win': () => ICONS.window,
  'modesHidden:editor': () => modeGem('editor'), 'modesHidden:orch': () => modeGem('orch'), 'modesHidden:term': () => modeGem('term'),
  'switch:wkOn': () => workGem(), edWork: () => modeGem('editor'),
  'deck:markShow': () => ICONS.mark1, 'deck:noteShow': () => ICONS.note,
  foldAll: () => ICONS.foldAll, winSize: () => ICONS.window, 'win:every': () => ICONS.pin,
  'explorer:guides': () => ICONS.guides, 'explorer:away': () => ICONS.reveal,
  'wsx:off:new': () => ICONS.newFile, 'wsx:off:dir': () => ICONS.newFolder, 'wsx:off:fold': () => ICONS.foldAll, 'wsx:off:load': () => ICONS.reset,
  'setup:off:tag': () => ICONS.tag, 'setup:off:count': () => '<b class="tb-tx">3</b>', 'setup:off:account': () => ICONS.person, 'setup:off:add': () => '<b class="tb-tx">+</b>', 'setup:off:clear': () => ICONS.archive,
  'archive:off:show': () => ICONS.reveal, 'web:off:undo': () => ICONS.undo, 'web:off:reset': () => ICONS.defLayout, 'web:off:fit': () => ICONS.fit, 'web:off:home': () => ICONS.center, 'edits:strip': () => ICONS.editsList, 'chat:artifacts': () => gem('file'),
};
export const rowIcons = (m: Record<string, () => string>) => Object.assign(ROW_IC, m);
const MENU_IC: Record<string, () => string> = {
  bar: () => ICONS.dock, chrow: () => ICONS.toChat, quota: () => ICONS.toChat, tbar: () => ICONS.tab, drafts: () => ICONS.strip, modes: () => ICONS.modes, strip: () => ICONS.strip, tiles: () => gem('link'), txbar: () => gem('file'), fmt: () => ICONS.fmtBar, pad: () => gem('sketch'),
  explorer: () => ICONS.explorer, scm: () => ICONS.git, setup: () => ICONS.setup, usage: () => ICONS.usage, clips: () => ICONS.clip, settings: () => ICONS.settings, hgbar: () => ICONS.bug, forget: () => ICONS.bang, wsx: () => ICONS.explorer,
  orch: () => modeGem('orch'), ochead: () => modeGem('orch'), head: () => ICONS.header, qagent: () => gem('ai'), size: () => ICONS.window, quote: () => ICONS.toChat, edfoot: () => gem('scratch'), wspage: () => ICONS.workspaces, launch: () => ICONS.workspaces, browser: () => gem('link'), archive: () => gem('archive'), edits: () => ICONS.editsList, artifacts: () => gem('file'), web: () => gem('core'),
};
export const registerMenuIcon = (name: string, fn: () => string) => void (MENU_IC[name] = fn);
export const menuIcon = (name: string): string => MENU_IC[name]?.() || '';
const SEEN = new Map<string, string>();
function iconOf(key: string): string {
  const fixed = ROW_IC[key]?.();
  if (fixed) return fixed;
  const el = BTN_OF[key] ? document.querySelector(BTN_OF[key]) : null, svg = el?.querySelector('svg')?.outerHTML, txt = el?.textContent?.trim() || '';
  const got = svg || (txt && txt.length <= 2 ? `<b class="tb-tx">${esc(txt)}</b>` : '');
  if (got) SEEN.set(key, got);
  return SEEN.get(key) || '';
}
const keysOf = (menu: string) =>
  Object.entries(PREFS).filter(([, e]) => ([] as unknown[]).concat(e.menu).includes(menu)).flatMap(([k, e]) => (Array.isArray(e.def) ? (e.items || []).map(([id]) => `${k}:${id}`) : [k]));
function orderOf(menu: string): string[] {
  const def = BAR_ORDER[menu] || [], last = BAR_LAST[menu] || [], at = (k: string) => (def.includes(k) ? def.indexOf(k) : def.length);
  const keys = keysOf(menu).filter((k) => BTN_OF[k]).map((k, i) => ({ k, i })).sort((a, b) => at(a.k) - at(b.k) || a.i - b.i).map((x) => x.k), saved: string[] = (store.get('bar:order', {})[BAR_SHARE[menu] || menu] || []).filter((k: string) => keys.includes(k));
  for (const [i, k] of keys.entries()) if (!saved.includes(k)) saved.splice(i ? saved.indexOf(keys[i - 1]) + 1 : 0, 0, k);
  const own = (k: string) => PREFS[k.split(':').slice(0, 2).join(':')]?.group === 'own', mine = keys.filter(own), rest = saved.filter((k) => !last.includes(k) && !own(k)), m = rest.indexOf('deck:more');
  rest.splice(m < 0 ? rest.length : m, 0, ...mine);
  return [...rest, ...saved.filter((k) => last.includes(k))];
}
export const menuButtons = (menu: string): string[] => orderOf(menu);
type HideRow = { key: string; html: string; raw: string; group: string; sub: string; btn: boolean; grip: boolean };
export function hideMenu(x: number, y: number, menu: string, opts: HideOpts = {}) {
  const { fixed = [], onPick, up, again = true, place, only } = opts;
  const { acts = '', opts: more = '', pick, other = '', move, items, seq, name, ic } = { ...opts, ...(opts.remake?.() || {}) };
  const at0 = opts.from === undefined ? ctxAt : opts.from, own = ownOf(at0), from = own?.el || at0;
  const here = menu ? Object.entries<any>(PREFS).filter(([k, e]) => ([] as unknown[]).concat(e.menu).includes(menu) && (!e.when || e.when()) && (!only || only(k))) : [];
  const order = seq || (menu ? orderOf(menu) : []);
  const mover = move || (ORDERS.some((o) => o.menu === menu) ? (keys: string[]) => setBarOrder(menu, keys) : null);
  const rows: HideRow[] = [];
  let group = '', sub = '', btn = false;
  const row = (key: string, on: unknown, attrs: string, label: string, off: boolean, tip: string, ic?: string) => {
    const last = !!BAR_LAST[menu]?.includes(key), say = last ? "It stays in the corner; it can't be hidden." : tip, grip = btn && !!mover && order.includes(key) && !last;
    const html = topRow(!!on, attrs + (say ? ` title="${label}&#10;${esc(say)}"` : ''), ic || iconOf(key), label, '', off);
    const [pk, pi = ''] = attrs.match(/data-pk="([^"]*)"(?: data-pi="([^"]*)")?/)!.slice(1), use = (g: boolean) => (btn ? useRow(pk, pi, BTN_OF[key], label, html, g) : g ? gripRow(key, html) : html);
    rows.push({ key, group, sub, btn, grip, raw: use(false), html: use(grip) });
  };
  const listOf = (e: Pref) => (e.list ? e.list(from) : items || e.items || []);
  for (const [key, e] of here) {
    group = e.group || '';
    sub = '';
    if (!Array.isArray(e.def)) {
      btn = !!BTN_OF[key] && e.group !== 'part';
      row(key, saved(key, place), `data-pk="${key}"`, esc(e.item || e.label), !!e.fixed, e.desc || '');
    } else
      for (const [id, label] of listOf(e)) {
        sub = e.parts?.[id] || '';
        btn = !!BTN_OF[`${key}:${id}`] || !!e.list || !!seq;
        row(`${key}:${id}`, fixed.includes(id) || !savedOff(key, id), `data-pk="${key}" data-pi="${esc(id)}"`, esc(label), fixed.includes(id), e.tips?.[id] || '', e.icon?.(id, from));
      }
  }
  const at = (k: string) => (order.includes(k) ? order.indexOf(k) : -1);
  const sorted = rows.map((r, i) => ({ ...r, i })).sort((a, b) => (at(a.key) < 0 || at(b.key) < 0 ? a.i - b.i : at(a.key) - at(b.key)));
  const runs = new Map<string, number>(), runKey = (r: HideRow) => `${r.btn}|${r.group}|${r.sub}`;
  for (const r of sorted) if (r.grip) runs.set(runKey(r), (runs.get(runKey(r)) || 0) + 1);
  for (const r of sorted) if (r.grip && runs.get(runKey(r))! < 2) (r.grip = false), (r.html = r.raw);
  const part = (list: HideRow[]) => [...new Set(list.map((r) => r.sub))].map((n) => (n ? subLabel(n) : '') + gripRuns('m', list.filter((r) => r.sub === n))).join('');
  const ownKey = own && Object.keys(BTN_OF).find((k) => BTN_OF[k] === own.m.sel);
  const head = own ? menuHead(own.m.icon?.() || (ownKey ? iconOf(ownKey) : ''), own.m.name) : menuHead(ic ?? (MENU_IC[menu]?.() || ''), name || MENUS[menu] || menu);
  const ownActs = own?.m.rows(own.el) || '';
  const html = head + bands({
    actions: ownActs && acts ? `${ownActs}<div class="sep"></div>${acts}` : ownActs + acts,
    options: (own?.m.opts?.(own.el) || '') + part(sorted.filter((r) => !r.btn)) + more,
    buttons: part(sorted.filter((r) => r.btn)),
    pick: pick || own?.m.band?.(own.el),
    other,
  });
  const again2 = () => hideMenu(x, y, menu, { ...opts, from });
  popMenu(x, y, html, (b) => {
    const { pk, pi } = b.dataset, e = PREFS[pk as string];
    if ('bm' in b.dataset && own) return own.m.pick(b, own.el);
    if ('use' in b.dataset) return useBtn(b, from);
    if (!pk) return onPick?.(b);
    if (pi == null) return setAt(pk, place, !saved(pk, place));
    const off = !savedOff(pk, pi);
    setOff(pk, pi, off);
    e.picked?.(pi, !off);
    if (e.on) setSave(`${b.textContent!.trim()}: ${off ? e.off : e.on}`);
  }, up);
  if (again) keepMenu(again2);
  if (mover) moveMenu('m', mover);
}

export function offClasses(key: string, prefix: string) {
  const paint = () => PREFS[key].items!.forEach(([id]) => document.documentElement.classList.toggle(`no-${prefix}-${id}`, isOff(key, id)));
  paint();
  onPref(key, paint);
}

export const copyHook = { row: (): string => '', pick: (_b: HTMLElement): boolean => false, ref: (): string => '', count: (_r: TopRowRef): number | null => null, put: (_r: TopRowRef): unknown => undefined };
export const useCopyHook = (h: typeof copyHook) => Object.assign(copyHook, h);
export const topRow = (on: boolean, attrs: string, icon: string, label: string, end = '', off = false) =>
  `<button class="mi pick chk tb-row${on ? ' on' : ''}" ${attrs}${off ? ' disabled' : ''}><i class="tb-ic">${icon}</i><span class="nm">${label}</span>${end}</button>`;
const ORDERS: { sel: string; menu: string; flat?: boolean }[] = [];
let ALL_BARS = '';
function orderBar(bar: Element, menu: string, flat = false) {
  const order = orderOf(menu);
  if (order.length < 2) return;
  if (flat) {
    const last = BAR_LAST[menu] || [];
    order.forEach((k, i) => {
      const el = bar.querySelector<HTMLElement>(BTN_OF[k]);
      if (!el) return;
      el.style.order = String(last.includes(k) ? 999 : i + 1);
      if (last.includes(k)) return;
      el.dataset.bo = `${menu} ${k}`;
      el.dataset.flat = '';
    });
    return;
  }
  if (bar.querySelector('.sorting') || bar.matches('.sorting')) return;
  for (const k of order) {
    const el = bar.querySelector<HTMLElement>(BTN_OF[k]);
    if (el) el.dataset.bo = `${menu} ${k}`;
  }
  const slots = slotsOf(bar, menu);
  groupsOf(menu, slots.length).forEach((keys, i) => {
    const { box, at } = slots[i];
    let cur: Node | null = at;
    for (const k of keys) {
      const el = bar.querySelector<HTMLElement>(BTN_OF[k]);
      if (!el || el.parentNode !== box) continue;
      const want = cur ? cur.nextSibling : box.firstChild;
      if (want !== el) box.insertBefore(el, want);
      cur = el;
    }
  });
}
type Slot = { box: Element; at: Element | null };
const SLOTS = new WeakMap<Element, Slot[]>(), HOME_GROUP: Record<string, Record<string, number>> = {};
function slotsOf(bar: Element, menu: string): Slot[] {
  const had = SLOTS.get(bar);
  if (had && had.every((s) => s.box.isConnected && bar.contains(s.box) && (!s.at || s.at.parentNode === s.box))) return had;
  const slots: Slot[] = [], home: Record<string, number> = {};
  for (const k of orderOf(menu)) {
    const el = bar.querySelector<HTMLElement>(BTN_OF[k]);
    if (!el?.parentElement) continue;
    const box = el.parentElement, at = wallOf(el, isBo);
    let i = slots.findIndex((s) => s.box === box && s.at === at);
    if (i < 0) i = slots.push({ box, at }) - 1;
    home[k] = i;
  }
  const order = (a: Slot, b: Slot) => {
    const x = a.at || a.box, y = b.at || b.box;
    return x === y ? 0 : a.box === b.box && !a.at ? -1 : a.box === b.box && !b.at ? 1 : x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
  };
  const sorted = [...slots].sort(order);
  for (const k of Object.keys(home)) home[k] = sorted.indexOf(slots[home[k]]);
  if (!had) HOME_GROUP[menu] ||= home;
  SLOTS.set(bar, sorted);
  return sorted;
}
function groupsOf(menu: string, n: number): string[][] {
  const flat = orderOf(menu), home = HOME_GROUP[menu] || {};
  const saved: string[] = store.get('bar:order', {})[BAR_SHARE[menu] || menu] || [];
  const byHome = () => Array.from({ length: n }, (_, i) => flat.filter((k) => (home[k] ?? 0) === i));
  if (!saved.includes('|')) return byHome();
  const groups: string[][] = [[]];
  for (const k of saved) k === '|' ? groups.push([]) : flat.includes(k) && groups.at(-1)!.push(k);
  if (groups.length !== n) return byHome();
  for (const k of flat) if (!groups.some((g) => g.includes(k))) groups[Math.min(home[k] ?? 0, n - 1)].push(k);
  return groups;
}
function setBarGroups(bar: Element, box: Element, moved: string[][]) {
  const [menu] = bar.querySelector<HTMLElement>('[data-bo]')!.dataset.bo!.split(' ');
  const slots = slotsOf(bar, menu), mine = slots.map((s, i) => (s.box === box ? i : -1)).filter((i) => i >= 0);
  const groups = groupsOf(menu, slots.length), shown = new Set(moved.flat());
  mine.forEach((gi, j) => {
    const want = moved[j] || [], out: string[] = [];
    let w = 0;
    for (const k of groups[gi]) if (!shown.has(k)) out.push(k);
    else if (w < want.length) out.push(want[w++]);
    groups[gi] = [...out, ...want.slice(w)];
  });
  for (const [gi, g] of groups.entries()) if (!mine.includes(gi)) groups[gi] = g.filter((k) => !shown.has(k));
  store.set('bar:order', { ...store.get('bar:order', {}), [menu]: groups.flatMap((g, i) => (i ? ['|', ...g] : g)) });
  orderAll(menu);
}
const barSlots = (box: Element): (Element | null)[] | null => {
  const o = ORDERS.find((x) => box.closest(x.sel)), bar = o && box.closest(o.sel);
  if (!o || !bar) return null;
  return slotsOf(bar, o.menu).filter((s) => s.box === box).map((s) => s.at);
};
const orderAll = (menu?: string) => ORDERS.filter((o) => !menu || o.menu === menu).forEach((o) => document.querySelectorAll(o.sel).forEach((b) => orderBar(b, o.menu, o.flat)));
let todo = new Set<Element>(), soon = 0;
new MutationObserver((recs) => {
  if (!ORDERS.length) return;
  const all = ALL_BARS, seen = new Set<Node>();
  for (const r of recs) {
    let added = false;
    for (const n of r.addedNodes) {
      if (!(n instanceof Element)) continue;
      added = true;
      if (n.matches(all)) todo.add(n);
      else if (n.firstElementChild) n.querySelectorAll(all).forEach((x) => todo.add(x));
    }
    if (!added || seen.has(r.target)) continue;
    seen.add(r.target);
    const b = (r.target as Element).closest?.(all);
    if (b) todo.add(b);
  }
  if (todo.size && !soon)
    soon = requestAnimationFrame(() => {
      const bars = todo;
      todo = new Set();
      soon = 0;
      for (const b of bars) if (b.isConnected) for (const o of ORDERS) if (b.matches(o.sel)) orderBar(b, o.menu, o.flat);
    });
}).observe(document.body, { childList: true, subtree: true });
export const barOrder = (menu: string) => orderOf(menu).filter((k) => !BAR_LAST[menu]?.includes(k));
export const resetBarOrder = (menu: string) => {
  const { [menu]: _, ...rest } = store.get('bar:order', {});
  store.set('bar:order', rest);
  orderAll(menu);
};
const keepOrder = (all: HTMLElement[]) => {
  const [menu] = all[0].dataset.bo!.split(' ');
  setBarOrder(menu, all.map((el) => el.dataset.bo!.split(' ')[1]));
};
const keepGroups = (all: HTMLElement[], _to: number, groups: HTMLElement[][]) => {
  const box = all[0].parentElement!, o = ORDERS.find((x) => box.closest(x.sel)), bar = o && box.closest(o.sel);
  if (!bar) return keepOrder(all);
  setBarGroups(bar, box, groups.map((g) => g.map((el) => el.dataset.bo!.split(' ')[1])));
};
export function setBarOrder(menu: string, moved: string[]) {
  const order = orderOf(menu);
  const slots = order.map((k, i) => (moved.includes(k) ? i : -1)).filter((i) => i >= 0);
  slots.forEach((s, i) => (order[s] = moved[i]));
  store.set('bar:order', { ...store.get('bar:order', {}), [menu]: order });
  orderAll(menu);
}
const awayTell = (ev: PointerEvent | null) => tell(ev ? document.body : null, { title: 'It moves only along its own bar' });
sortable(document, { item: '[data-bo]:not([hidden], [data-flat])', groups: barSlots, drop: keepGroups, away: awayTell });
document.addEventListener('pointerdown', (e) => {
  const el = (e.target as Element).closest?.<HTMLElement>('[data-bo][data-flat]');
  const menu = el?.dataset.bo!.split(' ')[0], o = ORDERS.find((x) => x.menu === menu && x.flat), bar = o && el!.closest(o.sel);
  if (!el || !bar || e.button !== 0) return;
  const mine = () => [...bar.querySelectorAll<HTMLElement>('[data-bo][data-flat]')].filter((x) => x.dataset.bo!.startsWith(menu + ' ') && x.getClientRects().length).sort((a, b) => +a.style.order - +b.style.order);
  const home = mine(), x0 = e.clientX, y0 = e.clientY;
  let on = false, now = home;
  const put = (seq: HTMLElement[]) => {
    if (seq.every((x, i) => x === now[i])) return;
    const slots = home.map((x) => +x.style.order).sort((a, b) => a - b);
    flipMove(home, () => seq.forEach((x, i) => (x.style.order = String(slots[i]))), el);
    now = seq;
  };
  const out = (ev: PointerEvent) => {
    const r = bar.getBoundingClientRect();
    return ev.clientX < r.left - 24 || ev.clientX > r.right + 24 || ev.clientY < r.top - 24 || ev.clientY > r.bottom + 24;
  };
  let ghost: ReturnType<typeof dragGhost> | null = null;
  const frame = Object.assign(document.createElement('div'), { className: 'dg-grp' });
  const paintFrame = (hot: boolean) => {
    const bs = home.map(layoutBox);
    if (!frame.isConnected) document.body.append(frame);
    frame.classList.toggle('hot', hot);
    Object.assign(frame.style, { left: `${Math.min(...bs.map((b) => b.left))}px`, top: `${Math.min(...bs.map((b) => b.top))}px`, width: `${Math.max(...bs.map((b) => b.right)) - Math.min(...bs.map((b) => b.left))}px`, height: `${Math.max(...bs.map((b) => b.bottom)) - Math.min(...bs.map((b) => b.top))}px` });
  };
  const move = (ev: PointerEvent) => {
    if (!on) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      on = true;
      bar.classList.add('sorting');
      setSortBox(bar);
      ghost = dragGhost(el, el.parentElement!, x0, y0);
      el.classList.add('ph', 'dg-ph');
    }
    ghost!.move(ev.clientX, ev.clientY);
    const [gx] = ghost!.centre(ev.clientX, ev.clientY);
    if (out(ev)) {
      bar.classList.add('out');
      awayTell(ev);
      put(home);
      paintFrame(false);
    } else {
      bar.classList.remove('out');
      const rest = home.filter((x) => x !== el), to = rest.filter((x) => { const b = layoutBox(x); return (b.left + b.right) / 2 < gx; }).length;
      put([...rest.slice(0, to), el, ...rest.slice(to)]);
      paintFrame(true);
    }
  };
  const end = (ok: boolean, ev: PointerEvent) => {
    if (!on) return;
    holdClicks();
    const back = !ok || out(ev);
    frame.remove();
    awayTell(null);
    bar.classList.remove('sorting', 'out');
    if (sortBoxNow() === bar) setSortBox(null);
    if (back) put(home);
    ghost!.glide(el, () => {
      el.classList.remove('ph', 'dg-ph');
      if (!back && !now.every((x, i) => x === home[i])) keepOrder(now);
    });
  };
  track(e, { move, end, esc: () => true });
});

const BARS: { sel: string; menu: BarMenu; opts: BarOpts }[] = [];
const NOTHING = { title: 'Nothing to hide on this bar', ms: 2500 };
export function barMenu(sel: string, menu: BarMenu, opts: BarOpts = {}) {
  BARS.push({ sel, menu, opts });
  const o = opts.order ?? (typeof menu === 'string' ? menu : '');
  if (!o || ORDERS.some((x) => x.sel === sel)) return;
  ORDERS.push({ sel, menu: o, flat: opts.flat });
  ALL_BARS = ORDERS.map((x) => x.sel).join(',');
  if (ORDERS.length === 1) setTimeout(() => orderAll());
}
document.addEventListener('contextmenu', (e) => {
  if (e.defaultPrevented || !(e.target instanceof Element)) return;
  const text = e.target.closest('input, textarea, select, [contenteditable="true"]');
  for (let el: Element | null = e.target; el && el !== document.documentElement; el = el.parentElement) {
    const b = BARS.findLast((b) => el!.matches(b.sel));
    if (!b) continue;
    const { skip, make, open, at, ...o } = b.opts;
    if (open && !text && !(skip && e.target.closest(skip))) {
      e.preventDefault();
      return open(el as HTMLElement, e);
    }
    const menu = typeof b.menu === 'function' ? b.menu(el as HTMLElement, e) : b.menu;
    if (menu == null || text || (skip && e.target.closest(skip))) return;
    e.preventDefault();
    if (!menu && !ownOf(e.target)) return tell(el, NOTHING);
    return hideMenu(e.clientX, e.clientY, menu, { ...(make ? make(el as HTMLElement, e) : o), ...(at ? { place: at(el as HTMLElement) } : {}), ...(make ? { remake: () => make(el as HTMLElement, e) } : {}) });
  }
  if (!text && ownOf(e.target)) {
    e.preventDefault();
    hideMenu(e.clientX, e.clientY, '');
  }
});

const accents = () => {
  paintNewBtn();
  document.documentElement.classList.toggle('accent-lines', !!pref('accentTurnLines'));
};
accents();
onPref('accentNewBtn', () => {
  const on = !!pref('accentNewBtn'), cur = String(pref('newbtn:color') || '').trim().toLowerCase();
  if (on && cur !== 'accent') setPref('newbtn:color', 'accent');
  else if (!on && cur === 'accent') setPref('newbtn:color', '');
  paintNewBtn();
});
onPref('newbtn:color', paintNewBtn);
onPref('newbtn:big', () => {
  clearBigFamily((k) => k === 'list:newchat' || k === 'btn:newchat' || k.startsWith('btn:newchat~'));
  paintNewBtn();
});
onPref('ue:big', () => clearBigFamily((k) => k === 'btn:ue' || k.startsWith('btn:ue~')));
onPref('slot:big', paintNewBtn);
onPref('accentTurnLines', accents);
const placeClass = (key: string, place: string) => `off-${key.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${place}`;
const PLACED = Object.keys(PREFS).filter((k) => PREFS[k].places);
const paintPlaces = () => PLACED.forEach((k) => PREFS[k].places!.forEach((p) => document.documentElement.classList.toggle(placeClass(k, p), !pref(k, p))));
paintPlaces();
PLACED.forEach((k) => onPref(k, paintPlaces));
