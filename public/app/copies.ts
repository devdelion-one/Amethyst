import { ICONS, inMenu, useCopyHook } from '../base/controls.ts';
import { TOPBAR } from './topbar.ts';
import type { TopRowRef } from './topbar.ts';
import { tell } from '../base/notify.ts';
import { setOff, setPref } from '../base/prefs.ts';
import { $ } from '../base/util.ts';
import { drawBtn } from '../base/railbtn.ts';
import { colorRows, pickColor } from './btncolor.ts';
import { allRefs, railViews, redrawSwitch, shownRefs, useSlotCopy } from './modes.ts';
import { toggleQuickPin } from './quick.ts';
import { baseOf, copyable, dropCopy, isCopy, newCopy, onHomed, placeAt, placedOf, railSel, refOfSel } from './slots.ts';

const SURF = ':is(#switch, #dash > .slots)';
const baseRef = (r: TopRowRef) => (r.k === 'quick' ? `pin:${r.id}` : r.k === 'modesHidden' ? railViews().find((v) => v.kind === r.id && !isCopy(v.ref))?.ref || '' : refOfSel(r.sel));
const shown = (ref: string) => !!railViews().find((v) => v.ref === ref)?.shown;

function count(r: TopRowRef) {
  const base = baseRef(r);
  if (!base || !copyable(base)) return null;
  return shown(base) ? placedOf(base).length : 0;
}
function put(r: TopRowRef, at: { s: number; side: 'rail' | 'dash' } | null) {
  const base = baseRef(r);
  if (!shown(base)) {
    if (at) placeAt(base, at.s, allRefs(), shownRefs(), at.side);
    if (r.k === 'quick') return toggleQuickPin(r.id);
    return r.id ? setOff(r.k, r.id, false) : setPref(r.k, true);
  }
  const ref = newCopy(base), refs = [...allRefs(), ref], on = shownRefs();
  if (!(at ? placeAt(ref, at.s, refs, on, at.side) : placeAt(ref, 0, refs, on, 'rail'))) return tell($('#switch'), { title: 'No free cell', line: 'Make the window bigger or remove a button first', ms: 2500 });
  redrawSwitch();
}
useSlotCopy({ count, put });

function hide(ref: string) {
  const base = baseOf(ref);
  if (base.startsWith('pin:')) return toggleQuickPin(base.slice(4));
  if (!base.startsWith('btn:')) return setOff('modesHidden', base.slice(0, base.indexOf(':')), true);
  const r = TOPBAR.flatMap((g) => g.rows).find((x) => x.sel === railSel(base));
  if (r) r.id ? setOff(r.k, r.id, true) : setPref(r.k, false);
}
function remove(ref: string) {
  if (dropCopy(ref)) return redrawSwitch();
  hide(ref);
}

let target = '';
document.addEventListener('contextmenu', (e) => {
  const nav = (e.target as Element).closest?.<HTMLElement>('.sv[data-ref]');
  const ref = nav?.closest(SURF) ? nav.dataset.ref! : '';
  target = ref && copyable(ref) ? ref : '';
}, true);
document.addEventListener('pointerdown', (e) => {
  if (!inMenu(e.target)) target = '';
}, true);
useCopyHook({
  row: () => {
    if (!target) return colorRows();
    const more = placedOf(baseOf(target)).length > 1;
    const tip = more ? 'Remove this one\nTakes this one off. The others stay.' : 'Remove this one\nIt is the only one, so the button is hidden. Right-click an empty cell of the rail or dashboard to put it back.';
    return `<button class="mi" data-rmcopy title="${tip}"><i class="tb-ic">${ICONS.x}</i><span class="mi-n">remove this one</span></button>` + colorRows();
  },
  pick: (b) => {
    if (pickColor(b)) return true;
    if (!('rmcopy' in b.dataset) || !target) return false;
    remove(target);
    target = '';
    return true;
  },
  ref: () => target,
  count,
  put: (r) => put(r, null),
});

function fill() {
  for (const nav of document.querySelectorAll<HTMLElement>(`${SURF} .sv.sb[data-ref]`)) {
    const ref = nav.dataset.ref!, base = baseOf(ref), sel = railSel(base);
    if (!sel) continue;
    if (!isCopy(ref)) {
      nav.querySelectorAll(':scope > [data-copy]').forEach((c) => c.remove());
      continue;
    }
    if (nav.firstElementChild) continue;
    const b = drawBtn(sel.slice(1), base);
    if (b) nav.append(b);
  }
}
onHomed(fill);
