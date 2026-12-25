import { is } from '../base/binds.ts';
import { ask } from '../base/dialog.ts';
import { dragWindow, fwHead, RS, sizeBar, winX } from '../base/winframe.ts';
import { ICONS } from '../base/controls.ts';
import { gem } from '../base/kinds.ts';
import { S } from '../base/model.ts';
import { page } from '../base/page.ts';
import { QT_KINDS } from '../base/qtkinds.ts';
import { createTerm, warmTerm } from './term.ts';
import '../base/theme.ts';
import { $, addrPlace, amTag, placeKey, store } from '../base/util.ts';
import { WIN } from '../base/windows.ts';
import { onPlace } from '../app/places.ts';
import { paintBtn } from '../base/railbtn.ts';

const POP = location.pathname === '/qterm.html';
const desk = window.amethyst;
const WINOS = /Windows/.test(navigator.userAgent);
const NAMES: Record<string, string> = { term: QT_KINDS.term.title, pwsh: QT_KINDS.pwsh.title };
export type ShellId = 'shell' | 'cmd';
export const SHELLS: { id: ShellId; label: string; title: string }[] = WINOS
  ? [
      { id: 'shell', label: 'PowerShell', title: 'PowerShell' },
      { id: 'cmd', label: 'CMD', title: 'Command Prompt' },
    ]
  : [{ id: 'shell', label: 'Shell', title: 'terminal' }];
const SHELL_KEY = 'qterm:shell';
const DEFAULT_SHELL: ShellId = WINOS ? 'cmd' : 'shell';
export function resolveShell(s?: string | null): ShellId {
  if (s === 'pwsh' || s === 'powershell' || s === 'shell') return 'shell';
  if (s === 'cmd' && WINOS) return 'cmd';
  if (s === 'term') return DEFAULT_SHELL;
  const saved = store.get(SHELL_KEY, null);
  if (saved === 'shell' || (saved === 'cmd' && WINOS)) return saved;
  return DEFAULT_SHELL;
}
const shellName = (id: ShellId) => SHELLS.find((s) => s.id === id)?.title || NAMES.term;
const shellBar = (active: ShellId) =>
  SHELLS.length > 1
    ? `<span class="qt-shells" role="tablist" aria-label="shell">${SHELLS.map((s) => `<button type="button" class="chip qt-sh${s.id === active ? ' on' : ''}" role="tab" aria-selected="${s.id === active}" data-qtshell="${s.id}" title="${s.title}">${s.label}</button>`).join('')}</span>`
    : '';
export const qtHead = (kind: string, pop: boolean, active: ShellId = resolveShell()) =>
  fwHead(
    NAMES[kind] || NAMES.term,
    gem('term'),
    winX(ICONS.wmin, `data-qthide aria-label="${pop ? 'minimize' : 'hide'}"`) + winX(ICONS.wx, 'data-qtx title="Close&#10;Its shell ends; the next one starts fresh." aria-label="close"'),
    shellBar(active),
  );
export const QKEYS: Record<string, string> = { term: 'quickTerm', pwsh: 'quickPwsh' };
export const PROG: Record<string, string | null> = { term: WINOS ? 'cmd' : 'shell', pwsh: WINOS ? 'shell' : null };
const KINDS = POP ? Object.keys(NAMES).filter((k) => PROG[k] && k === new URLSearchParams(location.search).get('kind')) : ['term'];

const OWN = !!desk?.quickWindow;
const here = () => (POP ? addrPlace() : { wid: S.wid, pid: S.pid });
const stKey = (kind: string) => `qterm:${kind}:${placeKey(here().wid, here().pid)}`;
const isOpen = (kind: string) => (OWN ? outNow.includes(kind) : !!store.get(stKey(kind), false));
const setOpen = (kind: string, on: boolean) => OWN || store.set(stKey(kind), on);
let outNow: string[] = [];
let popTag = amTag;

type Cur = { key: string; ended: boolean; view: ReturnType<typeof createTerm> };
type Win = { kind: string; shell: ShellId; el: HTMLElement; body: HTMLElement; cur: Cur | null; fr: { fit(): void } | null };
const wins: Record<string, Win> = {};

