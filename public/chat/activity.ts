import { icon } from '../base/icon.ts';
import { count } from '../base/hitch.ts';
import { floatWin, raiseWin } from '../base/winframe.ts';
import { ICONS } from '../base/controls.ts';
import { clearedOf, onCleared, setCleared } from '../base/agentlook.ts';
import { gem } from '../base/kinds.ts';
import { every } from '../base/life.ts';
import { page } from '../base/page.ts';
import { onPref, pref } from '../base/prefs.ts';
import { agents, onAgents } from '../base/stream.ts';
import { cdOf, chipsOf, nameOf, runName } from './subagents.ts';
import type { Run, Sub } from './subagents.ts';
import { cmdPane, followSubs, paneClick, runDur, subDur, subPane } from './subview.ts';
import { agentName, amTag, store } from '../base/util.ts';
import { esc } from '../base/text.ts';
import { claim, forMe, isSpare, on, send, SOLO, toSpare } from '../base/windows.ts';
import { modelWords } from '../base/words.ts';

const OWN = !!window.amethyst?.desktop;
const modeOn = () => !!pref('subagents:on');
const FOLD = 'actFold';
const folded = new Set<string>(store.get(FOLD, []));
const setClass = (el: Element, s: string) => {
  if (el.className !== s) el.className = s;
};

