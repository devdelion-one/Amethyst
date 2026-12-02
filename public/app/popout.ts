import { mode, S } from '../base/model.ts';
import type { Target } from '../base/links.ts';
import { undoer } from '../base/undo.ts';
import { setSave } from '../base/util.ts';
import { address, freeNumber, send } from '../base/windows.ts';
import { closing, dropTabs, fileTab, giveAway, lastEd, movable, showEditor, storeTab, tab, tabById } from './tabs.ts';

export async function popOut(id: string, x: number, y: number) {
  if (!movable(id) || !S.pid) return;
  const n = await openWindow(x - 120, y - 20);
  if (!n || !movable(id)) return;
  storeTab(n, tabById(id)!);
  giveAway(id);
}
export async function openInWindow(t: Target | null | undefined) {
  const th = t?.rel != null ? S.thoughts.get(t.rel) : null;
  const it = t?.kind === 'web' ? { ...tab('browser'), url: t.url } : th ? fileTab(th) : t?.kind === 'path' && !t.dir && t.abs && !t.abs.startsWith('~') ? { ...tab('ext'), abs: t.abs } : null;
  const n = it && (await openWindow());
  if (n) storeTab(n, it);
}
let winClaimer: ((n: number, bounds: { x: number; y: number; width: number; height: number } | null) => Promise<boolean>) | null = null;
export function setWindowClaimer(fn: typeof winClaimer) {
  winClaimer = fn;
}
export async function openWindow(x?: number | null, y?: number | null, { w: width = 960, h: height = 720, pop = false, more = '' } = {}) {
  const n = await freeNumber(pop);
  if (!pop) dropTabs(n);
  if (!pop && !more && winClaimer) {
    const bounds = x == null ? null : { x: Math.round(x), y: Math.round(y!), width: Math.round(width), height: Math.round(height) };
    if (await winClaimer(n, bounds)) return n;
  }
  const at = x == null ? '' : `left=${Math.round(x)},top=${Math.round(y!)},`;
  const w = window.open(address(n, S.wid, S.pid, pop, more), '_blank', `popup,${at}width=${Math.round(width)},height=${Math.round(height)}`);
  if (!w && !window.amethyst?.desktop) return setSave('the browser blocked the new window: allow pop-ups for this page', true), 0;
  return n;
}
undoer('window', {
  there: (d) => !d.ids.length || mode() === 'editor',
  go: () => showEditor(lastEd() || ''),
  async undo(d) {
    const ids = d.ids.filter(movable), gone = d.gone || [], n = (ids.length || gone.length) && (await openWindow());
    if (!n) return false;
    for (const t of gone) storeTab(n, t);
    for (const id of ids) {
      storeTab(n, tabById(id)!);
      giveAway(id);
    }
    d.n = n;
  },
  redo(d) {
    closing(d.n, d);
    send('close', { win: d.n });
  },
});
