import { flushNow } from '../editor/editor.ts';
import { gem } from '../base/kinds.ts';
import { mode, S } from '../base/model.ts';
import { page } from '../base/page.ts';
import { esc } from '../base/text.ts';
import type { FloatTabs } from '../base/types.ts';
import { $, fileUrl } from '../base/util.ts';
import { WIN } from '../base/windows.ts';
import { quickOut } from './float.ts';
import { frame, snapBox } from './frame.ts';
import { browserOf } from './groups.ts';
import { openWindow } from './popout.ts';
import { onPlace } from './places.ts';
import { activate, activeGroup, browsers, openBrowser, storeTab, tab as newTab, urlTab } from './tabs.ts';

type FTab = { id: string; kind: string; path?: string | null; url?: string; title?: string };

const desk = () => !!window.amethyst?.desktop && WIN === 1 && !!S.pid;
const name = (x: FTab) => x.title || pageName(x);
let pwDrawn = '', pwDocked = '';

async function tabEnd(e: DragEvent, f: FloatTabs | null, closeIt: (id: string) => unknown) {
  const t = f?.tabs.find((x) => x.id === (e.target as HTMLElement).closest?.<HTMLElement>('[data-fwtab]')?.dataset.fwtab);
  if (!t) return;
  const out = e.screenX < screenX || e.screenY < screenY || e.screenX > screenX + outerWidth || e.screenY > screenY + outerHeight;
  if (e.dataTransfer!.dropEffect !== 'move' && !out) return;
  if (e.dataTransfer!.dropEffect !== 'move') {
    const n = await openWindow(e.screenX - 120, e.screenY - 20);
    if (!n) return;
    await flushNow();
    storeTab(n, { ...newTab('browser'), url: t.url });
  }
  closeIt(t.id);
}

const pw = $<HTMLElement>('#pagewin'), pwBody = $<HTMLElement>('#pw-body'), pwStrip = $<HTMLElement>('#pw-tabs'), pwDock = $<HTMLElement>('#pw-dock');
const pages = frame(pw, 'pageWin', () => snapBox('w'));

function tabsHtml(f: FloatTabs) {
  return f.tabs.map((x: FTab) => `<div class="tab fw-tab${x.id === f.on ? ' on' : ''}" draggable="true" data-fwtab="${x.id}" title="${esc(x.url ? `${x.url}\nThe page this browser tab shows.` : name(x))}"${x.url ? ' data-tip-mono' : ''}><i class="tm">${gem('link')}</i><span class="nm">${esc(name(x))}</span><button class="tx" data-fwx="${x.id}" title="Close&#10;Closes this tab." aria-label="close">×</button></div>`).join('');
}
function pageName(x: FTab) {
  try {
    return decodeURIComponent(new URL(x.url!).pathname.split('/').pop()!) || x.url;
  } catch {
    return x.url;
  }
}
function dropPage(id: string) {
  browsers.get(id)?.stop();
  browsers.delete(id);
}
pw.style.zIndex = '32';
export function stackPages() {
  const f = S.pages, t = f?.tabs.find((x) => x.id === f.on && x.kind === 'browser');
  if (t) browserOf(t).raise(33);
}

function showPage(id: string) {
  S.pages!.on = id;
  S.pages!.min = false;
  page.layout();
}
export function openPage(to: string) {
  const url = /^(https?|file):/i.test(to) ? to : fileUrl(to);
  if (mode() === 'editor') {
    const have = urlTab(url);
    return have ? activate(have.g, have.t) : openBrowser(url, null, false, activeGroup());
  }
  if (desk()) return void quickOut({ url });
  const open = S.pages?.tabs.find((t) => t.url === url);
  if (open) return showPage(open.id);
  if (S.pages?.pid !== S.pid) closePages();
  S.pages ||= { pid: S.pid, tabs: [], on: null };
  const t = { id: Math.random().toString(36).slice(2, 9), kind: 'browser', url };
  S.pages.tabs.push(t);
  showPage(t.id);
}
function closePages() {
  S.pages?.tabs.forEach((t) => dropPage(t.id));
  S.pages = null;
  page.layout();
}
function closePage(id: string) {
  const f = S.pages!, i = f.tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  dropPage(id);
  f.tabs.splice(i, 1);
  if (!f.tabs.length) return closePages();
  if (f.on === id) f.on = f.tabs[Math.min(i, f.tabs.length - 1)].id;
  page.layout();
}
export function placePages() {
  const f = S.pages;
  if (f && f.pid !== S.pid) return closePages();
  if (f && mode() === 'editor') {
    const tabs = [...f.tabs];
    closePages();
    return tabs.forEach((t) => openBrowser(t.url, null, false, activeGroup()));
  }
  const t = f?.tabs.find((x) => x.id === f.on);
  pw.hidden = !t || !!f!.min;
  const docks = t && f!.min ? `<button class="fwd-show" data-pwshow><i class="tm">${gem('link')}</i><span class="nm">${esc(name(t))}</span></button><button class="x" data-pwclose aria-label="close">×</button>` : '';
  if (docks !== pwDocked) {
    pwDock.innerHTML = pwDocked = docks;
    pwDock.hidden = !docks;
  }
  if (!t) {
    pwDrawn = '';
    return;
  }
  const html = tabsHtml(f!);
  if (html !== pwDrawn) {
    pwStrip.innerHTML = pwDrawn = html;
    pwStrip.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  const el = browserOf(t).el;
  for (const c of [...pwBody.children]) if (c !== el) c.remove();
  if (el.parentNode !== pwBody) pwBody.append(el);
  pages.fit();
}
function onPages(e: MouseEvent) {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-fwx],[data-fwtab],[data-pwclose],[data-pwmin],[data-pwshow]');
  if (!b || !S.pages) return;
  const d = b.dataset;
  if (d.fwx) return closePage(d.fwx);
  if (d.fwtab) return d.fwtab !== S.pages.on && showPage(d.fwtab);
  if ('pwclose' in d) return closePages();
  S.pages.min = 'pwmin' in d;
  page.layout();
}
pw.addEventListener('click', onPages);
pwDock.addEventListener('click', onPages);
pwStrip.addEventListener('wheel', (e) => (pwStrip.scrollLeft += e.deltaY), { passive: true });
pwStrip.addEventListener('dragstart', (e) => {
  const t = S.pages?.tabs.find((x) => x.id === (e.target as HTMLElement).closest?.<HTMLElement>('[data-fwtab]')?.dataset.fwtab);
  if (!t) return;
  e.dataTransfer!.setData('text/plain', 'page');
  e.dataTransfer!.effectAllowed = 'move';
});
pwStrip.addEventListener('dragend', (e) => tabEnd(e, S.pages, closePage));
onPlace(() => {
  placePages();
  stackPages();
});
