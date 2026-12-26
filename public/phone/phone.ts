import { agentShort, pinOf } from '../base/agentmenu.ts';
import { preferredModeOf } from '../base/defaultmode.ts';
import { ICONS } from '../base/controls.ts';
import { icon } from '../base/icon.ts';
import { inIosApp, postIos, registerIosHooks, syncIosTheme } from '../base/ios.ts';
import { busyNow, gem, pjMark, workGem } from '../base/kinds.ts';
import { every } from '../base/life.ts';
import { api, pjColor } from '../base/model.ts';
import { chatsOn } from '../base/prefs.ts';
import { agents, onAgents, resyncStream, watchAgents, whenAgent } from '../base/stream.ts';
import type { Agent } from '../base/stream.ts';
import { esc } from '../base/text.ts';
import { setTheme } from '../base/theme.ts';
import { TOOL_IC } from '../base/tools.ts';
import type { Project } from '../base/types.ts';
import { amElse, quietly, sinceShort, store } from '../base/util.ts';
import { createPhoneChat, renderAskCard } from './phonechat.ts';

type WsSummary = { id: string; name: string; missing?: boolean; home?: boolean; projects?: unknown[] };

const SCOPE = 'phone:scope';
const WS = 'phone:wid';
const LOST = "Can't reach Amethyst. Is the PC awake and on this Wi-Fi?";

let wid = '';
let scope = store.get(SCOPE, '') as string;
let cur: string | null = null;
let alerts = true;
let lost = false;
let sound: AudioContext | null = null;
const was = new Map<string, string>();
let primed = false;
let answeredUntil = 0;
let answerT = 0;
let inboxScroll = 0;
let wsList: WsSummary[] = [];
let projects: Project[] = [];
let sheetKind: '' | 'ws' | 'new' = '';
let sheetAgent = '';
let sheetScope = '';
let mountedAskKey = '';
let mountedAskEl: HTMLElement | null = null;

