import { sideShown } from '../app/side.ts';
import { dashSpot } from '../app/slots.ts';
import { bound, is, show } from '../base/binds.ts';
import { every } from '../base/life.ts';
import { escOpen } from '../base/lift.ts';
import { menuEl, menuOpen as listOpen } from '../base/controls.ts';
import { atLaunch, atWs, mode, S } from '../base/model.ts';
import { nextFrame } from '../base/measure.ts';
import { page } from '../base/page.ts';
import { pref, setPref, chatOn } from '../base/prefs.ts';
import { $, CHATS, setSave, store, shortAgent } from '../base/util.ts';
import { esc } from '../base/text.ts';
import { upFirst } from '../base/words.ts';

type Tip = {
  id: string;
  title: string;
  line: string;
  ic: string;
  key?: string;
  also?: string;
  digit?: () => number;
  at?: () => HTMLElement | null;
  flip?: () => boolean;
  mode?: string;
  grow?: boolean;
  pill?: boolean;
  drag?: boolean;
  need?: string;
  acted?: boolean;
};

const IC = {
  chat: '<svg class="ic" viewBox="0 0 18 18" aria-hidden="true"><path d="M9 3.5v11M3.5 9h11"/></svg>',
  model: '<svg class="ic" viewBox="0 0 18 18" aria-hidden="true"><path d="M9 2.5 11.2 7l4.8.7-3.5 3.4.8 4.9L9 13.7 4.7 16l.8-4.9L2 7.7 6.8 7z"/></svg>',
  dash: '<svg class="ic" viewBox="0 0 18 18" aria-hidden="true"><rect x="2.5" y="3" width="13" height="4" rx="1"/><path d="M6 11.5h6M9 8.5v6"/></svg>',
  orch: '<svg class="ic" viewBox="0 0 18 18" aria-hidden="true"><rect x="2.5" y="3" width="13" height="12" rx="1.5"/><path d="M7 3v12"/></svg>',
  editor: '<svg class="ic" viewBox="0 0 18 18" aria-hidden="true"><rect x="2.5" y="3" width="5.5" height="12" rx="1"/><rect x="10" y="3" width="5.5" height="12" rx="1"/></svg>',
  tree: '<svg class="ic" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 4.5h12M3 9h8M3 13.5h10"/></svg>',
  bar: '<svg class="ic" viewBox="0 0 18 18" aria-hidden="true"><rect x="2.5" y="11" width="13" height="4" rx="1"/><path d="M6 7.5 9 4.5l3 3"/></svg>',
};

const shown = (sel: string) => {
  const b = document.querySelector<HTMLElement>(sel);
  return b && b.getClientRects().length ? b : null;
};
const modeBtn = (k: string) => () => shown(`#dash .sv[data-ref^="${k}:"] button, #switch .sets[data-kind="${k}"] button, #switch .sv[data-ref^="${k}:"] button`);
const popOpen = () => !!document.querySelector('.ch-pop:popover-open');
const menuOpen = () => listOpen() || popOpen();
const bottomHidden = () => $('#app').classList.contains('nostatus');
const explorerOpen = () => sideShown() && S.sideView === 'tree';
const chats = () => [...document.querySelectorAll<HTMLElement>('.ch-ta')];
const pill = () => {
  const mine = document.activeElement?.closest('.chat')?.querySelector<HTMLElement>('.ch-pill[data-pick]');
  if (mine && mine.getClientRects().length) return mine;
  return [...document.querySelectorAll<HTMLElement>('.ch-pill[data-pick]')].find((b) => b.getClientRects().length) || null;
};
const dashTarget = () => {
  if (!pref('dash:on')) return null;
  const nc = shown('#dash > .slots > .sv[data-ref="btn:newchat"]');
  if (nc) return nc;
  return [...document.querySelectorAll<HTMLElement>('#dash > .slots > .sv[data-ref]')].find((b) => b.getClientRects().length && b.dataset.ref !== 'btn:fold') || null;
};
const firstChat = () => CHATS.findIndex(([k]) => chatOn(k)) + 1;
const chatName = () => shortAgent(CHATS[firstChat() - 1]?.[1] || '');

