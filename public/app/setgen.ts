import { openWelcome } from '../welcome/welcome.ts';
import { openTour, resetTips } from '../welcome/tutorial.ts';
import { tell } from '../base/notify.ts';
import { page } from '../base/page.ts';
import { pref, setPref } from '../base/prefs.ts';
import { setSave } from '../base/util.ts';
import { esc } from '../base/text.ts';
import { resetSteps, setStepsText, stepsChanged, stepsShown, stepsText } from './timer.ts';
import { dockPic } from './setdock.ts';
import { phoneHtml, phoneRows } from './setphone.ts';
import { addPart, box, draftFields, mark, pic, rowHtml } from './setstd.ts';
import type { At, Row } from './setstd.ts';
import { andList } from '../base/words.ts';

export const GEN_LEAD = 'Closing and starting, the timer, the welcome page, launch tips and phone remote control.';

const DESKTOP = window.amethyst?.desktop ? window.amethyst : null;
const at = (key: string, place: string, o: Partial<At> = {}): At => ({ key, place, on: () => true, ...o });

let tray: { on: boolean; login: boolean } | null = null, asked = false;
function trayNow() {
  if (!tray && !asked && DESKTOP?.trayState) {
    asked = true;
    DESKTOP.trayState().then((s: { on: boolean; login: boolean } | null) => s && ((tray = s), page.renderSettings()));
  }
  return tray || { on: true, login: true };
}
async function setTray(c: { on?: boolean; login?: boolean }) {
  tray = { ...trayNow(), ...c };
  page.renderSettings();
  tray = (await DESKTOP!.traySet(c)) || tray;
  page.renderSettings();
}
const TRAY_ON = 'Closing the last main window with × hides Amethyst in the tray. You quit from the tray icon.', TRAY_OFF = 'Closing the last main window with × quits Amethyst.';
const LOGIN_ON = 'Amethyst starts in the tray each time you sign in to Windows.', LOGIN_OFF = 'Amethyst starts only when you open it.';
const closeRows = (): Row[] => (DESKTOP?.trayState ? [
  {
    id: 'g:tray', key: 'g:tray', sw: 'onoff', plain: true,
    own: { label: 'Keep Amethyst in the tray when you close it', desc: 'Only the last main window counts: with another main window open, × just closes that one.', find: `${TRAY_ON} ${TRAY_OFF}` },
    at: [at('g:tray', 'g-x', { on: () => trayNow().on, set: (v) => void setTray({ on: v }), def: true })],
    state: () => (trayNow().on ? TRAY_ON : TRAY_OFF), alt: () => (trayNow().on ? TRAY_OFF : TRAY_ON),
    reset: () => void setTray({ on: true }), changed: () => !trayNow().on,
  },
  {
    id: 'g:login', key: 'g:login', sw: 'onoff', plain: true,
    own: { label: 'Start Amethyst when you sign in to Windows', desc: 'It starts in the tray, so no window opens until you click its icon there.', find: `${LOGIN_ON} ${LOGIN_OFF}` },
    at: [at('g:login', 'g-icon', { on: () => trayNow().login, set: (v) => void setTray({ login: v }), def: true })],
    state: () => (trayNow().login ? LOGIN_ON : LOGIN_OFF), alt: () => (trayNow().login ? LOGIN_OFF : LOGIN_ON), note: () => 'Only an installed Amethyst does this.',
    reset: () => void setTray({ login: true }), changed: () => !trayNow().login,
  },
] : []);