const projectOf = (pid: string) => projects.find((p) => p.id === pid);
const nameOf = (pid: string) => projectOf(pid)?.name || 'Project';
const colorOf = (pid: string) => {
  const p = projectOf(pid);
  return p ? pjColor(p) : 'var(--accent)';
};
const toolOf = (program?: string) => (program && TOOL_IC[program] ? program : 'claude');
const mine = (a: Agent) => a.kind === 'chat' && a.status !== 'ended' && !amElse(a) && (!scope || a.pid === scope);
const waitingAll = () =>
  [...agents.all.values()]
    .filter((a) => a.kind === 'chat' && a.status === 'asks' && !amElse(a))
    .sort((x, y) => (x.at || 0) - (y.at || 0));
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
  setTheme(store.text('theme3') || 'ink', false);
  syncViewport();
  window.visualViewport?.addEventListener('resize', syncViewport);
  window.visualViewport?.addEventListener('scroll', syncViewport);
  window.addEventListener('resize', syncViewport);

  const root = document.getElementById('phone')!;
  root.dataset.view = 'inbox';
  root.innerHTML = `
    <div class="ph-strip" role="status" hidden></div>
    <section class="ph-screen ph-screen-inbox">
      <header class="ph-top"><div class="ph-title">Amethyst</div><button type="button" class="ph-stat" data-ph-stat hidden></button></header>
      <div class="ph-list"></div>
      <nav class="ph-rail" aria-label="projects and actions">
        <button type="button" class="ph-ws-btn" data-ph-ws hidden></button>
        <div class="ph-rail-scroll" data-ph-pills></div>
        <button type="button" class="ph-new-btn" data-ph-new aria-label="new chat">${gem('ai')}<span>+</span></button>
      </nav>
    </section>
    <section class="ph-screen ph-screen-chat"></section>
    <div class="ph-sheet-wrap" hidden><div class="ph-scrim" data-ph-close></div><div class="ph-sheet" role="dialog" aria-modal="true"></div></div>
    <div class="ph-lightbox" hidden><img alt=""></div>`;

  const strip = root.querySelector<HTMLElement>('.ph-strip')!;
  const titleEl = root.querySelector<HTMLElement>('.ph-title')!;
  const statEl = root.querySelector<HTMLButtonElement>('.ph-stat')!;
  const listEl = root.querySelector<HTMLElement>('.ph-list')!;
  const wsBtn = root.querySelector<HTMLButtonElement>('.ph-ws-btn')!;
  const pillsEl = root.querySelector<HTMLElement>('[data-ph-pills]')!;
  const newBtn = root.querySelector<HTMLButtonElement>('[data-ph-new]')!;
  const chatHost = root.querySelector<HTMLElement>('.ph-screen-chat')!;
  const sheetWrap = root.querySelector<HTMLElement>('.ph-sheet-wrap')!;
  const sheetEl = root.querySelector<HTMLElement>('.ph-sheet')!;
  const lightbox = root.querySelector<HTMLElement>('.ph-lightbox')!;
  const lightImg = lightbox.querySelector('img')!;

  const chat = createPhoneChat(chatHost, {
    onBack: () => back(),
    onTitle: (id, title) => {
      const a = agents.all.get(id);
      if (a) a.title = title;
    },
    onAnswered: (id) => {
      if (cur !== id) return;
      answeredUntil = Date.now() + 3000;
      clearTimeout(answerT);
      answerT = window.setTimeout(() => paintTriage(), 3050);
      paintTriage();
    },
    onOpenNext: (id) => void openChat(id),
    onLightbox: (src) => {
      lightImg.src = src;
      lightbox.hidden = false;
    },
  });

  function cardMeta(a: Agent) {
    const pj = !scope
      ? `<span class="ph-pj" style="--pc:${esc(colorOf(a.pid || ''))}">${pjMark()}<span>${esc(nameOf(a.pid || ''))}</span></span>`
      : '';
    const prog = toolOf(a.program);
    const when = a.at ? `<span class="ph-when">${esc(sinceShort(a.at))}</span>` : '';
    return `<div class="ph-meta">${pj}<span class="ph-tool">${TOOL_IC[prog]}<span>${esc(agentShort(prog))}</span></span><span class="ph-grow"></span>${when}</div>`;
  }

  function paintTop(waitingCount: number, runningCount: number) {
    const p = scope ? projectOf(scope) : null;
    if (p) titleEl.innerHTML = `<span class="ph-pj-h" style="--pc:${esc(pjColor(p))}">${pjMark()}<span>${esc(p.name)}</span></span>`;
    else titleEl.textContent = 'Amethyst';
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
    if (cur) return;
    const all = [...agents.all.values()].filter(mine);
    const waiting = all.filter((a) => a.status === 'asks').sort((x, y) => (x.at || 0) - (y.at || 0));
    const running = all.filter((a) => a.status !== 'asks' && busyNow(a)).sort((x, y) => (y.at || 0) - (x.at || 0));
    const done = all.filter((a) => a.status !== 'asks' && !busyNow(a)).sort((x, y) => (y.at || 0) - (x.at || 0));

    paintTop(waiting.length, running.length);

    const lead = waiting[0]?.ask ? waiting[0] : null;
    const nextAskKey = lead ? `${lead.id} ${lead.ask!.id}` : '';
    if (nextAskKey !== mountedAskKey) {
      mountedAskKey = nextAskKey;
      mountedAskEl = lead
        ? renderAskCard({
            chatId: lead.id,
            pid: lead.pid || '',
            wid,
            ask: lead.ask!,
            inline: true,
            onOpenChat: () => void openChat(lead.id),
            onAnswered: () => paintList(),
          })
        : null;
    }

    const parts: string[] = [];
    if (waiting.length) {
      parts.push(`<h4 class="ph-gh" data-st="asks"><span>Needs you</span><span>${waiting.length}</span></h4>`);
      for (const a of waiting) {
        const inline = a === lead && !!mountedAskEl;
        const sub = !inline ? `<div class="ph-sub">${esc(askSummary(a))}</div>` : '';
        parts.push(
          `<article class="ph-card waiting"><button type="button" class="ph-card-head" data-ph-open="${esc(a.id)}"><i class="ph-dot-ask"></i><div class="ph-card-tx"><div class="ph-card-t">${esc(a.title || 'New chat')}</div>${sub}${cardMeta(a)}</div></button>${inline ? '<div class="ph-card-ask" data-ph-slot></div>' : ''}</article>`,
        );
      }
    }
    if (running.length) {
      parts.push(`<h4 class="ph-gh" data-st="working"><span>Running</span><span>${running.length}</span></h4>`);
      for (const a of running) {
        const l = liveLine(a);
        const sub = l ? `<div class="ph-sub">${esc(l)}</div>` : '';
        parts.push(
          `<article class="ph-card running"><button type="button" class="ph-card-head" data-ph-open="${esc(a.id)}"><i class="ph-st-ic">${workGem()}</i><div class="ph-card-tx"><div class="ph-card-t">${esc(a.title || 'New chat')}</div>${sub}${cardMeta(a)}</div></button></article>`,
        );
      }
    }
    if (done.length) {
      parts.push(`<h4 class="ph-gh" data-st="done"><span>Done</span><span>${done.length}</span></h4>`);
      for (const a of done) {
        parts.push(
          `<article class="ph-card done"><button type="button" class="ph-card-head" data-ph-open="${esc(a.id)}"><i class="ph-st-ic">${icon('check')}</i><div class="ph-card-tx"><div class="ph-card-t">${esc(a.title || 'New chat')}</div>${cardMeta(a)}</div></button></article>`,
        );
      }
    }

    if (!parts.length) {
      const msg = agents.why
        ? esc(agents.why)
        : agents.loaded
          ? scope
            ? `No open chats in ${esc(nameOf(scope))}.`
            : 'No open chats in this workspace.'
          : 'Looking for chats…';
      listEl.innerHTML = `<p class="ph-empty${agents.why ? ' err' : ''}">${msg}</p>`;
      return;
    }

    listEl.innerHTML = parts.join('');
    if (mountedAskEl) listEl.querySelector('[data-ph-slot]')?.append(mountedAskEl);
  }

  function paintRail() {
    if (wsList.length > 1) {
      const w = wsList.find((x) => x.id === wid);
      wsBtn.hidden = false;
      wsBtn.innerHTML = `${ICONS.workspaces}<span>${esc(w?.name || 'Workspace')}</span>`;
    } else {
      wsBtn.hidden = true;
    }
    const counts = new Map<string, number>();
    let total = 0;
    for (const a of waitingAll()) {
      total++;
      const p = a.pid || '';
      counts.set(p, (counts.get(p) || 0) + 1);
    }
    const allPill = `<button type="button" class="ph-pill${scope ? '' : ' on'}" data-ph-scope=""><span>All</span>${total ? `<b class="ph-cnt">${total > 9 ? '9+' : total}</b>` : ''}</button>`;
    const pjPills = projects
      .map((p) => {
        const n = counts.get(p.id) || 0;
        return `<button type="button" class="ph-pill${scope === p.id ? ' on' : ''}" data-ph-scope="${esc(p.id)}" style="--pc:${esc(pjColor(p))}">${pjMark()}<span>${esc(p.name)}</span>${n ? `<b class="ph-cnt">${n > 9 ? '9+' : n}</b>` : ''}</button>`;
      })
      .join('');
    pillsEl.innerHTML = allPill + pjPills;
  }

  function paintTriage() {
    if (!cur) return;
    chat.setTriage(waitingAll().filter((a) => a.id !== cur), Date.now() < answeredUntil);
  }

  function paint() {
    if (cur) paintTriage();
    else {
      paintList();
      paintRail();
    }
  }

  function openChat(id: string) {
    const a = agents.all.get(id);
    if (!a) return;
    closeSheet();
    if (!cur) inboxScroll = listEl.scrollTop;
    cur = id;
    root.dataset.view = 'chat';
    chat.open(a, wid, nameOf(a.pid || ''), colorOf(a.pid || ''));
    paintTriage();
    if (inIosApp()) postIos('calm', { id });
  }

  function back() {
    if (!cur) return;
    cur = null;
    chat.close();
    root.dataset.view = 'inbox';
    paintList();
    paintRail();
    listEl.scrollTop = inboxScroll;
  }

  async function loadWorkspace(nextWid: string) {
    wid = nextWid;
    store.set(WS, wid);
    const data = await quietly(api('GET', '/api/workspace', undefined, '', wid), { projects: [] });
    projects = Array.isArray(data?.projects) ? data.projects : [];
    if (scope && !projectOf(scope)) {
      scope = '';
      store.set(SCOPE, '');
    }
    watchAgents(wid);
    paint();
  }

  async function land() {
    const res = await quietly(api('GET', '/api/workspaces', undefined, '', ''), { workspaces: [] });
    const all: WsSummary[] = Array.isArray(res?.workspaces) ? res.workspaces : [];
    wsList = all.filter((w) => !w.missing && !w.home);
    const ok = all.filter((w) => !w.missing && (w.projects?.length || !w.home));
    const saved = String(store.get(WS, '') || '');
    const pick = ok.find((w) => w.id === saved) || ok[0];
    if (pick) await loadWorkspace(pick.id);
    else paint();
  }

  async function createChat(pid: string, program: string) {
    closeSheet();
    if (!pid) return;
    const ag = program || 'claude', wantMode = preferredModeOf(ag, pid);
    const r = await quietly(api('POST', '/api/agent', { agent: ag, ...(wantMode ? { mode: wantMode } : {}) }, pid, wid), null);
    const id = r?.id;
    if (!id) return;
    await whenAgent(id, 5000);
    openChat(id);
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
      ? `<div class="ph-sh-sub">Project</div><div class="ph-sh-list">${projects.map((p) => `<button type="button" class="ph-sh-row" data-ph-start="${esc(p.id)}" style="--pc:${esc(pjColor(p))}">${pjMark()}<span>${esc(p.name)}</span></button>`).join('')}</div>`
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
    const res = await quietly(api('GET', '/api/workspaces', undefined, '', ''), { workspaces: wsList });
    wsList = (res?.workspaces || []).filter((w: WsSummary) => !w.missing && !w.home);
    paintRail();
    const rows = wsList
      .map((w) => `<button type="button" class="ph-sh-row${w.id === wid ? ' on' : ''}" data-ph-pickws="${esc(w.id)}">${ICONS.workspaces}<span>${esc(w.name)}</span>${w.id === wid ? icon('check') : ''}</button>`)
      .join('');
    sheetEl.innerHTML = `<div class="ph-sh-head"><b>Workspace</b><button type="button" class="ph-sh-x" data-ph-close aria-label="close">${icon('close')}</button></div><div class="ph-sh-list">${rows}</div>`;
    sheetWrap.hidden = false;
  }

  function triggerNew(forceSheet = false) {
    const on = chatsOn();
    const pinned = pinOf('list') || (on.length === 1 ? on[0][0] : '');
    if (!forceSheet && scope && pinned) {
      void createChat(scope, pinned);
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

  lightbox.addEventListener('click', () => {
    lightbox.hidden = true;
    lightImg.src = '';
  });

  root.addEventListener('click', async (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('.ph-ask')) return;
    if (t.closest('[data-ph-close]')) return closeSheet();
    if (t.closest('[data-ph-stat]')) {
      listEl.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (t.closest('[data-ph-new]')) {
      if (longFired) {
        longFired = false;
        return;
      }
      return triggerNew(false);
    }
    if (t.closest('[data-ph-ws]')) return void openWsSheet();

    const sc = t.closest<HTMLElement>('[data-ph-scope]');
    if (sc) {
      scope = sc.dataset.phScope || '';
      store.set(SCOPE, scope);
      if (inIosApp()) postIos('haptic', { kind: 'selection' });
      paintList();
      paintRail();
      return;
    }
    const ag = t.closest<HTMLElement>('[data-ph-ag]');
    if (ag && sheetKind === 'new') {
      sheetAgent = ag.dataset.phAg!;
      if (sheetScope) return void createChat(sheetScope, sheetAgent);
      renderNewSheet();
      return;
    }
    const st = t.closest<HTMLElement>('[data-ph-start]');
    if (st && sheetKind === 'new') return void createChat(st.dataset.phStart!, sheetAgent);

    const pws = t.closest<HTMLElement>('[data-ph-pickws]');
    if (pws) {
      closeSheet();
      scope = '';
      store.set(SCOPE, '');
      back();
      await loadWorkspace(pws.dataset.phPickws!);
      return;
    }
    const op = t.closest<HTMLElement>('[data-ph-open]');
    if (op) openChat(op.dataset.phOpen!);
  });

  let sx = 0;
  let sy = 0;
  let dx = 0;
  let dy = 0;
  let swiping = false;
  document.addEventListener('touchstart', (e) => {
    if (!cur || !sheetWrap.hidden || !lightbox.hidden || e.touches.length !== 1) {
      swiping = false;
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target?.closest('pre, .pc-diff, .pc-out, input, textarea')) {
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

  function watch() {
    for (const a of agents.all.values()) {
      if (a.kind !== 'chat' || amElse(a)) continue;
      const before = was.get(a.id);
      was.set(a.id, a.status);
      if (before === 'asks' && a.status !== 'asks' && inIosApp()) postIos('calm', { id: a.id });
      if (!primed || before === 'asks' || a.status !== 'asks' || !alerts || lost || a.id === cur) continue;
      if (inIosApp()) {
        postIos('notify', { id: a.id, title: a.title || 'A chat' });
        postIos('haptic', { kind: 'warning' });
      } else chime();
    }
    primed = agents.loaded;
  }

  function sendFromIos(id: string, text: string) {
    const fallback = [...agents.all.values()]
      .filter((a) => a.kind === 'chat' && a.status !== 'ended' && !amElse(a))
      .sort((x, y) => (y.at || 0) - (x.at || 0))[0];
    const target = (id ? agents.all.get(id) : null) || (cur ? agents.all.get(cur) : null) || fallback;
    if (!target) return;
    chat.sendExternal(target.id, target.pid || '', wid, text);
  }

  if (inIosApp()) {
    syncIosTheme();
    postIos('ready');
    registerIosHooks({
      openChat: (id) => openChat(id),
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
        strip.hidden = true;
        resyncStream();
      }
    } catch {
      lost = true;
      strip.textContent = LOST;
      strip.hidden = false;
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

  void land();
}

start();
