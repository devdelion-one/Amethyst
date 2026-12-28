import { showErr } from '../base/util.ts';
import { esc } from '../base/text.ts';
import { api, S } from '../base/model.ts';
import { patchMeta } from './load.ts';
import { colorRow, ICONS, MARK_NOS, markName, trayName } from '../base/controls.ts';
import { gem } from '../base/kinds.ts';
import { col } from '../base/theme.ts';
import { page } from '../base/page.ts';

type StyleItem = { kind: string; path: string };
type Item = StyleItem;

const target = (it: Item) => (it.kind === 'dir' ? S.dirs.get(it.path) : S.thoughts.get(it.path));

function setFileStyle(items: Item[], patch: Record<string, unknown>) {
  const puts: Promise<unknown>[] = [];
  for (const it of items) {
    if (!patchMeta(it.kind, it.path, patch)) continue;
    puts.push(api('PUT', '/api/meta', { path: it.path, kind: it.kind, patch }).catch(showErr));
  }
  page.render();
  Promise.all(puts).then(() => page.reload()).catch(showErr);
}

export function markRow(mark: number, fly: string, label: string, tip: string, tint = ''): string {
  const none = '<i class="pk-ic"><i class="pk-none"></i></i>', style = tint ? ` style="color:${esc(tint)}"` : '', mk = (n: number) => `<i class="pk-ic mk-d m${n}"${style}>${ICONS['mark' + n]}</i>`;
  const marks = `<button class="sw-mk dft${mark ? '' : ' on'}" data-fs-mark="0" aria-label="None: no ${esc(label)}. The default.">${none}</button>` + MARK_NOS.map((n) => `<button class="sw-mk fmk mk-d m${n}${mark === n ? ' on' : ''}" data-fs-mark="${n}" aria-label="${esc(markName(n))}"${style}>${ICONS['mark' + n]}</button>`).join('');
  return colorRow({ k: 'fsm', label, tip, ic: ICONS.mark2, chip: mark ? mk(mark) : none, now: mark ? markName(mark) : 'none', attr: 'fs-mark', cls: '', dfltCls: '', dfltTip: '', dfltStyle: '', style: () => '', icon: '', grid: marks }, mark ? String(mark) : null, fly);
}
export function styleRows(items: Item[], fly: string): string {
  const metas = items.map((it) => target(it)?.meta || {}), one = metas.length === 1 ? metas[0] : null;
  const color = (one?.color as string | undefined) || null, mark = (one?.mark as number | undefined) || 0, glyph = items[0]?.kind === 'dir' ? gem('folder') : gem('file');
  return colorRow({ k: 'fsc', label: 'color', tip: 'the color of its icon and name', chip: `<i class="pk-ic sw-ic"${color ? ` style="--ly-c:${esc(col(color))}"` : ''}>${glyph}</i>`, now: color ? trayName(color) : "the theme's", attr: 'fs-color', cls: 'sw-ic', dfltCls: 'sw-ic', dfltTip: "The theme's color. The default.", dfltStyle: '', style: (h) => `--ly-c:${col(h)}`, icon: glyph }, color, fly) +
    markRow(mark, fly, 'mark', 'a sign beside its name');
}
export function pickStyle(items: Item[], b: HTMLElement): boolean {
  if (b.dataset.fsColor != null) setFileStyle(items, { color: b.dataset.fsColor || null });
  else if (b.dataset.fsMark != null) setFileStyle(items, { mark: +b.dataset.fsMark || null });
  else return false;
  return true;
}
