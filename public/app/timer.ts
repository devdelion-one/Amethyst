import { buttonMenu, ICONS } from '../base/controls.ts';
import { ask } from '../base/dialog.ts';
import { gem } from '../base/kinds.ts';
import { every } from '../base/life.ts';
import { esc } from '../base/text.ts';
import { $, parseSpans, spanText, store } from '../base/util.ts';
import { two } from '../base/words.ts';

const label = (el: HTMLElement, text: string) => (el.innerHTML = `${gem('timer')}${esc(text)}`);

const STEPS = [5, 15, 30, 45, 60];
const timerSteps = () => [0, ...store.get('timer:steps', STEPS)];
export const stepsText = () => timerSteps().slice(1).map(spanText).join(' ');
export function setStepsText(text: string) {
  const ms = parseSpans(text);
  if (ms.length) store.set('timer:steps', ms);
  return ms.length > 0;
}
export const stepsShown = () => timerSteps().slice(1).map((m) => stepText(m * 60e3));
export const stepsChanged = () => store.get('timer:steps', STEPS).join() !== STEPS.join();
export const resetSteps = () => store.del('timer:steps');
const stepText = (ms: number) => {
  const s = Math.ceil(ms / 1e3), h = Math.floor(s / 3600), d = Math.floor(h / 24);
  return d ? `${d}d ${h % 24}h` : h ? `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
};

const tb = $('#btn-timer');
let tEnd = 0, tPick = 0, tTick: (() => void) | null = null, tGo = 0, tRing = 0, tShown = '', audio: AudioContext | null = null;
const showText = (text: string) => text !== tShown && label(tb, (tShown = text));
function showTimer() {
  const left = tEnd - Date.now();
  if (tEnd && left <= 0) return timeUp();
  showText(stepText(tEnd ? left : tPick));
  tb.classList.toggle('on', !!tEnd);
}
const ringAt = () => {
  clearTimeout(tRing);
  tRing = setTimeout(timeUp, tEnd - Date.now());
};
const stopTimer = () => {
  clearTimeout(tRing);
  tTick?.();
  tTick = null;
};
const startTimer = () => {
  tEnd = Date.now() + tPick;
  tPick = 0;
  tTick = every(250, showTimer);
  ringAt();
  showTimer();
};
function toggleTimer() {
  if (tb.classList.contains('ring')) {
    tb.classList.remove('ring');
    return showTimer();
  }
  try {
    audio ??= new AudioContext();
  } catch {}
  const steps = timerSteps().map((m) => m * 60e3);
  if (tEnd) {
    const left = Math.ceil((tEnd - Date.now()) / 1e3) * 1e3;
    tEnd = Date.now() + (steps.find((x) => x > left) ?? left);
    ringAt();
    return showTimer();
  }
  clearTimeout(tGo);
  tPick = steps[(steps.indexOf(tPick) + 1) % steps.length];
  showTimer();
  if (tPick) tGo = setTimeout(startTimer, 1500);
}
async function resetTimer() {
  if (tEnd && !(await ask({ title: 'reset the timer?', text: `it stops with ${stepText(tEnd - Date.now())} left`, confirm: true }))) return;
  clearTimeout(tGo);
  stopTimer();
  tEnd = tPick = 0;
  tb.classList.remove('ring');
  showTimer();
}
function timeUp() {
  stopTimer();
  tEnd = 0;
  tb.classList.remove('on');
  tb.classList.add('ring');
  showText(stepText(0));
  chime();
}
function chime() {
  if (!audio) return;
  audio.resume?.();
  [660, 880, 990].forEach((f, i) => {
    const at = audio!.currentTime + i * 0.22, o = audio!.createOscillator(), v = audio!.createGain();
    o.type = 'sine';
    o.frequency.value = f;
    v.gain.setValueAtTime(0.0001, at);
    v.gain.exponentialRampToValueAtTime(0.18, at + 0.02);
    v.gain.exponentialRampToValueAtTime(0.0001, at + 0.7);
    o.connect(v).connect(audio!.destination);
    o.start(at);
    o.stop(at + 0.75);
  });
}
tb.addEventListener('click', (e: MouseEvent) => (e.shiftKey ? resetTimer() : toggleTimer()));
buttonMenu('#btn-timer', {
  name: 'timer',
  icon: () => gem('timer'),
  rows: () => `<button class="mi" data-bm="reset"${tEnd || tPick ? '' : ' disabled'}><i class="tb-ic">${ICONS.reset}</i><span class="mi-n">reset to 0:00</span></button>`,
  pick: () => resetTimer(),
});
showTimer();