function paintShell(w: Win) {
  for (const b of w.el.querySelectorAll<HTMLElement>('[data-qtshell]')) {
    const on = b.dataset.qtshell === w.shell;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
  }
  if (POP) document.title = popTag + `${shellName(w.shell)} - Amethyst`;
}

function switchShell(w: Win, next: ShellId, focus = true) {
  const shell = resolveShell(next);
  store.set(SHELL_KEY, shell);
  if (w.shell !== shell) {
    w.shell = shell;
    paintShell(w);
    if (!w.el.hidden) attach(w, here());
  } else if (w.cur?.ended && !w.el.hidden) {
    freshIfEnded(w);
    attach(w, here());
  }
  if (focus && !w.el.hidden) requestAnimationFrame(() => w.cur?.view.focus());
}

function makeWin(kind: string, shell: ShellId = resolveShell()): Win {
  const el = document.createElement('section');
  el.className = 'box qtwin';
  el.dataset.qt = kind;
  el.hidden = true;
  el.setAttribute('aria-label', 'quick ' + (NAMES[kind] || NAMES.term));
  el.innerHTML = `${qtHead(kind, POP, shell)}<div class="qt-body"></div>${POP ? '' : RS}`;
  ($('#app') || document.body).append(el);
  const w: Win = { kind, shell, el, body: el.querySelector('.qt-body') as HTMLElement, cur: null, fr: null };
  if (POP && (desk!.onSize as unknown)) desk!.onSize(sizeBar(el.querySelector('.fw-head')!, (k) => desk!.sizeWindow(k), kind === 'pwsh' ? 'pwsh' : 'qterm'));
  if (POP) dragWindow(el.querySelector('.fw-head')!);
  if (POP) document.documentElement.classList.add('wbar');
  el.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('[data-qtshell],[data-qthide],[data-qtx]') as HTMLElement;
    if (!b) return;
    if ('qtshell' in b.dataset) return switchShell(w, b.dataset.qtshell as ShellId);
    if ('qthide' in b.dataset) return POP ? desk!.minimizeWindow() : hide(kind);
    restart(w);
  });
  el.querySelector('[data-qthide]')!.addEventListener('mouseover', (e) => {
    const hb = e.currentTarget as HTMLElement;
    hb.title = POP ? '' : 'Hide\nHides this terminal. The shell keeps running.';
    hb.dataset.tipKeys = POP ? '' : `${QKEYS[kind]}:show or hide`;
  });
  return (wins[kind] = w);
}

function attach(w: Win, { wid, pid }: { wid: string; pid: string }) {
  if (!pid) return;
  const key = `${wid}|${pid}|${w.shell}`;
  if (w.cur?.key === key) return;
  w.cur?.view.detach();
  const cur = { key, ended: false } as Cur;
  cur.view = createTerm({ program: w.shell, pid, wid, quick: true }, { ended: () => (cur.ended = true) });
  w.cur = cur;
  w.body.replaceChildren(cur.view.el);
}
function letGo(w: Win) {
  w.cur?.view.detach();
  w.cur = null;
  w.body.replaceChildren();
}
const freshIfEnded = (w?: Win) => w?.cur?.ended && letGo(w);

async function restart(w: Win) {
  if (w.cur && !w.cur.ended && !(await ask({ title: `close the ${shellName(w.shell)}?`, text: 'its shell ends; the next one starts fresh', confirm: true }))) return;
  w.cur?.view.stop();
  w.cur = null;
  w.body.replaceChildren();
  hide(w.kind);
}

function hide(kind: string) {
  setOpen(kind, false);
  if (POP) return desk!.quickWindow(kind, null);
  page.layout();
}

export function openQterm(shell?: string) {
  if (POP || WIN !== 1 || !wins.term || !S.pid) return;
  const w = wins.term;
  const target = shell ? resolveShell(shell) : resolveShell();
  if (shell) {
    store.set(SHELL_KEY, target);
    if (w.shell !== target) {
      w.shell = target;
      paintShell(w);
    }
  }
  if (OWN) return desk.quickWindow('term', 'show');
  freshIfEnded(w);
  setOpen('term', true);
  page.layout();
  requestAnimationFrame(() => w.cur?.view.focus());
}