function view(chat: string, pick: string | null = null) {
  const el = document.createElement('div');
  el.className = 'act-view';
  el.innerHTML = '<div class="act-list"></div><div class="act-pane"></div><div class="act-pane" hidden></div>';
  const [list, pane, runPane] = el.children as unknown as HTMLElement[];
  list.innerHTML =
    `<div class="act-chat"><i class="act-gem s-idle">${gem('ai')}</i><span class="act-ct"><span class="dim"></span><b></b></span></div>` +
    `<button type="button" class="act-lab" data-act-fold="subs" hidden><span>subagents</span><i class="n" hidden></i></button>` +
    `<div class="act-subs" data-act-list="subs" hidden></div>` +
    `<div class="act-clr" data-act-clr="subs" hidden><button type="button" data-act-cleardone="subs"></button></div>` +
    `<button type="button" class="act-lab" data-act-fold="runs" hidden><span>commands</span><i class="n" hidden></i></button>` +
    `<div class="act-subs" data-act-list="runs" hidden></div>` +
    `<div class="act-clr" data-act-clr="runs" hidden><button type="button" data-act-cleardone="runs"></button></div>` +
    `<div class="act-clr" data-act-cleared hidden><span></span><button type="button" data-act-unclear>show</button></div>`;
  const gemEl = list.querySelector<HTMLElement>('.act-gem')!;
  const dimEl = list.querySelector<HTMLElement>('.act-ct .dim')!;
  const titleEl = list.querySelector<HTMLElement>('.act-ct b')!;
  const subLab = list.querySelector<HTMLButtonElement>('[data-act-fold="subs"]')!;
  const subBox = list.querySelector<HTMLElement>('[data-act-list="subs"]')!;
  const subClr = list.querySelector<HTMLElement>('[data-act-clr="subs"]')!;
  const runLab = list.querySelector<HTMLButtonElement>('[data-act-fold="runs"]')!;
  const runBox = list.querySelector<HTMLElement>('[data-act-list="runs"]')!;
  const runClr = list.querySelector<HTMLElement>('[data-act-clr="runs"]')!;
  const goneEl = list.querySelector<HTMLElement>('[data-act-cleared]')!;
  const subRows = new Map<string, HTMLButtonElement>();
  const runRows = new Map<string, HTMLButtonElement>();
  let sel: string | null = null, want = pick, tick: (() => void) | null = null, raf = 0;
  const schedule = () => {
    if (document.hidden) return void draw();
    raf ||= requestAnimationFrame(() => ((raf = 0), draw()));
  };
  const f = followSubs(chat, schedule, { cmds: true });
  const paneDraw = subPane(pane, f, 'Its subagents and commands show here once it starts one:<br>what it asked each, every step, the result, live.');
  const runDraw = cmdPane(runPane, f);
  const lastOut = (r: Run) => {
    const t = f.tools.get(r.id);
    return ((t && (t.live ?? t.out)) || '').trimEnd().split('\n').pop() || (r.status === 'running' ? 'no output yet' : '');
  };
  const setText = (node: Element | null, text: string) => {
    if (node && node.textContent !== text) node.textContent = text;
  };
  function tickDur() {
    let any = false;
    for (const b of list.querySelectorAll<HTMLElement>('.act-sub[data-act-sub]')) {
      const s = f.m.get(b.dataset.actSub!);
      if (s?.status === 'running') (setText(b.querySelector('.t'), subDur(s)), (any = true));
    }
    for (const b of list.querySelectorAll<HTMLElement>('.act-sub[data-act-run]')) {
      const r = f.runs.get(b.dataset.actRun!);
      if (r?.status === 'running') (setText(b.querySelector('.t'), `${r.bg ? 'bg ' : ''}${runDur(r)}`), (any = true));
    }
    if (any) count('act-tick');
  }

  const runLine = (r: Run) => {
    const { dir, cmd } = cdOf(r.input.command);
    return `${dir ? `<i class="dir">${esc(dir)}</i>` : ''}${r.input.description ? esc(cmd || r.title || '') : ''}`;
  };
  const makeRow = (attr: string, id: string) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute(attr, id);
    b.innerHTML = `<i class="d"></i><span class="a"></span><span class="b"><span class="c"></span><span class="t"></span></span><span class="nw"></span><span class="x" data-act-clear="${esc(id)}" title="Clear&#10;Clears it from this list. It stays in the chat.">${ICONS.wx}</span>`;
    return b;
  };
  const syncLab = (labEl: HTMLButtonElement, k: string, name: string, n: number) => {
    labEl.hidden = !n;
    if (!n) return;
    const shut = folded.has(k), key = shut ? '1' : '0';
    if (labEl.dataset.shut !== key) {
      labEl.dataset.shut = key;
      labEl.classList.toggle('shut', shut);
      labEl.setAttribute('aria-expanded', String(!shut));
      labEl.title = `${shut ? 'Unfold' : 'Fold'}\n${shut ? 'Shows' : 'Hides'} the ${name} in this list.`;
      labEl.querySelector('.ic')?.remove();
      labEl.insertAdjacentHTML('afterbegin', shut ? ICONS.chev : ICONS.chevDown);
    }
    const nEl = labEl.querySelector<HTMLElement>('.n')!;
    nEl.hidden = !shut;
    if (shut) setText(nEl, String(n));
  };
  const syncClr = (clrEl: HTMLElement, xs: (Sub | Run)[], show: boolean) => {
    const done = show ? xs.filter((s) => s.status !== 'running').length : 0;
    clrEl.hidden = done <= 1;
    if (done <= 1) return;
    const btn = clrEl.firstElementChild as HTMLButtonElement;
    setText(btn, `clear ${done} finished`);
    const tip = `Clear ${done} finished\nClears them from this list. They stay in the chat.`;
    if (btn.title !== tip) btn.title = tip;
  };
  const syncRows = <T extends Sub | Run>(box: HTMLElement, rows: Map<string, HTMLButtonElement>, xs: T[], show: boolean, attr: string, patch: (b: HTMLButtonElement, x: T, i: number) => void) => {
    box.hidden = !show || !xs.length;
    if (box.hidden) return;
    const keep = new Set<string>();
    xs.forEach((x, i) => {
      keep.add(x.id);
      let b = rows.get(x.id);
      if (!b) rows.set(x.id, (b = makeRow(attr, x.id)));
      patch(b, x, i);
      if (box.children[i] !== b) box.insertBefore(b, box.children[i] || null);
    });
    for (const [id, b] of rows) if (!keep.has(id)) (b.remove(), rows.delete(id));
  };

  function draw() {
    cancelAnimationFrame(raf);
    raf = 0;
    const gone = clearedOf(chat), subsOn = modeOn();
    const subs = subsOn ? [...f.m.all.values()] : [], runs = [...f.runs.all.values()];
    const has = (id: string) => (subsOn && f.m.get(id)) || f.runs.get(id);
    if (want && has(want)) [sel, want] = [want, null];
    const live = (xs: (Sub | Run)[]) => xs.find((x) => x.status === 'running');
    if (sel == null || !has(sel)) sel = (live(subs) || live(runs) || subs.at(-1) || runs.at(-1))?.id ?? null;
    const a = agents.all.get(chat), shownSubs = subs.filter((s) => !gone.has(s.id)), shownRuns = runs.filter((r) => !gone.has(r.id));
    setClass(gemEl, `act-gem s-${a?.status || 'idle'}`);
    setText(dimEl, a ? agentName(a.program) + (a.model ? `, ${modelWords(a.model)}` : '') : 'chat');
    setText(titleEl, a?.title || 'a chat');
    const subsOpen = shownSubs.length > 0 && !folded.has('subs');
    syncLab(subLab, 'subs', 'subagents', shownSubs.length);
    syncRows(subBox, subRows, shownSubs, subsOpen, 'data-act-sub', (b, s, i) => {
      setClass(b, `sub-row act-sub s-${s.status}${s.id === sel ? ' sel' : ''}${i === shownSubs.length - 1 ? ' end' : ''}`);
      setText(b.children[1], nameOf(s));
      setText(b.children[2].children[0], chipsOf(s).filter((c) => c !== 'background').join(', '));
      setText(b.children[2].children[1], subDur(s));
      setText(b.children[3], f.words(s));
      (b.children[4] as HTMLElement).hidden = s.status === 'running';
    });
    syncClr(subClr, shownSubs, subsOpen);
    const runsOpen = shownRuns.length > 0 && !folded.has('runs');
    syncLab(runLab, 'runs', 'commands', shownRuns.length);
    syncRows(runBox, runRows, shownRuns, runsOpen, 'data-act-run', (b, r, i) => {
      setClass(b, `sub-row act-sub act-run s-${r.exit ? 'failed' : r.status}${r.id === sel ? ' sel' : ''}${i === shownRuns.length - 1 ? ' end' : ''}`);
      const tip = r.input.command ? `${r.input.command}\nThe whole command. Click to see what it printed.` : r.title || '';
      if (b.title !== tip) b.title = tip;
      if (!('tipMono' in b.dataset)) b.dataset.tipMono = '';
      setText(b.children[1], runName(r));
      const cEl = b.children[2].children[0] as HTMLElement, html = runLine(r);
      if (cEl.dataset.h !== html) ((cEl.dataset.h = html), (cEl.innerHTML = html));
      setText(b.children[2].children[1], `${r.bg && r.status === 'running' ? 'bg ' : ''}${runDur(r)}`);
      setText(b.children[3], lastOut(r));
      (b.children[4] as HTMLElement).hidden = r.status === 'running';
    });
    syncClr(runClr, shownRuns, runsOpen);
    count('act-patch');
    goneEl.hidden = !gone.size;
    if (gone.size) setText(goneEl.firstElementChild!, `${gone.size} cleared`);
    const isRun = !!(sel && f.runs.get(sel));
    pane.hidden = isRun;
    runPane.hidden = !isRun;
    if (isRun) runDraw(sel);
    else paneDraw(sel);
    const running = live(subs) || live(runs);
    if (running && !tick) tick = every(1000, tickDur);
    if (!running) (tick?.(), (tick = null));
  }

  el.addEventListener('click', (e) => {
    if (paneClick(e, (p) => (SOLO ? send('openq', { path: p }) : page.floatOpen?.(p)))) return;
    const b = (e.target as HTMLElement).closest('[data-act-fold],[data-act-clear],[data-act-cleardone],[data-act-unclear],[data-act-sub],[data-act-run]') as HTMLElement;
    if (!b) return;
    const d = b.dataset, gone = clearedOf(chat);
    if (d.actFold) return folded.has(d.actFold) ? folded.delete(d.actFold) : folded.add(d.actFold), store.set(FOLD, [...folded]), draw();
    if (d.actClear) return gone.add(d.actClear), setCleared(chat, gone), draw();
    if (d.actCleardone) return [...(d.actCleardone === 'runs' ? f.runs : f.m).all.values()].forEach((s) => s.status !== 'running' && gone.add(s.id)), setCleared(chat, gone), draw();
    if ('actUnclear' in d) return setCleared(chat, []), draw();
    if (d.actSub || d.actRun) return (sel = d.actSub || d.actRun!), draw();
  });
  const unpref = [onPref('subagents:on', draw), onCleared(draw)];
  draw();
  return {
    el,
    pick: (id: string) => ((want = id), draw()),
    stop() {
      cancelAnimationFrame(raf);
      f.stop();
      paneDraw.stop();
      runDraw.stop();
      tick?.();
      unpref.forEach((off) => off());
    },
  };
}

