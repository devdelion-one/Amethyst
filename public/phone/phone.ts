import { agentShort, pinOf } from '../base/agentmenu.ts';
import { drawRows, headRow, whenSpan } from '../base/agentrow.ts';
import type { Drawn, Row } from '../base/agentrow.ts';
import { answers } from '../base/answer.ts';
import { ICONS } from '../base/controls.ts';
import { icon } from '../base/icon.ts';
import { inIosApp, postIos, registerIosHooks, syncIosTheme } from '../base/ios.ts';
import { busyNow, gem, pjMark, workGem } from '../base/kinds.ts';
import { every } from '../base/life.ts';
import { api, pjColor, projectOf, S } from '../base/model.ts';
import { page } from '../base/page.ts';
import { place } from '../base/place.ts';
import { chatsOn } from '../base/prefs.ts';
import { agents, onAgents, resyncStream, whenAgent } from '../base/stream.ts';
import type { Agent } from '../base/stream.ts';
import { esc } from '../base/text.ts';
import { TOOL_IC } from '../base/tools.ts';
import { amElse, quietly, showErr, store } from '../base/util.ts';

const ON = typeof location === 'object' && new URLSearchParams(location.search).has('phone');
const SCOPE = 'phone:scope';
const WS = 'phone:wid';
const LOST = "Can't reach Amethyst. Is the PC awake and on this Wi-Fi?";
const BACK = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 4l-6 6 6 6"/></svg>';
const CHEV = '<svg class="ph-chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg>';

let scope: string = store.get(SCOPE, '');
let cur: string | null = null;
let alerts = true;
let lost = false;
let sound: AudioContext | null = null;
const was = new Map<string, string>();
let primed = false;
let expandedAsk: string | null = null;
let answeredUntil = 0;
let answerT = 0;
let drawn: Drawn = { cmp: null, units: new Map() };
let sheetKind: '' | 'ws' | 'new' = '';
let sheetAgent = '';
let sheetScope = '';
let wsList: { id: string; name: string; missing?: boolean; home?: boolean }[] = [];

const mine = (a: Agent) => a.kind === 'chat' && a.status !== 'ended' && !amElse(a) && (!scope || a.pid === scope);
const nameOf = (pid: string) => projectOf(pid)?.name || 'Project';
const colorOf = (pid: string) => {
  const p = projectOf(pid);
  return p ? pjColor(p) : 'var(--accent)';
};
const toolOf = (program?: string) => (program && TOOL_IC[program] ? program : 'claude');
const askSummary = (a: Agent) => {
  const k = a.ask;
  if (!k) return '';
  if (k.form) return k.form.message || 'Needs your answer';
  return k.q || k.what || 'Needs approval';
};
const liveLine = (a: Agent) => {
  const l = (a.line || '').trim();
  if (!l || l === 'ready' || (a.title && l.startsWith(a.title))) return '';
  return l;
};

function syncViewport() {
  const h = Math.round(window.visualViewport?.height || window.innerHeight);
  document.documentElement.style.setProperty('--ph-vh', `${h}px`);
}