const TIPS: Tip[] = [
  { id: 'chat', title: 'Start an agent chat', line: 'Click the lit button or press the key to pick an agent and open a chat.', ic: IC.chat, key: 'newAgentKey', at: () => shown('#btn-newchat'), grow: true },
  { id: 'model', title: 'Change the model', line: 'Click the lit model pill under the text box, or press the keys while typing.', ic: IC.model, key: 'modelNextKey', also: 'modelPrevKey', at: pill, pill: true, need: 'newAgentKey' },
  { id: 'dash', title: 'Arrange your top dashboard', line: 'Drag the lit button to another slot on the top bar, or onto the left rail.', ic: IC.dash, at: dashTarget, drag: true },
  { id: 'orch', title: 'Try Orchestration mode', line: 'Shows one chat full-size so you can focus. Press the key or click the lit icon.', ic: IC.orch, key: 'modeOrch', at: modeBtn('orch'), mode: 'orch' },
  { id: 'editor', title: 'Back to the Editor', line: 'Your files and chats side by side as tabs. Press the key or click the lit icon.', ic: IC.editor, key: 'modeEditor', at: modeBtn('editor'), mode: 'editor' },
  { id: 'quickchat', title: 'A chat in one key', line: '', ic: IC.chat, key: 'newChatN', digit: firstChat, grow: true },
  { id: 'explorer', title: 'Toggle the file explorer', line: "Opens or closes your project's files on the side.", ic: IC.tree, key: 'explorerKey', at: () => shown('#btn-index'), flip: explorerOpen },
  { id: 'bottom', title: 'Hide or show the bottom bar', line: 'Press once to hide the bar at the bottom, and again to bring it back.', ic: IC.bar, key: 'bottomBarKey', flip: bottomHidden },
];

let el: HTMLElement | null = null, ring: HTMLElement | null = null, at = 0, list: Tip[] = [], start = 0;
let flipped = false, ticked = 0, modeAt = '', seen = new Set<HTMLElement>(), poll = () => {};
let model: { el: HTMLElement | null; text: string } = { el: null, text: '' };
let dragWas: { ref: string; spot: number | null } | null = null;
const TICK = { name: 'tutorial', write: () => (el ? place() : maybeStart(false)) };

const doneIds = (): string[] => store.get('tips:done', []);
const markDone = (id: string) => {
  const cur = doneIds();
  if (!cur.includes(id)) store.set('tips:done', [...cur, id]);
};
const capsOf = (id: string) => (id ? show(bound(id)).split(' ').filter(Boolean).map((k) => upFirst(k)) : []);
const keysOf = (s: Tip) => {
  const k = capsOf(s.key || '');
  return k.length && s.digit ? [...k, String(s.digit())] : k;
};
const caps = (k: string[]) => k.map((x) => `<kbd>${esc(x)}</kbd>`).join('');
const lineOf = (s: Tip) => (s.digit ? `Opens a ${chatName()} chat straight away, without the list. The other numbers open the other agents.` : s.line);
const usable = (s: Tip) => {
  if (s.drag) return !!pref('dash:on');
  if (s.mode) return !!s.at?.();
  if (s.pill) return !(pref('chrow:chips') as string[]).includes('model');
  if (s.digit && !s.digit()) return false;
  return !!keysOf(s).length;
};

export function tourDue() {
  nextFrame(TICK);
}
export function resetTips() {
  store.del('tips:done');
  sessionStorage.removeItem('tips:shown');
}
export function openTour() {
  if (S.settingsOpen) page.openSettings(true);
  if (el) return;
  nextFrame({
    name: 'tutorial open',
    write: () => {
      maybeStart(true);
      if (!el) setSave('Tips appear when you open a project.', true);
    },
  });
}

function maybeStart(manual: boolean) {
  if (el || document.getElementById('welcome') || atLaunch() || atWs()) return;
  if (!manual) {
    if (!pref('tips:on') || sessionStorage.getItem('tips:shown')) return;
  }
  list = TIPS.filter(usable).map((s) => ({ ...s, acted: false }));
  if (!list.length) return;
  const done = new Set(doneIds());
  const next = list.findIndex((s) => !done.has(s.id));
  if (!manual && next < 0) return;
  at = next >= 0 ? next : 0;
  if (!manual) sessionStorage.setItem('tips:shown', '1');
  el = Object.assign(document.createElement('div'), { id: 'tutorial' });
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'launch tip');
  ring = Object.assign(document.createElement('div'), { id: 'tutorial-ring' });
  ring.hidden = true;
  document.body.append(ring, el);
  begin();
  draw();
}

function begin() {
  const s = list[at];
  flipped = false;
  start = s?.flip ? +s.flip() : 0;
  modeAt = mode();
  seen = new Set(chats());
  const p = pill();
  model = { el: p?.closest<HTMLElement>('.chat') || null, text: p?.textContent || '' };
  const dt = s?.drag ? dashTarget() : null;
  const ref = dt?.dataset.ref || '';
  dragWas = ref ? { ref, spot: dashSpot(ref) } : null;
  poll();
  poll = s?.grow || s?.pill || s?.drag ? every(250, () => nextFrame({ name: 'tutorial check', write: check })) : () => {};
  if (s) s.acted = false;
}