const FIELDS = '[data-timer-steps]';
const draft = draftFields(FIELDS, () => 'timer');
const TIMER_HOW = 'Write times like 5m 20m 1h';
const timerRow = (): Row => ({
  id: 'g:timer', key: 'g:timer', sw: 'none', plain: true,
  own: { label: 'Times a click on the timer goes through', desc: `${TIMER_HOW}, then press Enter.` },
  at: [at('g:timer', 'g-timer')],
  state: () => `Each click goes to the next time: ${andList(stepsShown())}, then back to 0:00. It starts 1.5 seconds after your last click.`,
  ctl: () => `<input class="hr-in" data-timer-steps value="${esc(draft.typed('timer', stepsText()))}" aria-label="timer times">`,
  reset: resetSteps, changed: stepsChanged,
});
const button = (id: string, label: string, state: string, desc: string, btn: string): Row => ({
  id, key: id, sw: 'none', plain: true, noReset: true, noPic: true,
  own: { label, desc }, at: [at(id, 'g-none')], state: () => state, ctl: () => btn,
});
const TIPS_ON = 'One interactive tip appears when you open a project after launch.', TIPS_OFF = 'Launch tips are off. You can still open a tip any time from here.';
const welcomeRows = (): Row[] => [
  button('g:wl', 'Welcome page', 'Opens the page from your first start again, to set things up.', 'Opening it changes nothing. What you pick on it changes at once.', '<button class="chip" data-welcome-open>open the welcome page</button>'),
  {
    id: 'g:tips', key: 'g:tips', sw: 'onoff', plain: true, noPic: true,
    own: { label: 'Launch tips', desc: 'Teaches shortcuts and layout tricks one at a time when you open a project.', find: `${TIPS_ON} ${TIPS_OFF}` },
    at: [at('g:tips', 'g-none', { on: () => !!pref('tips:on'), set: (v) => setPref('tips:on', v), def: true })],
    state: () => (pref('tips:on') ? TIPS_ON : TIPS_OFF), alt: () => (pref('tips:on') ? TIPS_OFF : TIPS_ON),
    reset: () => setPref('tips:on', true), changed: () => !pref('tips:on'),
  },
  button('g:tour', 'Show a tip', 'Opens the next interactive tip in your current project.', 'With no project open, tips appear as soon as you open one.', '<button class="chip" data-tour-open>show a tip</button><button class="chip" data-tips-reset>reset tips</button>'),
];

export function winBar() {
  const real = document.getElementById('winbar');
  if (!real) return '';
  const bar = real.cloneNode(true) as HTMLElement;
  for (const n of [bar, ...bar.querySelectorAll('[id]')]) n.removeAttribute('id');
  bar.hidden = false;
  bar.querySelector('.xw-n')!.textContent = 'Amethyst';
  bar.querySelector('.szs')?.remove();
  const max = bar.querySelector<HTMLElement>('[aria-label="maximize"]'), every = bar.querySelector<HTMLElement>('.xw-every');
  if (max) max.hidden = false;
  if (every) every.hidden = true;
  return `<div class="wbar hr-win">${bar.outerHTML}</div>`;
}
const SEL: Record<string, string> = { 'g-x': '.xw-x', 'g-icon': '.wb-gem' };
const sel = (a: At) => SEL[a.place] || '';
function example(a: At) {
  const shown = { ...a, on: () => true };
  if (a.place === 'g-timer') return dockPic('timer');
  if (a.place === 'g-x' || a.place === 'g-icon') return pic(mark(winBar(), [shown], sel, shown), a.place, ' hr-ex');
  return '';
}

addPart({ rows: () => [...closeRows(), timerRow(), ...welcomeRows(), ...phoneRows()], example, home: 'general' });

const rows = (list: Row[]) => list.map(rowHtml).join('');
export function genHtml() {
  const close = closeRows();
  return (close.length ? box('gclose', 'Closing and starting', rows(close), 'Only in the desktop app.') : '') +
    box('gtimer', 'Timer', rows([timerRow()])) +
    box('gwelcome', 'Welcome page and tips', rows(welcomeRows())) +
    box('gphone', 'Phone remote control', phoneHtml(), 'A page your phone opens over your home Wi-Fi after you pair it here.');
}

export function genClick(t: Element): boolean {
  const b = t.closest<HTMLElement>('[data-welcome-open], [data-tour-open], [data-tips-reset]');
  if (!b) return false;
  if (b.matches('[data-welcome-open]')) openWelcome();
  else if (b.matches('[data-tips-reset]')) {
    resetTips();
    setSave('tips reset');
  } else openTour();
  return true;
}

function applyTimes(f: HTMLInputElement) {
  draft.keep('timer', f.value);
  const ok = setStepsText(f.value);
  if (ok) draft.drop('timer');
  if (!ok) return tell(f, { title: "That time can't be read", line: `${TIMER_HOW}. Your times stay as they were.`, ms: 4000 });
  setSave(`Timer times: ${stepsText()}`);
  page.renderSettings();
}
export function genInit(root: HTMLElement) {
  draft.listen(root, applyTimes);
  root.addEventListener('change', (e: Event) => {
    const t = e.target as HTMLInputElement;
    if (t.matches(FIELDS)) return void setTimeout(() => applyTimes(t));
  });
}
