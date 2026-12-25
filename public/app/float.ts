import { ICONS } from '../base/controls.ts';
import { tell } from '../base/notify.ts';
import { gem } from '../base/kinds.ts';
import { levelKey, mode, pageUrl, S } from '../base/model.ts';
import { page } from '../base/page.ts';
import { placeBrowsers } from '../browser/browser.ts';
import { openInTab, storeTab, tab as newTab, takeTabs } from './tabs.ts';
import { makeFile, scratch, sketch } from './newfile.ts';
import { openWindow, setWindowClaimer } from './popout.ts';
import { $, setSave } from '../base/util.ts';
import { address, isOpen, isSpare, POP, popWith, reach, send, SOLO, spareWin, WIN } from '../base/windows.ts';
import { tag } from '../base/hitch.ts';
import { onPlace } from './places.ts';

type Msg = [string, Record<string, unknown>];
export type Quick = { act?: string; type?: string; path?: string | null; url?: string; line?: number; text?: boolean };

const desk = () => !!window.amethyst?.desktop && WIN === 1 && !!S.pid;
let quick: { n: number; at: number; lvl: string } | null = null;
async function liveWin() {
  const own = (await window.amethyst?.quickOf?.()) || 0, kept = quick && quick.lvl === levelKey() && (isOpen(quick.n) || Date.now() - quick.at < 3000) ? quick.n : 0, heard = popWith(levelKey(), 'quick');
  const n = own || kept || heard;
  tag(`quick window: the app knows ${own || 'none'}, remembered ${kept || 'none'}, heard ${heard || 'none'}`);
  return n;
}
export async function quickOut(t: Quick) {
  const n = await liveWin();
  if (n && (await reach(n, [['quickopen', { open: t }], ['raise', {}]]))) return void tag(`quick window: reused ${n}`);
  tag(`quick window: ${n ? `${n} did not answer, ` : ''}a new one`);
  quick = null;
  if (!(await quickNew(t))) setSave('the Quick Window could not open', true);
}
const solos = new Map<string, { n: number; at: number }>();
type SoloOpts = { more?: string; msgs?: Msg[]; warm?: Msg | null };
const opening = new Map<string, Promise<void>>();
export function soloOut(kind: string, o: SoloOpts = {}) {
  const was = opening.get(kind);
  const p: Promise<void> = (was ? was.catch(() => {}).then(() => soloGo(kind, o)) : soloGo(kind, o)).finally(() => opening.get(kind) === p && opening.delete(kind));
  opening.set(kind, p);
  return p;
}
async function soloGo(kind: string, { more = '', msgs = [], warm = null }: SoloOpts) {
  const own = (await window.amethyst?.soloFront?.(kind)) || 0;
  tag(`${kind} window: the app knows ${own || 'none'}`);
  if (own) return void msgs.forEach(([t, d]) => send(t, { win: own, ...d }));
  const m = solos.get(levelKey() + '|' + kind);
  const fresh = m && Date.now() - m.at < 3000 ? m.n : 0;
  const n = window.amethyst?.soloFront ? fresh : popWith(levelKey(), kind) || (m && isOpen(m.n) ? m.n : fresh);
  if (n && (await reach(n, [...msgs, ['raise', {}]]))) return;
  const s = warm && (await fromSpare(warm, { pop: true, kind }));
  if (s) return void solos.set(levelKey() + '|' + kind, { n: s, at: Date.now() });
  const w = await openWindow(undefined, undefined, { w: 720, h: 520, pop: true, more: `&solo=${kind}${more}` });
  if (!w) return;
  takeTabs(w);
  if (kind !== 'qagent' && !kind.startsWith('activity-')) storeTab(w, newTab(kind));
  solos.set(levelKey() + '|' + kind, { n: w, at: Date.now() });
}
const home = () => ({ w: S.wid, p: S.pid });
let spareDue = true, spareAt = 0;
async function fromSpare(msg: Msg, opts?: { pop?: boolean; kind?: string; addr?: string; bounds?: { x: number; y: number; width: number; height: number } | null }) {
  const s = desk() && spareWin();
  if (!s) return 0;
  spareDue = true;
  spareAt = 0;
  const addr = opts?.addr || address(s, S.wid, S.pid, opts?.pop !== false, opts?.kind ? `&solo=${encodeURIComponent(opts.kind)}` : '');
  if ((await reach(s, [[msg[0], { ...msg[1], ...home() }]])) && (await window.amethyst!.claimSpare({ ...opts, addr }))) {
    nextSpare();
    return s;
  }
  send('close', { win: s });
  nextSpare();
  return 0;
}
async function ensureSpare() {
  if (!desk() || spareWin() || Date.now() - spareAt < 2500) return;
  spareAt = Date.now();
  const n = await openWindow(undefined, undefined, { w: 720, h: 520, pop: true, more: '&spare=1' });
  if (!n) return;
  takeTabs(n);
  spareAt = Date.now();
}
const nextSpare = () => ((spareDue = false), setTimeout(() => requestIdleCallback(ensureSpare), 300));
setWindowClaimer(async (n, bounds) => !!(await fromSpare(['claimwin', { to: n }], { pop: false, addr: address(n, S.wid, S.pid, false), bounds })));
async function quickNew(t: Quick) {
  const s = desk() && spareWin();
  if (s) {
    quick = { n: s, at: Date.now(), lvl: levelKey() };
    spareDue = true;
    spareAt = 0;
    if ((await reach(s, [['claim', { open: t, ...home() }]])) && (await window.amethyst!.claimSpare({ pop: true, kind: 'quick', addr: address(s, S.wid, S.pid, true) }))) {
      nextSpare();
      return true;
    }
    quick = null;
    send('close', { win: s });
    nextSpare();
  }
  const n = await openWindow(null, null, { pop: true, more: t.act ? '&act=board' : '' });
  if (!n) return false;
  takeTabs(n);
  if (!t.act) storeTab(n, t.url ? { ...newTab('browser'), url: t.url } : newTab(t.type!, t.path || null));
  quick = { n, at: Date.now(), lvl: levelKey() };
  return true;
}