function start() {
  document.documentElement.classList.add('phone');
  syncViewport();
  window.visualViewport?.addEventListener('resize', syncViewport);
  window.visualViewport?.addEventListener('scroll', syncViewport);
  window.addEventListener('resize', syncViewport);

  const root = document.createElement('div');
  root.id = 'phone';
  root.innerHTML = `
    <div class="ph-strip" role="status" hidden></div>
    <header class="ph-top"><div class="ph-title"></div><button type="button" class="ph-stat" data-ph-stat hidden></button></header>
    <div class="ph-list"></div>
    <nav class="ph-rail" aria-label="projects and actions"><button type="button" class="ph-ws-btn" data-ph-ws hidden></button><div class="ph-rail-scroll" data-ph-pills></div><button type="button" class="ph-new-btn" data-ph-new aria-label="new chat">${gem('ai')}<span>+</span></button></nav>
    <header class="ph-head" hidden><button type="button" class="ph-back" data-ph-back aria-label="back to chats">${BACK}</button><div class="ph-tt"><b></b><span></span></div><span class="ph-ag"></span></header>
    <div class="ph-sheet-wrap" hidden><div class="ph-scrim" data-ph-close></div><div class="ph-sheet" role="dialog" aria-modal="true"></div></div>`;
  document.body.append(root);

  const el = root.querySelector<HTMLElement>('.ph-list')!;
  const strip = root.querySelector<HTMLElement>('.ph-strip')!;
  const titleEl = root.querySelector<HTMLElement>('.ph-title')!;
  const statEl = root.querySelector<HTMLButtonElement>('.ph-stat')!;
  const wsBtn = root.querySelector<HTMLButtonElement>('.ph-ws-btn')!;
  const pillsEl = root.querySelector<HTMLElement>('[data-ph-pills]')!;
  const newBtn = root.querySelector<HTMLButtonElement>('[data-ph-new]')!;
  const headEl = root.querySelector<HTMLElement>('.ph-head')!;
  const sheetWrap = root.querySelector<HTMLElement>('.ph-sheet-wrap')!;
  const sheetEl = root.querySelector<HTMLElement>('.ph-sheet')!;

  const triageEl = document.createElement('div');
  triageEl.className = 'ph-triage';
  triageEl.hidden = true;
  root.append(triageEl);

  const asks = answers((id) => void openChat(id));

  function waitingAll() {
    return [...agents.all.values()]
      .filter((a) => a.kind === 'chat' && a.status === 'asks' && !amElse(a))
      .sort((x, y) => (x.at || 0) - (y.at || 0));
  }

  function cardMeta(a: Agent) {
    const pj = !scope
      ? `<span class="ph-pj" style="--pc:${esc(colorOf(a.pid || ''))}">${pjMark()}<span>${esc(nameOf(a.pid || ''))}</span></span>`
      : '';
    const prog = toolOf(a.program);
    return `<div class="ph-meta">${pj}<span class="ph-tool">${TOOL_IC[prog]}<span>${esc(agentShort(prog))}</span></span><span class="ph-grow"></span>${whenSpan(a)}</div>`;
  }

  function waitRow(a: Agent, activeExpand: string | null): Row {
    const open = !!(a.ask && a.id === activeExpand);
    const key = open ? `${a.id} ${a.ask!.id}` : '';
    const sub = !open ? `<div class="ph-sub">${esc(askSummary(a))}</div>` : '';
    const toggle = open
      ? `<button type="button" class="ph-exp-btn open" data-ph-toggle="${esc(a.id)}" aria-label="collapse">${CHEV}</button>`
      : `<span class="ph-exp-btn">${CHEV}</span>`;
    const attr = open ? `data-ph-open="${esc(a.id)}"` : `data-ph-toggle="${esc(a.id)}"`;
    const askBody = open ? `<div class="ph-card-ask"><div class="dk-askslot" data-dk-ask="${esc(key)}"></div></div>` : '';
    const html = `<article class="ph-card waiting${open ? ' open' : ''}" data-st="asks"><div class="ph-card-bar"><button type="button" class="ph-card-head" ${attr}><i class="ph-dot-ask"></i><div class="ph-card-tx"><div class="ph-card-t">${esc(a.title || 'New chat')}</div>${sub}${cardMeta(a)}</div></button>${open ? toggle : ''}</div>${askBody}</article>`;
    return { key: 'r:' + a.id, html, cmp: html, shape: '', text: '', at: a.at, a: open ? a : null };
  }

  function runRow(a: Agent): Row {
    const l = liveLine(a);
    const sub = l ? `<div class="ph-sub">${esc(l)}</div>` : '';
    const html = `<article class="ph-card running" data-st="working"><button type="button" class="ph-card-head" data-ph-open="${esc(a.id)}"><i class="ph-st-ic">${workGem()}</i><div class="ph-card-tx"><div class="ph-card-t">${esc(a.title || 'New chat')}</div>${sub}${cardMeta(a)}</div></button></article>`;
    return { key: 'r:' + a.id, html, cmp: html, shape: '', text: '', at: a.at, a: null };
  }

  function doneRow(a: Agent): Row {
    const html = `<article class="ph-card done" data-st="done"><button type="button" class="ph-card-head" data-ph-open="${esc(a.id)}"><i class="ph-st-ic">${icon('check')}</i><div class="ph-card-tx"><div class="ph-card-t">${esc(a.title || 'New chat')}</div>${cardMeta(a)}</div></button></article>`;
    return { key: 'r:' + a.id, html, cmp: html, shape: '', text: '', at: a.at, a: null };
  }

  function paintTop(waitingCount: number, runningCount: number) {
    if (scope && projectOf(scope)) {
      const p = projectOf(scope)!;
      titleEl.innerHTML = `<span class="ph-pj-h" style="--pc:${esc(pjColor(p))}">${pjMark()}<span>${esc(p.name)}</span></span>`;
    } else {
      titleEl.textContent = 'Amethyst';
    }
    if (waitingCount > 0) {
      statEl.hidden = false;
      statEl.dataset.st = 'asks';
      statEl.textContent = `${waitingCount} need you`;
    } else if (runningCount > 0) {
      statEl.hidden = false;
      statEl.dataset.st = 'working';
      statEl.textContent = `${runningCount} running`;
    } else {
      statEl.hidden = true;
    }
  }

  function paintList() {
    const list = [...agents.all.values()].filter(mine);
    const waiting = list.filter((a) => a.status === 'asks').sort((x, y) => (x.at || 0) - (y.at || 0));
    const running = list.filter((a) => a.status !== 'asks' && busyNow(a)).sort((x, y) => (y.at || 0) - (x.at || 0));
    const done = list.filter((a) => a.status !== 'asks' && !busyNow(a)).sort((x, y) => (y.at || 0) - (x.at || 0));

    if (expandedAsk === null || (expandedAsk !== '' && !waiting.some((a) => a.id === expandedAsk))) {
      expandedAsk = waiting[0]?.id || null;
    }
    const activeExpand = expandedAsk && expandedAsk !== '' ? expandedAsk : null;

    paintTop(waiting.length, running.length);

    const units: Row[] = [];
    if (waiting.length) {
      units.push(headRow('asks', `<h4 class="ph-gh" data-st="asks"><span>Needs you</span><span>${waiting.length}</span></h4>`));
      for (const a of waiting) units.push(waitRow(a, activeExpand));
    }
    if (running.length) {
      units.push(headRow('working', `<h4 class="ph-gh" data-st="working"><span>Running</span><span>${running.length}</span></h4>`));
      for (const a of running) units.push(runRow(a));
    }
    if (done.length) {
      units.push(headRow('done', `<h4 class="ph-gh" data-st="done"><span>Done</span><span>${done.length}</span></h4>`));
      for (const a of done) units.push(doneRow(a));
    }

    const emptyText = agents.why
      ? esc(agents.why)
      : agents.loaded
        ? scope
          ? `No open chats in ${esc(nameOf(scope))}.`
          : 'No open chats in this workspace.'
        : 'Looking for chats…';
    const noneHtml = `<p class="ph-empty${agents.why ? ' err' : ''}">${emptyText}</p>`;
    drawn = drawRows(el, drawn, units, noneHtml, asks.card);
    asks.keep(new Set(units.filter((u) => u.a).map((u) => `${u.a!.id} ${u.a!.ask!.id}`)));
  }

  function paintRail() {
    const visibleWs = (wsList.length ? wsList : S.workspaces).filter((w: { missing?: boolean; home?: boolean }) => !w.missing && !w.home);
    if (visibleWs.length > 1) {
      const curWs = visibleWs.find((w) => w.id === S.wid);
      wsBtn.hidden = false;
      wsBtn.innerHTML = `${ICONS.workspaces}<span>${esc(curWs?.name || 'Workspace')}</span>`;
    } else {
      wsBtn.hidden = true;
    }

    const counts = new Map<string, number>();
    let total = 0;
    for (const a of waitingAll()) {
      total++;
      const pid = a.pid || '';
      counts.set(pid, (counts.get(pid) || 0) + 1);
    }
    const allPill = `<button type="button" class="ph-pill${scope ? '' : ' on'}" data-ph-scope=""><span>All</span>${total ? `<b class="ph-cnt">${total > 9 ? '9+' : total}</b>` : ''}</button>`;
    const pjPills = S.projects
      .map((p) => {
        const n = counts.get(p.id) || 0;
        return `<button type="button" class="ph-pill${scope === p.id ? ' on' : ''}" data-ph-scope="${esc(p.id)}" style="--pc:${esc(pjColor(p))}">${pjMark()}<span>${esc(p.name)}</span>${n ? `<b class="ph-cnt">${n > 9 ? '9+' : n}</b>` : ''}</button>`;
      })
      .join('');
    pillsEl.innerHTML = allPill + pjPills;
  }

  function head() {
    const a = cur ? agents.all.get(cur) : null;
    headEl.hidden = !cur;
    document.documentElement.classList.toggle('ph-in', !!cur);
    if (!a) return;
    const prog = toolOf(a.program);
    headEl.querySelector('.ph-tt b')!.textContent = a.title || 'New chat';
    headEl.querySelector('.ph-tt span')!.innerHTML = `<span class="ph-pj" style="--pc:${esc(colorOf(a.pid || ''))}">${pjMark()}<span>${esc(nameOf(a.pid || ''))}</span></span>`;
    headEl.querySelector('.ph-ag')!.innerHTML = TOOL_IC[prog];
  }

  function paintTriage() {
    if (!cur) {
      triageEl.hidden = true;
      if (triageEl.parentElement !== root) root.append(triageEl);
      return;
    }
    const host = document.querySelector<HTMLElement>('.oc-main .oc-chat .chat');
    if (host) {
      const before = host.querySelector('.ch-asks') || host.querySelector('.ch-input');
      if (before && triageEl.nextElementSibling !== before) host.insertBefore(triageEl, before);
      else if (!before && triageEl.parentElement !== host) host.append(triageEl);
    }
    const others = waitingAll().filter((a) => a.id !== cur);
    const next = others[0];
    const flash = Date.now() < answeredUntil;
    if (next) {
      triageEl.hidden = false;
      triageEl.dataset.mode = flash ? 'ok' : 'wait';
      triageEl.innerHTML = flash
        ? `<i class="ph-tr-ok">${icon('check')}</i><span class="ph-tr-l"><b>Answered</b><span>${esc(next.title || 'Next chat')}</span></span><button type="button" class="ph-tr-go" data-ph-next="${esc(next.id)}">Next ›</button>`
        : `<i class="ph-dot-ask"></i><span class="ph-tr-l"><b>${others.length} more waiting</b><span>${esc(next.title || 'Next chat')}</span></span><button type="button" class="ph-tr-go" data-ph-next="${esc(next.id)}">Next ›</button>`;
    } else if (flash) {
      triageEl.hidden = false;
      triageEl.dataset.mode = 'ok';
      triageEl.innerHTML = `<i class="ph-tr-ok">${icon('check')}</i><span class="ph-tr-l"><b>All caught up</b><span>No other chats waiting</span></span><button type="button" class="ph-tr-go" data-ph-back>Inbox</button>`;
    } else {
      triageEl.hidden = true;
    }
  }

  function paint() {
    paintList();
    paintRail();
    head();
    paintTriage();
  }

  async function toProject(pid: string) {
    if (pid && pid !== S.pid) await page.switchLevel(pid);
  }

  async function openChat(id: string) {
    const a = agents.all.get(id);
    if (!a) return;
    closeSheet();
    await toProject(a.pid || '');
    place(id, { in: 'orch' });
    cur = id;
    head();
    await page.showAgent(a);
    paintTriage();
    calm(id);
  }

  function back() {
    cur = null;
    head();
    paintTriage();
    paint();
  }

  async function createChat(pid: string, program: string) {
    closeSheet();
    await toProject(pid);
    const r = await api('POST', '/api/agent', { agent: program || 'claude' }, pid);
    const id = r?.id;
    if (id) await whenAgent(id, 5000);
    if (id) await openChat(id);
  }

  function closeSheet() {
    sheetKind = '';
    sheetWrap.hidden = true;
    sheetEl.innerHTML = '';
  }

  function renderNewSheet() {
    const on = chatsOn();
    const fallback = on[0]?.[0] || 'claude';
    if (!sheetAgent || !on.some(([k]) => k === sheetAgent)) sheetAgent = pinOf('list') || fallback;
    const chips = on
      .map(([k]) => `<button type="button" class="ph-ag-chip${k === sheetAgent ? ' on' : ''}" data-ph-ag="${esc(k)}">${TOOL_IC[toolOf(k)]}<span>${esc(agentShort(k))}</span></button>`)
      .join('');
    const pjRows = !sheetScope
      ? `<div class="ph-sh-sub">Project</div><div class="ph-sh-list">${S.projects.map((p) => `<button type="button" class="ph-sh-row" data-ph-start="${esc(p.id)}" style="--pc:${esc(pjColor(p))}">${pjMark()}<span>${esc(p.name)}</span></button>`).join('')}</div>`
      : `<div class="ph-sh-hint">Tap an agent to start in ${esc(nameOf(sheetScope))}</div>`;
    sheetEl.innerHTML = `<div class="ph-sh-head"><b>New chat</b><button type="button" class="ph-sh-x" data-ph-close aria-label="close">${icon('close')}</button></div><div class="ph-sh-sub">Agent</div><div class="ph-ag-grid">${chips}</div>${pjRows}`;
    sheetWrap.hidden = false;
  }

  function openNewSheet(pid: string) {
    sheetKind = 'new';
    sheetScope = pid;
    const on = chatsOn();
    sheetAgent = pinOf('list') || on[0]?.[0] || 'claude';
    renderNewSheet();
  }

  async function openWsSheet() {
    sheetKind = 'ws';
    const { workspaces } = await api('GET', '/api/workspaces');
    wsList = (workspaces || []).filter((w: { missing?: boolean; home?: boolean }) => !w.missing && !w.home);
    paintRail();
    const rows = wsList
      .map((w) => `<button type="button" class="ph-sh-row${w.id === S.wid ? ' on' : ''}" data-ph-pickws="${esc(w.id)}">${ICONS.workspaces}<span>${esc(w.name)}</span>${w.id === S.wid ? icon('check') : ''}</button>`)
      .join('');
    sheetEl.innerHTML = `<div class="ph-sh-head"><b>Workspace</b><button type="button" class="ph-sh-x" data-ph-close aria-label="close">${icon('close')}</button></div><div class="ph-sh-list">${rows}</div>`;
    sheetWrap.hidden = false;
  }

  function triggerNew(forceSheet = false) {
    const on = chatsOn();
    const pinned = pinOf('list') || (on.length === 1 ? on[0][0] : '');
    if (!forceSheet && scope && pinned) {
      void createChat(scope, pinned).catch(showErr);
      return;
    }
    openNewSheet(scope);
  }

  let press = 0;
  let longFired = false;
  newBtn.addEventListener('pointerdown', (e) => {
    longFired = false;
    if (e.pointerType === 'mouse') return;
    press = window.setTimeout(() => {
      longFired = true;
      if (inIosApp()) postIos('haptic', { kind: 'selection' });
      triggerNew(true);
    }, 550);
  });
  for (const t of ['pointerup', 'pointercancel', 'pointerleave']) newBtn.addEventListener(t, () => clearTimeout(press));

  triageEl.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const next = t.closest<HTMLElement>('[data-ph-next]');
    if (next) {
      if (inIosApp()) postIos('haptic', { kind: 'light' });
      return void openChat(next.dataset.phNext!);
    }
    if (t.closest('[data-ph-back]')) back();
  });

  root.addEventListener('click', async (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-ph-close]')) return closeSheet();
    if (t.closest('[data-ph-back]')) return back();
    if (t.closest('[data-ph-stat]')) {
      el.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (t.closest('[data-ph-new]')) {
      if (longFired) {
        longFired = false;
        return;
      }
      return triggerNew(false);
    }
    if (t.closest('[data-ph-ws]')) return void openWsSheet().catch(showErr);

    const sc = t.closest<HTMLElement>('[data-ph-scope]');
    if (sc) {
      scope = sc.dataset.phScope || '';
      store.set(SCOPE, scope);
      if (inIosApp()) postIos('haptic', { kind: 'selection' });
      expandedAsk = null;
      paint();
      return;
    }

    const ag = t.closest<HTMLElement>('[data-ph-ag]');
    if (ag && sheetKind === 'new') {
      sheetAgent = ag.dataset.phAg!;
      if (sheetScope) return void createChat(sheetScope, sheetAgent).catch(showErr);
      renderNewSheet();
      return;
    }

    const st = t.closest<HTMLElement>('[data-ph-start]');
    if (st && sheetKind === 'new') {
      return void createChat(st.dataset.phStart!, sheetAgent).catch(showErr);
    }

    const pws = t.closest<HTMLElement>('[data-ph-pickws]');
    if (pws) {
      closeSheet();
      scope = '';
      store.set(SCOPE, '');
      expandedAsk = null;
      back();
      await page.switchWorkspace(pws.dataset.phPickws!);
      store.set(WS, S.wid);
      await land();
      return;
    }

    if (t.closest('.dk-ask')) return;

    const tg = t.closest<HTMLElement>('[data-ph-toggle]');
    if (tg) {
      const id = tg.dataset.phToggle!;
      expandedAsk = expandedAsk === id ? '' : id;
      paintList();
      return;
    }

    const op = t.closest<HTMLElement>('[data-ph-open]');
    if (op) return void openChat(op.dataset.phOpen!);
  });

  window.addEventListener('am:answered', (e) => {
    const detail = (e as CustomEvent<{ id?: string }>).detail;
    if (!cur || (detail?.id && detail.id !== cur)) return;
    answeredUntil = Date.now() + 3000;
    clearTimeout(answerT);
    answerT = window.setTimeout(() => paintTriage(), 3050);
    paintTriage();
  });

  let sx = 0;
  let sy = 0;
  let dx = 0;
  let dy = 0;
  let swiping = false;
  document.addEventListener('touchstart', (e) => {
    if (!cur || !sheetWrap.hidden || e.touches.length !== 1) {
      swiping = false;
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target?.closest('pre, .ch-diff, .ch-io, input, textarea, [contenteditable]')) {
      swiping = false;
      return;
    }
    const touch = e.touches[0];
    sx = touch.clientX;
    sy = touch.clientY;
    dx = 0;
    dy = 0;
    swiping = sx < 28;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!swiping || e.touches.length !== 1) return;
    dx = e.touches[0].clientX - sx;
    dy = e.touches[0].clientY - sy;
  }, { passive: true });
  document.addEventListener('touchend', () => {
    if (!swiping) return;
    swiping = false;
    if (dx > 64 && Math.abs(dy) < 42) {
      if (inIosApp()) postIos('haptic', { kind: 'light' });
      back();
    }
  }, { passive: true });
  document.addEventListener('touchcancel', () => {
    swiping = false;
  }, { passive: true });

  function chime() {
    if (!sound) return;
    const o = sound.createOscillator(), g = sound.createGain(), t = sound.currentTime;
    o.frequency.setValueAtTime(880, t);
    o.frequency.setValueAtTime(1320, t + 0.12);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g).connect(sound.destination);
    o.start(t);
    o.stop(t + 0.4);
  }
  addEventListener('pointerdown', () => {
    if (sound) return;
    const A = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (A) sound = new A();
    void sound?.resume();
  }, { capture: true });

  function showLost() {
    strip.innerHTML = `<span>${esc(LOST)}</span>`;
    strip.dataset.kind = 'lost';
    strip.hidden = false;
    document.documentElement.classList.add('ph-strip-on');
  }
  function hideLost() {
    strip.hidden = true;
    delete strip.dataset.kind;
    document.documentElement.classList.remove('ph-strip-on');
  }
  function calm(id?: string) {
    if (inIosApp()) postIos('calm', { id: id || '' });
  }
  function watch() {
    for (const a of agents.all.values()) {
      if (a.kind !== 'chat' || amElse(a)) continue;
      const before = was.get(a.id);
      was.set(a.id, a.status);
      if (before === 'asks' && a.status !== 'asks') calm(a.id);
      if (!primed || before === 'asks' || a.status !== 'asks' || !alerts || lost || a.id === cur) continue;
      if (inIosApp()) {
        postIos('notify', { id: a.id, title: a.title || 'A chat' });
        postIos('haptic', { kind: 'warning' });
      } else chime();
    }
    primed = agents.loaded;
  }

  function sendFromIos(id: string, text: string) {
    const prompt = text.trim();
    if (!prompt) return;
    const fallback = [...agents.all.values()]
      .filter((a) => a.kind === 'chat' && a.status !== 'ended' && !amElse(a))
      .sort((x, y) => (y.at || 0) - (x.at || 0))[0]?.id || '';
    const target = id || cur || fallback;
    if (!target) return;
    api('POST', '/api/agent/prompt', { id: target, prompt }).catch(showErr);
  }

  if (inIosApp()) {
    syncIosTheme();
    postIos('ready');
    registerIosHooks({
      openChat: (id) => void openChat(id),
      foreground: () => {
        resyncStream();
        void ping();
      },
      sendPrompt: (id, text) => sendFromIos(id, text),
    });
  }

  async function ping() {
    try {
      const r = await fetch('/api/remote/me', { cache: 'no-store' });
      if (r.status === 401) {
        if (inIosApp()) return postIos('unpaired');
        return location.replace('/');
      }
      const me = await r.json();
      alerts = me.alerts !== false;
      if (lost) {
        lost = false;
        hideLost();
        resyncStream();
      }
    } catch {
      lost = true;
      showLost();
    }
  }
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void ping());
  every(5000, () => void ping());
  void ping();

  onAgents(() => {
    if (cur && !agents.all.has(cur)) back();
    watch();
    paint();
  });

  async function land() {
    const { workspaces = [] } = await api('GET', '/api/workspaces');
    wsList = workspaces.filter((w: { missing?: boolean; home?: boolean }) => !w.missing && !w.home);
    if (!S.wid) {
      const ok = workspaces.filter((w: { missing?: boolean; home?: boolean; projects?: unknown[] }) => !w.missing && (w.projects?.length || !w.home));
      const want = ok.find((w: { id: string }) => w.id === store.get(WS, '')) || ok[0];
      if (want) await page.switchWorkspace(want.id);
    }
    for (let i = 0; i < 200 && (!agents.loaded || S.switching); i++) await new Promise((ok) => setTimeout(ok, 100));
    store.set(WS, S.wid);
    if (scope && !projectOf(scope)) {
      scope = '';
      store.set(SCOPE, '');
    }
    if (!S.pid && S.projects.length) await quietly(toProject(scope || S.projects[0].id));
    paint();
  }
  setTimeout(() => void land(), 300);
}

if (ON) start();
