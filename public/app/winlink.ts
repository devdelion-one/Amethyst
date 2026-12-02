import { flushNow } from '../editor/editor.ts';
import { switchLevel, switchWorkspace } from './levels.ts';
import { floatOpen } from './float.ts';
import { levelKey, S } from '../base/model.ts';
import { loadTabsAndChats } from './groups.ts';
import { openDiff, openReviewFile, openReviewTab } from './frames.ts';
import { activate, activeGroup, askClose, browsers, goLineIn, openBrowser, openInTab, openView, pageTab, shown, sync, takeBack, takeTabs, urlTab } from './tabs.ts';
import { newInTab } from './newfile.ts';
import { dragWindow, sizeBar } from '../base/winframe.ts';
import { mark, pick } from './treesel.ts';
import { $, showErr } from '../base/util.ts';
import { catchUp, moved, reload, render } from './views.ts';
import { renderTree, reveal } from './tree.ts';
import { claim, claimWin, forMe, isSpare, on, onDead, POP, sameLevel, send, SOLO, toSpare, WIN } from '../base/windows.ts';
import type { Msg } from '../base/windows.ts';

const DESKTOP = window.amethyst?.desktop ? window.amethyst : null;
const quickFile = (p: string, text = false) => openInTab(p, { text });

let want: { w: string; p: string } | null = null, going = false;
async function follow(w: string, p: string) {
  want = { w, p };
  if (going) {
    while (going) await new Promise((r) => setTimeout(r, 50));
    return;
  }
  going = true;
  try {
    while (want) {
      const at = want;
      want = null;
      while (S.switching) await new Promise((r) => setTimeout(r, 50));
      if (at.w !== S.wid) await switchWorkspace(at.w, undefined, at.p);
      else if (at.p !== S.pid) await switchLevel(at.p);
    }
  } finally {
    going = false;
  }
}
on('moved', (m) => m.lvl === levelKey() && moved(m.from, m.to, false));
const backs = new Map<number, number>();
const comeBack = (n: number) => (clearTimeout(backs.get(n)), backs.delete(n));
const popGone = (n: number) => takeTabs(n);
if (WIN > 1) {
  document.documentElement.classList.add('xwin');
  on('here', (m) => m.n === 1 && (!DESKTOP || isSpare()) && follow(String(m.w ?? ''), String(m.p ?? '')));
  let redone = false, askCloseOn = false;
  on('close', (m) => (forMe(m) || toSpare(m)) && ((redone = true), window.close()));
  on('tabstored', (m) => forMe(m) && (loadTabsAndChats(), sync()));
  const watchAskClose = () => {
    if (askCloseOn || !DESKTOP?.onAskClose) return;
    askCloseOn = true;
    DESKTOP.onAskClose(async () => {
      if (redone) return DESKTOP.closeWindow(true);
      try {
        DESKTOP.closeWindow('asking');
        const keep = await askClose();
        if (!keep) return DESKTOP.closeWindow(false);
        await flushNow();
        send('closing', { keep });
        DESKTOP.closeWindow(true);
      } catch (e) {
        showErr(e);
        DESKTOP.closeWindow(false);
      }
    });
  };
  if (!POP) watchAskClose();
  if (POP) {
    const settle = (m: Msg) => (typeof m.p === 'string' && m.p ? follow(String(m.w ?? ''), m.p) : Promise.resolve());
    const wireSize = (k: string) => DESKTOP?.onSize && DESKTOP.onSize(sizeBar($('#pop-acts'), (x) => DESKTOP.sizeWindow(x), k));
    on('claimact', (m) => (forMe(m) || toSpare(m)) && (wireSize('activity'), void settle(m)));
    on('claimrev', (m) => (forMe(m) || toSpare(m)) && (wireSize('review'), void settle(m)));
    on('claimsolo', (m) => {
      if (!toSpare(m) || !m.kind) return;
      const k = String(m.kind);
      claim(k);
      document.documentElement.classList.add('xsolo');
      wireSize(k);
      settle(m).then(() => (openView(k), render(true), send('raised')));
    });
    on('claimwin', (m) => {
      if (!toSpare(m) || !m.to) return;
      const was = WIN, n = Number(m.to);
      claimWin(n);
      document.documentElement.classList.remove('xpop', 'xsolo');
      watchAskClose();
      winBar();
      settle(m).then(() => (loadTabsAndChats(), sync(), render(true), send('raised', { was })));
    });
    document.documentElement.classList.add('xpop');
    if (SOLO) document.documentElement.classList.add('xsolo');
    on('raise', (m) => forMe(m) && (DESKTOP ? DESKTOP.showWindow('', !m.quiet) : m.quiet || window.focus(), send('raised')));
    if (!SOLO) {
      const fresh = (hit: ReturnType<typeof pageTab>) => hit && browsers.get(hit.t.id)?.reload();
      const toUrl = (url: string, hit = urlTab(url)) => (hit ? (fresh(hit), activate(hit.g, hit.t)) : openBrowser(url));
      const known = async (p: string) => {
        if (S.thoughts.has(p)) return;
        await catchUp();
        if (!S.thoughts.has(p)) await reload([p]).catch(showErr);
      };
      const open = (o: { act?: string; url?: string; path?: string; type: string; line?: number; text?: boolean }) => (o.act ? newInTab(o.act) : o.url ? toUrl(o.url) : o.path ? known(o.path).then(() => (o.text || fresh(pageTab(o.path!)), quickFile(o.path!, !!o.text))).then(() => o.line && goLineIn(o.path!, o.line)) : openView(o.type));
      const report = () => {
        const t = shown(activeGroup());
        if (t?.path && !t.abs) send('shownq', { path: t.path });
      };
      on('quickopen', (m) => forMe(m) && Promise.resolve(open(m.open)).then(report));
      on('claim', (m) => toSpare(m) && (claim(), wireSize('quick'), settle(m).then(() => open(m.open)).then(() => (render(true), report(), send('raised')))));
      addEventListener('pointerdown', () => setTimeout(report, 50), true);
    }
    if (DESKTOP) {
      $('#pop-min').onclick = () => (POP ? DESKTOP.minimizeWindow() : DESKTOP.osWindow('min'));
      if (!isSpare()) wireSize(SOLO.startsWith('activity-') ? 'activity' : SOLO.startsWith('review-') ? 'review' : SOLO || 'quick');
      dragWindow($('#winbar'));
    } else $('#pop-min').remove();
  }
} else {
  const keeps = new Map<number, string[]>();
  on('closing', (m) => m.n > 1 && !m.pop && sameLevel(m) && keeps.set(m.n, Array.isArray(m.keep) ? m.keep.map(String) : []));
  const gone = (n: number) => {
    const keep = keeps.get(n) || [];
    keeps.delete(n);
    takeBack(n, keep);
  };
  on('bye', (m) => m.n > 1 && sameLevel(m) && (comeBack(m.n), !m.pop && keeps.has(m.n) ? gone(m.n) : backs.set(m.n, setTimeout(() => (backs.delete(m.n), m.pop ? popGone(m.n) : gone(m.n)), 2000))));
  on('win', (m) => sameLevel(m) && comeBack(m.n));
  onDead((n, pop) => (comeBack(n), pop ? popGone(n) : gone(n)));
  on('openq', (m) => m.path && floatOpen(m.path));
  on('opendiff', (m) => sameLevel(m) && m.d && openDiff(m.d, true));
  on('reviewtab', (m) => sameLevel(m) && typeof m.chat === 'string' && openReviewTab(m.chat));
  on('openrev', (m) => sameLevel(m) && typeof m.chat === 'string' && m.path && openReviewFile(m.chat, m.path, m.line || 1));
  on('shownq', (m) => {
    if (!m.path) return;
    mark(m.path, 'one');
    pick(m.path);
    m.reveal ? reveal(m.path) : renderTree();
  });
}
function winBar() {
  document.documentElement.classList.add('wbar');
  $('#winbar').hidden = false;
  $('#pop-x').onclick = () => window.close();
  if (POP) return;
  $('#pop-x').title = 'Close\nCloses this window.';
  $('#pop-max').hidden = false;
  $('#pop-min').onclick = () => DESKTOP!.osWindow('min');
  $('#pop-max').onclick = () => DESKTOP!.osWindow('max');
  DESKTOP!.onSize(sizeBar($('#pop-acts'), (k) => DESKTOP!.sizeWindow(k), 'win2', false));
}
if (POP) winBar();
else if (DESKTOP?.osWindow) Promise.resolve(DESKTOP.osWindow('ask')).then((ok) => ok === true && winBar(), () => {});