type Shell = { el: HTMLElement; v: ReturnType<typeof view>; fr: any };
const shells = new Map<string, Shell>();
let float: typeof import('../app/frame.ts') | null = null;
function shell(chat: string) {
  const { el, body } = floatWin({ cls: 'actwin', label: 'Agent Activity', name: `${icon('subs')}<span class="nm">Agent Activity</span><span class="act-of dim"></span>`, close: { attr: 'data-act-close', tip: 'Close&#10;Closes this window. The chat goes on.' }, onClose: () => close(chat) });
  const v = view(chat);
  body.append(v.el);
  const s: Shell = { el, v, fr: null };
  if (float) s.fr = float.frame(el, 'actWin', () => float!.preset(4));
  shells.set(chat, s);
  title(chat);
  return s;
}
const title = (chat: string) => {
  const a = agents.all.get(chat), at = shells.get(chat)?.el.querySelector('.act-of');
  if (at) at.textContent = a?.title ? `: ${a.title}` : '';
  if (SOLO && a) document.title = amTag + `${agentName(a.program)}: ${a.title || 'chat'} - Agent Activity`;
};
function close(chat: string) {
  const s = shells.get(chat);
  if (!s) return;
  s.v.stop();
  s.el.remove();
  shells.delete(chat);
}

export function openActivity(chat: string | null | undefined, sub: string | null = null, cmd: string | null = null) {
  sub ||= cmd;
  if (!chat) return;
  if (OWN) return void import('../app/float.ts').then((f) => f.soloOut(`activity-${chat}`, { more: sub ? `&sub=${encodeURIComponent(sub)}` : '', msgs: sub ? [['actsub', { sub }]] : [], warm: ['claimact', { chat, sub }] }));
  const s = shells.get(chat) || shell(chat);
  raiseWin(s.el);
  if (sub) s.v.pick(sub);
  s.fr?.fit();
}

function beActivity(chat: string, sub: string | null) {
  document.documentElement.classList.add('xsolo', 'xact');
  const s = shell(chat);
  if (sub) s.v.pick(sub);
  on('actsub', (msg) => forMe(msg) && msg.sub && s.v.pick(msg.sub));
  onAgents(() => title(chat));
}
if (SOLO.startsWith('activity-')) beActivity(SOLO.slice('activity-'.length), new URLSearchParams(location.search).get('sub'));
else if (!OWN) {
  import('../app/frame.ts').then((f) => {
    float = f;
    shells.forEach((s) => (s.fr = f.frame(s.el, 'actWin', () => f.preset(4)), s.fr.fit()));
  });
  onAgents(() => shells.forEach((_s, chat) => title(chat)));
}
if (isSpare())
  on('claimact', (m) => {
    if (!toSpare(m) || !m.chat) return;
    claim(`activity-${m.chat}`);
    beActivity(String(m.chat), m.sub || null);
    page.render?.();
    send('raised');
  });