const AWAY: Record<string, string[]> = { quick: ['file', 'the Quick Window', 'Quick Window'], qagent: ['ai', 'the quick agent', 'Quick Agent'], scratch: ['scratch', 'the scratch', 'Scratch pad'], sketch: ['sketch', 'the sketch', 'Sketch board'], term: ['term', 'the terminal', 'Quick terminal'], pwsh: ['', 'PowerShell', 'Quick PowerShell'], hitch: ['', 'the freeze log', 'Freeze log'] };
const awayDock = $<HTMLElement>('#aw-dock');
export const awayHtml = (kinds: string[]) => kinds.filter((k) => AWAY[k]).map((k) => `<button data-aw="${k}" title="${AWAY[k][2]}\nShows the window again. You minimized it here." aria-label="show ${AWAY[k][1]}">${AWAY[k][0] ? gem(AWAY[k][0]) : (k === 'hitch' ? ICONS.bug : '<b class="aw-ps">ps</b>')}</button>`).join('');
export function paintAway(kinds: string[]) {
  awayDock.innerHTML = awayHtml(kinds);
  awayDock.hidden = !awayDock.children.length;
}
if (WIN === 1) {
  window.amethyst?.onAway?.(paintAway);
  awayDock.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-aw]');
    if (b) window.amethyst!.showWindow(b.dataset.aw);
  });
}

const inQuick = () => POP && !SOLO && !isSpare();
const noProject = () => tell($('#activity'), { title: 'No project open', line: 'the small windows belong to a project: open one first', ms: 2500 });

export async function floatMake(kind: string, ext = '', dir: string | null = null) {
  if (kind === 'text' && !S.pid) return makeFile(dir, ext).then((path) => path && openInTab(path));
  if (!S.pid) return noProject();
  if (kind === 'scratch' || kind === 'sketch') return soloOut(kind, { warm: ['claimsolo', { kind }] });
  if (kind === 'text') return makeFile(dir, ext).then((path) => path && quickOut({ type: 'text', path }));
  return quickOut(kind === 'board' ? { act: 'board' } : { type: kind });
}

export function padOut(kind: 'scratch' | 'sketch') {
  if (SOLO === kind) return void window.amethyst?.minimizeWindow?.();
  if (window.amethyst?.desktop || mode() !== 'editor') return floatMake(kind);
  return kind === 'scratch' ? scratch() : sketch();
}

const kindOf = (path: string) => {
  const th = S.thoughts.get(path);
  return th && (th.board ? 'board' : th.file ? 'file' : th.code ? 'text' : '');
};
export function floatOpen(path: string, line = 0, text = false) {
  const url = !text && pageUrl(path);
  if (url) return page.openPage(url), true;
  const kind = text ? 'text' : kindOf(path);
  if (!kind || !S.pid || inQuick()) return false;
  return quickOut({ type: kind, path, ...(line ? { line } : {}), ...(text ? { text } : {}) }), true;
}

function placeFloat() {
  if (spareDue && desk()) nextSpare();
  placeBrowsers();
}
onPlace(placeFloat);