export function toggleQuick(kind: string) {
  if (POP || WIN !== 1 || !wins.term || !S.pid) return;
  if (kind === 'pwsh' || kind === 'cmd') {
    if (kind === 'pwsh' && !PROG.pwsh) return;
    const target = resolveShell(kind);
    const open = isOpen('term');
    if (open && resolveShell() === target) {
      if (OWN) return desk.quickWindow('term', null);
      setOpen('term', false);
      page.layout();
      return;
    }
    return openQterm(target);
  }
  const w = wins.term;
  const open = isOpen('term');
  if (OWN) return desk.quickWindow('term', open ? null : 'show');
  if (!open) {
    w.shell = resolveShell();
    paintShell(w);
    freshIfEnded(w);
  }
  setOpen('term', !open);
  page.layout();
  if (!open) requestAnimationFrame(() => w.cur?.view.focus());
}

function placeQuick() {
  if (POP || WIN !== 1) return;
  const w = wins.term;
  if (!w) return;
  const open = !!S.pid && isOpen('term');
  paintBtn('btn-qterm', 'on', (b) => b.classList.toggle('on', open));
  if (PROG.pwsh) paintBtn('btn-qpwsh', 'on', (b) => b.classList.toggle('on', open && w.shell === 'shell'));
  const show = open && !OWN;
  w.el.hidden = !show;
  if (OWN && w.cur) letGo(w);
  if (!show) return;
  const saved = resolveShell();
  if (w.shell !== saved) {
    w.shell = saved;
    paintShell(w);
  }
  attach(w, here());
  w.fr?.fit();
}
onPlace(placeQuick);

if (POP) {
  document.body.classList.add('qt-pop');
  let mounted = false;
  const mountPop = (kind: string, place: { wid: string; pid: string }, am = 0) => {
    if (mounted || !PROG[kind]) return;
    mounted = true;
    const initShell = kind === 'pwsh' ? resolveShell('shell') : resolveShell();
    const w = makeWin(kind, initShell);
    w.el.hidden = false;
    popTag = am ? (am > 1 ? `#${am} ` : '') : amTag;
    paintShell(w);
    attach(w, place);
    w.cur?.view.focus();
    store.watch(/^qterm:shell$/, () => {
      const next = resolveShell();
      if (w.shell === next) return;
      w.shell = next;
      paintShell(w);
      attach(w, here());
    });
    addEventListener('keydown', (e) => {
      if (is(e, QKEYS.term)) return (e.preventDefault(), hide(kind));
      if (PROG.pwsh && is(e, QKEYS.pwsh)) {
        e.preventDefault();
        if (w.shell === 'shell') hide(kind);
        else switchShell(w, 'shell');
      }
    });
    addEventListener('focus', () => {
      freshIfEnded(w);
      if (!w.cur) attach(w, here());
      w.cur?.view.focus();
    });
  };
  if (new URLSearchParams(location.search).has('spare')) {
    warmTerm();
    desk?.onQtermClaim?.((d) => {
      if (!d.kind || !PROG[d.kind]) return;
      const u = new URL('/qterm.html', location.origin);
      u.searchParams.set('kind', d.kind);
      u.searchParams.set('w', d.wid);
      u.searchParams.set('p', d.pid);
      if (d.am > 1) u.searchParams.set('am', String(d.am));
      history.replaceState(null, '', u);
      mountPop(d.kind, { wid: d.wid, pid: d.pid }, d.am);
    });
  } else if (KINDS[0]) mountPop(KINDS[0], here());
} else if (WIN === 1) {
  KINDS.forEach((k) => makeWin(k));
  import('../app/frame.ts').then(({ frame, preset }) => {
    for (const kind of KINDS) {
      const w = wins[kind];
      w.fr = frame(w.el, 'qtWin:' + kind, () => preset(4));
    }
    page.layout();
  });
  const fix = (kinds: string[]) => {
    outNow = kinds;
    page.layout();
  };
  if (desk?.onQuickPop) {
    desk.onQuickPop(fix);
    desk.quickWindow('term').then(fix);
  }
  store.watch(/^qterm:(term|shell)/, () => page.layout());
}