function draw() {
  if (!el) return;
  const s = list[at];
  if (!s) return close();
  const x = `<button class="tu-x" data-tu-close aria-label="close tip" title="Close this tip">✕</button>`;
  const more = s.also && capsOf(s.also).length ? `<span class="tu-or">or</span>${caps(capsOf(s.also))}` : '';
  const k = keysOf(s);
  const need = s.need ? `<div class="tu-keys tu-need" hidden><span class="tu-or">Open a chat first:</span>${caps(capsOf(s.need))}</div>` : '';
  const keys = k.length ? `<div class="tu-keys tu-do">${caps(k)}${more}<span class="tu-tick" hidden>✓ got it</span></div>` : `<div class="tu-keys tu-do"><span class="tu-or">Try it now</span><span class="tu-tick" hidden>✓ got it</span></div>`;
  el.innerHTML =
    `${x}<div class="tu-head"><span class="tu-ic">${s.ic}</span><div><div class="tu-n">Tip ${at + 1} of ${list.length}</div><h3>${esc(s.title)}</h3></div></div>` +
    `<p>${esc(lineOf(s))}</p>${keys}${need}` +
    `<div class="tu-f"><button class="tu-off" data-tu-off title="Turn off launch tips. You can turn them back on in Settings.">Don't show tips</button><div class="tu-btns"><button class="tu-go" data-tu-next>Next tip</button></div></div>`;
  el.dataset.step = s.id;
  place();
  const box = s.pill ? pill()?.closest('.chat')?.querySelector<HTMLElement>('.ch-ta .cm-content') : null;
  if (box && !menuOpen()) box.focus({ preventScroll: true });
}

function place() {
  if (!el || !ring) return;
  const s = list[at], t = s?.at?.();
  const need = el.querySelector<HTMLElement>('.tu-need'), done = !!el.querySelector('.tu-tick:not([hidden])');
  if (need) {
    need.hidden = !!t || done;
    el.querySelector<HTMLElement>('.tu-do')!.hidden = !t && !done;
  }
  ring.hidden = !t;
  if (!t) return;
  const r = t.getBoundingClientRect();
  Object.assign(ring.style, { left: r.left - 4 + 'px', top: r.top - 4 + 'px', width: r.width + 8 + 'px', height: r.height + 8 + 'px' });
}

function go(to: number) {
  if (!el || !list.length) return;
  clearTimeout(ticked);
  poll();
  at = (to + list.length) % list.length;
  begin();
  draw();
}

function note() {
  const s = list[at];
  if (el && s?.flip && +s.flip() !== start) flipped = true;
}

function check() {
  note();
  const s = list[at];
  if (!el || !s || el.querySelector('.tu-tick:not([hidden])')) return;
  let ok = false;
  if (s.drag) {
    ok = !!dragWas && dashSpot(dragWas.ref) !== dragWas.spot;
  } else if (s.pill) {
    const p = pill();
    const c = p?.closest<HTMLElement>('.chat') || null;
    if (c !== model.el) model = { el: c, text: p?.textContent || '' };
    ok = !!p && p.textContent !== model.text;
  } else if (s.grow) ok = !!s.acted && chats().some((c) => !seen.has(c));
  else if (s.flip) ok = flipped && +s.flip() === start;
  else if (s.mode) ok = mode() === s.mode && (s.acted || modeAt !== s.mode);
  else ok = !!s.acted;
  if (!ok) return place();
  markDone(s.id);
  el.querySelector('.tu-tick')?.removeAttribute('hidden');
  el.querySelectorAll('.tu-keys kbd').forEach((k) => k.classList.add('ok'));
  const here = at;
  const finish = () => {
    if (at !== here || !el) return;
    if (menuOpen()) return void (ticked = setTimeout(finish, 300));
    close();
  };
  ticked = setTimeout(finish, 1100);
}

function close() {
  clearTimeout(ticked);
  poll();
  el?.remove();
  ring?.remove();
  el = ring = null;
  dragWas = null;
}

function turnOff() {
  setPref('tips:on', false);
  close();
  setSave('Launch tips turned off. You can turn them back on in Settings.');
}

document.addEventListener('click', (e) => {
  if (!el) return;
  const t = e.target as HTMLElement;
  if (el.contains(t)) {
    if (t.closest('[data-tu-close]')) return close();
    if (t.closest('[data-tu-off]')) return turnOff();
    if (t.closest('[data-tu-next]')) return go(at + 1);
    return;
  }
  const s = list[at];
  if (s && s.at?.()?.contains(t)) s.acted = true;
  nextFrame({ name: 'tutorial check', write: check });
});
addEventListener(
  'keydown',
  (e) => {
    if (!el) return;
    if (e.key === 'Escape') {
      if (popOpen() || S.settingsOpen || escOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      if (!listOpen()) return close();
      return void menuEl()?.onkeydown?.(new KeyboardEvent('keydown', { key: 'Escape' }));
    }
    const s = list[at];
    if (s?.key && is(e, s.key)) s.acted = true;
    nextFrame({ name: 'tutorial check', write: check });
  },
  true,
);
addEventListener('resize', () => el && nextFrame(TICK));
new MutationObserver(() => nextFrame(TICK)).observe($('#switch'), { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
new MutationObserver(() => nextFrame(TICK)).observe($('#dash'), { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
new MutationObserver(() => {
  if (!el) return;
  note();
  nextFrame({ name: 'tutorial check', write: check });
}).observe($('#app'), { attributes: true, attributeFilter: ['class'] });
nextFrame(TICK);
