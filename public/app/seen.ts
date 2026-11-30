import { api } from '../base/model.ts';
import { quietly } from '../base/util.ts';

export const isSelected = (el: Element): boolean => !!el.closest('.dk-cell.sel, .grp.on');

const REPLAY_MS = 3000;
const lastPress = { at: 0, t: null as Element | null };
const pressed = (e: Event) => Object.assign(lastPress, { at: Date.now(), t: e.target instanceof Element ? e.target : null });
document.addEventListener('pointerdown', pressed, true);
document.addEventListener('keydown', pressed, true);
export function seenWhenPicked(el: Element, idOf: () => string | null | undefined): { due(): void; stop(): void } {
  const born = Date.now();
  let due = false, picked = false, closing = false, on = false, first = false, replay = false, gone = false, pressing = false;
  const shown = () => el.checkVisibility({ visibilityProperty: true });
  const isPicked = () => isSelected(el) && shown();
  const openedHere = () => Date.now() - lastPress.at < REPLAY_MS && !!lastPress.t && !!el.closest('.deck, .grp')?.contains(lastPress.t);
  const tell = () => {
    if (!due || !idOf()) return;
    due = false;
    off();
    quietly(api('POST', '/api/agents/seen', { id: idOf() }));
  };
  const look = () => {
    if (closing) return;
    const sel = isSelected(el), now = sel && shown();
    if (first) {
      first = false;
      picked = sel;
      if (now && replay) tell();
      return;
    }
    if (now && !picked) tell();
    picked = sel;
  };
  const focused = () => {
    if (!pressing) look();
  };
  const press = ({ target: t, button }: { target: any; button: number }) => {
    if (!t.closest) return;
    if (button === 1 || t.closest('[data-dk-out],[data-dk-end],[data-tabx]')) {
      closing = true;
      return void setTimeout(() => ((closing = false), (picked = isPicked())));
    }
    const tab = t.closest('.tab');
    const hit = el.contains(t) || t.closest('.dk-cell')?.contains(el) || t.closest('[data-dk-agent]')?.dataset.dkAgent === idOf();
    pressing = true;
    const up = () => {
      pressing = false;
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', up, true);
      setTimeout(() => {
        const ownTab = tab?.classList.contains('on') && tab.closest('.grp')?.contains(el);
        if ((hit || ownTab) && shown()) tell();
        else if (due) look();
      });
    };
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', up, true);
  };
  const io = new IntersectionObserver(look);
  function off() {
    if (!on) return;
    on = false;
    io.disconnect();
    document.removeEventListener('pointerdown', press, true);
    document.removeEventListener('focusin', focused);
  }
  return {
    due() {
      if (gone) return;
      due = true;
      first = true;
      replay = Date.now() - born < REPLAY_MS && openedHere();
      io.unobserve(el);
      io.observe(el);
      if (on) return;
      on = true;
      document.addEventListener('pointerdown', press, true);
      document.addEventListener('focusin', focused);
    },
    stop() {
      gone = true;
      off();
    },
  };
}
