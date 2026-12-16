import { colorRow, flyFocus, focusInMenu, inMenu, reopenMenu, setSlotColor, slotColor, trayName } from '../base/controls.ts';
import { onPref, pref } from '../base/prefs.ts';
import { esc } from '../base/text.ts';
import { col, onTheme } from '../base/theme.ts';
import { baseOf, onHomed } from './slots.ts';

const SURF = ':is(#switch, #dash > .slots)';
const OWN_LOOK = ['btn:newchat', 'btn:ue'];
let ref = '', fly = '';

document.addEventListener('contextmenu', (e) => {
  const nav = (e.target as Element).closest?.<HTMLElement>('.sv[data-ref]');
  const r = nav?.closest(SURF) ? nav.dataset.ref! : '';
  ref = r.startsWith('btn:') && !OWN_LOOK.includes(baseOf(r)) ? r : '';
  fly = '';
}, true);
document.addEventListener('pointerdown', (e) => {
  if (!inMenu(e.target)) ref = '';
}, true);

const navOf = (r: string) => document.querySelector<HTMLElement>(`${SURF} .sv[data-ref="${CSS.escape(r)}"]`);

export function colorRows(): string {
  if (!ref || !pref('btncolor:on')) return '';
  const own = slotColor(ref), icon = navOf(ref)?.querySelector('svg')?.outerHTML || '';
  return colorRow({ k: 'bc', label: 'color', tip: "the color of its icon", chip: `<i class="pk-ic sw-ic"${own ? ` style="--ly-c:${esc(col(own))}"` : ''}>${icon}</i>`, now: own ? trayName(own) : "the theme's", attr: 'bc', cls: 'sw-ic', dfltCls: 'sw-ic', dfltTip: "The theme's color. The default.", dfltStyle: '', style: (h) => `--ly-c:${col(h)}`, icon }, own, fly);
}
export function pickColor(b: HTMLElement): boolean {
  const d = b.dataset;
  if (!ref) return false;
  if (d.fly === 'bc') {
    fly = fly ? '' : 'bc';
    reopenMenu();
    if (fly) flyFocus()?.focus();
    else focusInMenu('[data-fly="bc"]');
    return true;
  }
  if (d.bc == null) return false;
  setSlotColor(ref, d.bc || null);
  reopenMenu();
  flyFocus()?.focus();
  return true;
}

function paint() {
  for (const nav of document.querySelectorAll<HTMLElement>(`${SURF} .sv[data-ref]`)) {
    const c = slotColor(nav.dataset.ref!);
    if (c) {
      nav.style.setProperty('--bc', col(c));
      nav.dataset.bc = '';
    } else if ('bc' in nav.dataset) {
      nav.style.removeProperty('--bc');
      delete nav.dataset.bc;
    }
  }
}
onHomed(paint);
onPref('slot:color', paint);
onTheme(paint);
