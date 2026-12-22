import { barMenu } from '../base/controls.ts';
import { quoteOut } from '../base/chattext.ts';
import { icon } from '../base/icon.ts';
import { imgsIn } from '../base/links.ts';
import { api } from '../base/model.ts';
import { draftOf } from '../base/place.ts';
import { onPref, pref } from '../base/prefs.ts';
import { esc } from '../base/text.ts';
import { quietly, showErr, store, uid } from '../base/util.ts';

type Mark = { mark: string; draft: string };
const KEY = 'quotaDraft', WAIT = 300, WEEK = 6 * 86400e3;
const TIP = "Continue after quota is back\nOnce your quota is back, this sends what is in the message box then. If the box is empty, it sends “Continue”.\n\nUntil then you can keep editing the message.";
const marks = (): Record<string, Mark> => store.get(KEY, {});
function setMark(id: string, m: Mark | null) {
  const { [id]: _, ...rest } = marks();
  store.set(KEY, m ? { ...rest, [id]: m } : rest);
}

export function quotaTime(ms: number) {
  const d = new Date(ms), time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return time;
  return `${d.toLocaleDateString(undefined, ms - Date.now() < WEEK ? { weekday: 'short' } : { day: 'numeric', month: 'short' })} ${time}`;
}
export const quotaHtml = (at: string) => `${icon('clock')}<span class="qs-t">Continue after quota is back</span><span class="qs-at">${esc(at)}</span><span class="qs-sw" role="group" aria-label="Continue after quota is back"><button type="button" data-qs="off" aria-pressed="true">Off</button><button type="button" data-qs="on" aria-pressed="false">On</button></span>`;

function draftNow(id: string) {
  const draft = draftOf(id), mark = uid();
  setMark(id, { mark, draft });
  return { text: quoteOut(draft.trim()), images: [...new Set(imgsIn(draft).map((i) => i.rel))].map((path) => ({ path })), mark };
}
const timers = new Map<string, number>();
function stopTimer(id: string) {
  clearTimeout(timers.get(id));
  timers.delete(id);
}
export function quotaDraft(id: string | null | undefined) {
  const m = id && marks()[id];
  if (!id || !m || m.draft === draftOf(id)) return;
  stopTimer(id);
  timers.set(id, window.setTimeout(() => {
    timers.delete(id);
    if (marks()[id]) quietly(api('POST', '/api/agent/quota', { id, ...draftNow(id) }), null);
  }, WAIT));
}

barMenu('.ch-quota', 'quota');
onPref('chat:quota', (on) => !on && quietly(api('POST', '/api/agent/quota', { all: true, on: false }), null));

export function quotaStrip({ el, chat, value, clear }: { el: HTMLElement; chat: () => string | null | undefined; value: () => string; clear: () => void }) {
  let now = { resets: 0, on: false };
  function render() {
    el.hidden = !now.resets || !pref('chat:quota');
    el.classList.toggle('on', now.on);
    el.title = TIP;
    const html = now.resets ? quotaHtml(quotaTime(now.resets)) : '';
    if (el.dataset.html !== html) {
      el.innerHTML = html;
      el.dataset.html = html;
    }
    for (const b of el.querySelectorAll<HTMLButtonElement>('[data-qs]')) {
      b.setAttribute('aria-pressed', String((b.dataset.qs === 'on') === now.on));
    }
  }
  function event(ev: { resets: number; on: boolean; sent: string }) {
    now = { resets: ev.resets, on: ev.on };
    render();
    const id = chat(), m = id && marks()[id];
    if (!id || !m || ev.on) return;
    stopTimer(id);
    setMark(id, null);
    if (ev.sent === m.mark && value() === m.draft) clear();
  }
  async function setOn(on: boolean) {
    const id = chat();
    if (!id || on === now.on) return;
    stopTimer(id);
    if (!on) setMark(id, null);
    try {
      await api('POST', '/api/agent/quota', { id, on, ...(on ? draftNow(id) : {}) });
    } catch (e) {
      if (on) setMark(id, null);
      showErr(e);
    }
  }
  el.addEventListener('mousedown', (e) => e.preventDefault());
  el.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-qs]');
    if (b) setOn(b.dataset.qs === 'on');
  });
  return {
    event,
    reset: () => ((now = { resets: 0, on: false }), render()),
    stop: onPref('chat:quota', render),
  };
}
