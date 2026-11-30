import { ICONS, ROW_IC, actRow, bands, copyHook, gripRow, gripRuns, keepMenu, keyChip, menuHead, moveMenu, openBtn, popMenu, subLabel, topRow, useBtn } from '../base/controls.ts';
import { gem } from '../base/kinds.ts';
import { atWs } from '../base/model.ts';
import { PREFS, pref, saved, savedOff, setOff, setPref } from '../base/prefs.ts';
import { esc } from '../base/text.ts';
import { store } from '../base/util.ts';
import { upFirst } from '../base/words.ts';

type TopRow = { k: string; id: string; label: string; sel: string; icon: () => string; fixed?: boolean; when?: () => boolean; d?: string; tip?: string; why?: () => string };
type TopPre = { rows: (grip?: boolean) => string; pick: (b: HTMLElement) => boolean; move: [string, (keys: string[]) => unknown] };
export type TopRowRef = { k: string; id: string; sel: string };
type TopOpts = { tray?: string; head?: string; acts?: string; opts?: string; buttons?: string; pick?: [string, string]; onPick?: (b: HTMLElement) => unknown; onShow?: (r: { k?: string; id?: string; sel?: string; pin?: string }) => unknown; count?: (r: TopRowRef) => number | null; onPut?: (r: TopRowRef) => unknown };
const shownBtn = (sel: string) => () => !atWs() && !document.querySelector(sel)?.hasAttribute('hidden');
const rowIc = (k: string) => () => ROW_IC[k]?.() || '';
export const TOPBAR: { g: string; name: string; sel: string; icon?: () => string; rows: TopRow[]; acts?: () => string; onAct?: (b: HTMLElement) => unknown; move?: (keys: string[]) => unknown; pre?: TopPre }[] = [
  { g: 'strip', name: 'panels', sel: '#switch > .sv[data-g=strip]', icon: () => ICONS.strip, rows: [
    { k: 'act:off', id: 'explorer', label: 'explorer', sel: '#btn-index', icon: rowIc('act:off:explorer') },
    { k: 'act:off', id: 'git', label: 'source control', sel: '#btn-git', icon: rowIc('act:off:git'), when: () => !atWs() },
    { k: 'act:off', id: 'github', label: 'GitHub', sel: '#btn-github', icon: rowIc('act:off:github'), when: () => !atWs() },
    { k: 'act:off', id: 'agent setup', label: 'agent setup', sel: '#btn-setup', icon: rowIc('act:off:agent setup'), when: () => !atWs() },
    { k: 'act:off', id: 'site', label: 'site', sel: '#btn-site', icon: rowIc('act:off:site') },
  ] },
  { g: 'modes', name: 'modes', sel: '#switch', icon: () => ICONS.modes, rows: [
    { k: 'modesHidden', id: 'editor', label: 'editor', sel: '#switch .sets[data-kind=editor]', icon: rowIc('modesHidden:editor'), fixed: true },
    { k: 'modesHidden', id: 'orch', label: 'orchestration', sel: '#switch .sets[data-kind=orch]', icon: rowIc('modesHidden:orch'), when: () => !atWs() },
    { k: 'modesHidden', id: 'term', label: 'terminals', sel: '#switch .sets[data-kind=term]', icon: rowIc('modesHidden:term') },
  ] },
  { g: 'agent', name: 'agents', sel: '#switch > .sv[data-g=agent]', icon: () => gem('ai'), rows: [{ k: 'qterm:off', id: 'newchat', label: 'new agent chat', sel: '#btn-newchat', icon: rowIc('qterm:off:newchat'), when: () => !atWs() }] },
  { g: 'make', name: 'create', sel: '#switch > .sv[data-g=make]', icon: () => ICONS.create, rows: [{ k: 'barend:off', id: 'more', label: 'new', sel: '#btn-more', icon: rowIc('barend:off:more'), d: 'Right-click it for its buttons.', when: () => !atWs() }] },
  { g: 'quick', name: 'quick tools', sel: '#switch > .sv[data-g=quick]', icon: () => ICONS.quick, rows: [
    { k: 'drafts:off', id: 'scratch', label: 'scratch pad', sel: '#btn-scratch', icon: rowIc('drafts:off:scratch'), when: () => !atWs() },
    { k: 'drafts:off', id: 'sketch', label: 'sketch board', sel: '#btn-sketch', icon: rowIc('drafts:off:sketch'), when: () => !atWs() },
    { k: 'qterm:off', id: 'term', label: 'quick terminal', sel: '#btn-qterm', icon: rowIc('qterm:off:term'), when: shownBtn('#btn-qterm') },
    { k: 'qterm:off', id: 'pwsh', label: 'quick PowerShell', sel: '#btn-qpwsh', icon: rowIc('qterm:off:pwsh'), when: shownBtn('#btn-qpwsh') },
    { k: 'qterm:off', id: 'agent', label: 'Quick Agent', sel: '#btn-qagent', icon: rowIc('qterm:off:agent'), when: () => !atWs() },
    { k: 'drafts:off', id: 'inbox', label: 'inbox', sel: '#btn-inbox', icon: rowIc('drafts:off:inbox'), when: () => !atWs() },
  ] },
  { g: 'ue', name: 'Unreal', sel: '#switch > .sv[data-g=ue]', rows: [
    { k: 'ue:winbtn', id: '', label: 'build window', sel: '#btn-uewin', icon: rowIc('ue:winbtn'), when: () => !!pref('ue:on') },
    { k: 'ue:btn', id: '', label: 'Unreal build', sel: '#btn-ue', icon: rowIc('ue:btn'), when: () => !!pref('ue:on') },
  ] },
  { g: 'win', name: 'windows', sel: '#switch > .sv[data-g=win]', icon: () => ICONS.window, rows: [
    { k: 'barend:off', id: 'pins', label: 'pinned', sel: '#btn-pins', icon: rowIc('barend:off:pins'), when: () => !atWs() },
    { k: 'barend:off', id: 'win', label: 'new window', sel: '#btn-win', icon: rowIc('barend:off:win') },
  ] },
];
const MODE_KINDS = ['editor', 'orch', 'term'];
export const modeOrder = (): string[] => {
  const saved = store.get('modes:order', []).filter((k: string) => MODE_KINDS.includes(k));
  for (const [i, k] of MODE_KINDS.entries()) if (!saved.includes(k)) saved.splice(i ? saved.indexOf(MODE_KINDS[i - 1]) + 1 : 0, 0, k);
  return saved;
};
const rowOn = (r: TopRow) => (r.id ? !savedOff(r.k, r.id) : !!saved(r.k));
const live = (rows: TopRow[]) => rows.filter((r) => !r.when || r.when()).sort((a, b) => (a.k === 'modesHidden' && b.k === 'modesHidden' ? modeOrder().indexOf(a.id) - modeOrder().indexOf(b.id) : 0));
export function topBarMenu(x: number, y: number, o: TopOpts = {}) {
  const row = (r: TopRow, g: (typeof TOPBAR)[number]) => {
    const say = r.why?.() || r.tip || (r.id ? PREFS[r.k].tips?.[r.id] : PREFS[r.k].desc) || r.d || '';
    const countFn = o.count || copyHook.count;
    const n = o.tray ? null : countFn(r);
    const on = rowOn(r) || !!r.fixed;
    const badge = n != null && n >= 2 ? `<span class="tb-n" title="${n} copies on screen">×${n}</span>` : '';
    const html = topRow(on, `data-tk="${r.k}" data-ti="${r.id}"${say ? ` title="${esc(upFirst(r.label))}&#10;${esc(say)}"` : ''}`, r.icon(), esc(r.label), badge, r.fixed);
    const putLabel = o.onPut ? '+ here' : '+ copy';
    const putTip = o.onPut ? `Add another copy\nPuts one more ${r.label} here. Right-click any copy to remove it.` : `Add another copy\nPuts one more ${r.label} on the rail. Right-click any copy to remove it.`;
    const putBtn = n != null && n >= 1 ? `<button class="tb-open sub" data-tk="${r.k}" data-ti="${r.id}" data-put title="${esc(putTip)}">${putLabel}</button>` : '';
    const open = r.sel && pref('barmenu:open') ? openBtn(r.k, r.id, r.sel, esc(r.label)) : '';
    const acts = putBtn || open ? `<span class="tb-acts">${putBtn}${open}</span>` : '';
    if (acts) return { html: actRow(r.id ? `${r.k}:${r.id}` : r.k, html, acts, !!g.move), grip: !!g.move };
    return { html: g.move ? gripRow(r.id ? `${r.k}:${r.id}` : r.k, html) : html, grip: !!g.move };
  };
  const rowsOf = (g: (typeof TOPBAR)[number]) => gripRuns(g.g, live(g.rows).map((r) => row(r, g)));
  const flat = (g: (typeof TOPBAR)[number]) => live(g.rows).map((r) => row(r, { ...g, move: undefined }).html).join('');
  let html: string;
  if (!o.tray) {
    const band = (name: string, gs: string[]) => {
      const inner = TOPBAR.filter((g) => gs.includes(g.g)).map((g) => flat(g) + (g.pre?.rows(false) || '')).join('');
      return inner ? subLabel(name) + inner : '';
    };
    const tools = TOPBAR.map((g) => g.g).filter((g) => g !== 'strip' && g !== 'modes');
    html = (o.head || menuHead(ICONS.strip, 'rail & dashboard')) + bands({ actions: copyHook.row() + ((o.acts ?? railActs.rows()) || ''), options: dashRow() + railRow(), buttons: band('panels', ['strip']) + band('modes', ['modes']) + band('tools', tools) });
  } else {
    const g = TOPBAR.find((t) => t.g === o.tray)!;
    html = (o.head || menuHead(g.icon?.() || '', g.name)) + bands({ actions: copyHook.row() + (o.acts || '') + (g.acts?.() || ''), options: o.opts, buttons: (o.buttons || '') + rowsOf(g), pick: o.pick, other: `<button class="mi tb-all" data-tball><i class="tb-ic">${ICONS.strip}</i><span class="mi-n">all rail &amp; dashboard buttons</span><span class="kc">›</span></button>` });
  }
  popMenu(x, y, html, (b) => {
    const d = b.dataset;
    if (copyHook.pick(b)) return;
    if (d.tk) {
      const r = TOPBAR.flatMap((t) => t.rows).find((t) => t.k === d.tk && t.id === d.ti)!;
      if ('put' in d) return (o.onPut || copyHook.put)(r);
      const wasOn = rowOn(r);
      if (!wasOn) o.onShow?.(r);
      return r.id ? setOff(r.k, r.id, wasOn) : setPref(r.k, !saved(r.k));
    }
    if ('use' in d) return useBtn(b, null);
    if (!o.tray && dashPick(b)) return;
    if (!o.tray && railPick(b)) return;
    if (!o.tray && d.qpin && !b.classList.contains('on')) o.onShow?.({ pin: d.qpin });
    if (!o.tray && TOPBAR.some((g) => g.pre?.pick(b))) return;
    if (d.tbact) return TOPBAR.find((g) => g.g === d.tbact)?.onAct?.(b);
    if ('tball' in d) return topBarMenu(x, y);
    if (!o.tray && !o.onPick) return railActs.pick(b, null);
    return o.onPick?.(b);
  });
  keepMenu(() => topBarMenu(x, y, o));
  if (o.tray) for (const g of TOPBAR) if (g.move) moveMenu(g.g, g.move);
}
const dashRow = () => topRow(!!pref('dash:on'), `data-dashhide title="Dashboard&#10;The row above the windows. Untick to hide it."`, ICONS.topDash, 'dashboard', keyChip('dashKey'));
const dashPick = (b: HTMLElement) => 'dashhide' in b.dataset && (setPref('dash:on', !pref('dash:on')), true);
const railRow = () => topRow(!!pref('rail:right'), `data-railside title="Rail on the right&#10;Puts the rail on the right edge of the window. Untick for the left. You can also drag an empty spot of the rail there."`, ICONS.stripR, 'rail on the right');
const railPick = (b: HTMLElement) => 'railside' in b.dataset && (setPref('rail:right', !pref('rail:right')), true);
const railActs: { rows: () => string; pick: (b: HTMLElement, at: number | null) => unknown } = { rows: () => '', pick: () => {} };
export const railActions = (rows: () => string, pick: (b: HTMLElement, at: number | null) => unknown) => Object.assign(railActs, { rows, pick });
export const topBarRows = (g: string, pre: TopPre) => void (TOPBAR.find((t) => t.g === g)!.pre = pre);
export function registerTopGroup(g: string, opts: { why?: Record<string, () => string>; acts?: () => string; onAct?: (b: HTMLElement) => unknown }) {
  const grp = TOPBAR.find((x) => x.g === g);
  if (!grp) return;
  if (opts.why) for (const [k, fn] of Object.entries(opts.why)) {
    const row = grp.rows.find((r) => r.k === k);
    if (row) row.why = fn;
  }
  if (opts.acts) grp.acts = opts.acts;
  if (opts.onAct) grp.onAct = opts.onAct;
}
