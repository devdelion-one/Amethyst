import '../base/migrate.ts';
import './railreset.ts';
import '../base/hitch.ts';
import '../base/editmenu.ts';
import { bound } from '../base/binds.ts';
import { setRailBadge, setRailBtnState } from './railbtns.ts';
import './landing.ts';
import './donesound.ts';
import { showSide, sideOver, sideShown, toggleGit } from './side.ts';
import { gitRepoNow, prChanged } from '../git/git.ts';
import { newPr, openPr } from '../github/ghpr.ts';
import { openIssue } from '../github/ghissue.ts';
import './edges.ts';
import './copies.ts';
import './keys.ts';
import './dnd.ts';
import '../usage/usage.ts';
import '../clips/clips.ts';
import './keyhelp.ts';
import './runask.ts';
import '../welcome/welcome.ts';
import '../report/report.ts';
import '../chatnote/chatnote.ts';
import '../phone/phone.ts';
import './treeinput.ts';
import './winlink.ts';
import './tabdrop.ts';
import './shortcuts.ts';
import { openDash } from '../dash/dash.ts';
import { archiveOpenNote, closeEditorNow, flushNow, openMoved, renderEditorMeta, replaceOpenBody, setOpenDir, whenSaved as whenEditorSaved } from '../editor/editor.ts';
import { addProject, moveExt, openFiles, showWsEditor, switchLevel, switchWorkspace } from './levels.ts';
import { web } from '../minds/minds.ts';
import { whenSaved as whenTextsSaved } from './textfile.ts';
import { warmCode } from '../base/textbox.ts';
import { floatOpen } from './float.ts';
import { levelKey, S, showPid } from '../base/model.ts';
import { esc } from '../base/text.ts';
import { addAgent, chatFromText, chatPlaces, chatTo, openSettings, paintSwitch, sendChat, showAgent } from './modes.ts';
import { pooled } from '../chat/chat.ts';
import { debugStart } from '../debug/debug.ts';
import { page } from '../base/page.ts';
import type { Page } from '../base/page.ts';
import { renderSettings, settingsAt, settingsName } from './settings.ts';
import { watchUpdate } from '../install/update.ts';
import { loadTabsAndChats } from './groups.ts';
import { chatsFor, openDiff, openReviewFile, openReviewTab, refToChat, showReview } from './frames.ts';
import { agentPanel } from './tabdrop.ts';
import { orchPanel } from '../orch/orch.ts';
import { openInWindow } from './popout.ts';
import { openPage } from './pagewin.ts';
import { openActivity } from '../chat/activity.ts';
import { activeGroup, editorsOfAm, keepTab, openInTab, openView, shown, shows, sync, tabsState } from './tabs.ts';
import { newInTab } from './newfile.ts';
import { $, anyFailed, anyUnsaved, showErr, whenAllSaved } from '../base/util.ts';
import { filesEl, layout, mountFiles, moved, reload, reloadAll, render, renderList, sideNow } from './views.ts';
import { nameInTree, renderTree, reveal, treeRow } from './tree.ts';
import { hereIs, POP, SOLO, WIN } from '../base/windows.ts';

const DESKTOP = window.amethyst?.desktop ? window.amethyst : null;

const calls: Page = { openDash, chatFromText, editorsOf: editorsOfAm, activity: openActivity, review: showReview, reviewTab: openReviewTab, openReviewFile, openDiff: (d) => openDiff(d, true), openPage, showAgent, addAgent: (b: HTMLElement, place?: string) => addAgent('chat', b, '', undefined, place), agentPanel: () => {
    const o = orchPanel(), e = agentPanel();
    if (!o || !e) return o || e;
    return { over: (x: number, y: number) => o.over(x, y) || e.over(x, y), drop: (a, x, y) => o.drop(a, x, y) || e.drop(a, x, y), hide: () => (o.hide(), e.hide()) };
  }, sendChat, chatPlaces, chatTo, render, sideNow, reload: reloadAll, layout, moved, openMoved, renderTree, treeRow, renderList, nameInTree, shows, openInTab, openView, keepTab, reveal, openInWindow, toChat: refToChat, chatsFor, floatOpen, showWsEditor, moveExt, openFiles, shownPath: () => (tabsState() ? (shown(activeGroup())?.path ?? null) : null), flushNow, closeEditorNow, renderEditorMeta, setOpenDir, replaceOpenBody, archiveOpenNote, renderSettings, openSettings, openSettingsAt: settingsAt, settingsName, paintSwitch, setRailBtnState, setRailBadge, switchLevel, switchWorkspace, addProject, showGit: () => toggleGit(true), showSide, sideShown, sideOver, mountFiles, filesEl, gitRepo: gitRepoNow, gitRefresh: prChanged, openPr, newPr, openIssue, debug: debugStart };
Object.assign(page, calls);

let held = false;
window.addEventListener('beforeunload', (e) => {
  const all = Promise.all([whenEditorSaved(), whenTextsSaved(), whenAllSaved(1000)]);
  if (!anyUnsaved()) return void (held = false);
  e.preventDefault();
  if (held || anyFailed() || !window.amethyst?.holdClose?.()) return void (held = false);
  held = true;
  (async () => {
    await Promise.race([all, new Promise((r) => setTimeout(r, 1000))]);
    if (!(await window.amethyst!.closeHeld())) held = false;
  })();
});
window.addEventListener('pageshow', (e) => e.persisted && reload().catch(showErr));

if (location.search.includes('debug')) window.mind = { S, web, tabs: tabsState, bound, pooled };

showPid();
web.level(levelKey());
loadTabsAndChats();
hereIs(() => ({ w: S.wid, p: S.pid }));
const takeFiles = async () => openFiles((await DESKTOP!.takeFiles()) || []);
if (DESKTOP && WIN === 1) DESKTOP.onFiles(takeFiles);
let opened = false;
reload()
  .then(() => (opened = true))
  .then(() => sync())
  .then(() => POP && !SOLO && new URLSearchParams(location.search).get('act') && newInTab('board'))
  .then((): unknown => DESKTOP && WIN === 1 && takeFiles())
  .then(() => watchUpdate())
  .then(() => requestIdleCallback(warmCode))
  .catch((e: unknown) => {
    showErr(e);
    if (!opened) $('#list').innerHTML = `<div class="hello">${(e as { status?: number }).status === 0 ? "Can't reach the Amethyst server. Close Amethyst and start it again." : esc((e as Error).message)}</div>`;
  });

const SELECT_SCOPE = '.chat, .dk-cell, .dk-rail, aside, .box, #start, #launch';
let scope: Element | null = null, pointerAt: PointerEvent | null = null;
const letGo = () => setTimeout(() => (scope = null), 50);
document.addEventListener(
  'pointerdown',
  (e) => {
    pointerAt = e;
    scope = e.button === 0 && !(e.target as Element).closest?.('input, textarea, select, [contenteditable="true"], .cm-editor, .xterm') ? (e.target as Element).closest?.(SELECT_SCOPE) || null : null;
  },
  true,
);
document.addEventListener('pointermove', (e) => scope && (pointerAt = e), true);
for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, letGo, true);
window.addEventListener('blur', () => (scope = null));
document.addEventListener('selectionchange', () => {
  const s = getSelection()!;
  if (!scope || !s.anchorNode || !scope.contains(s.anchorNode) || scope.contains(s.focusNode)) return;
  const r = document.createRange(), b = scope.getBoundingClientRect();
  r.selectNodeContents(scope);
  const first = pointerAt!.clientY < b.top || (pointerAt!.clientY < b.bottom && pointerAt!.clientX < b.left);
  s.setBaseAndExtent(s.anchorNode, s.anchorOffset, first ? r.startContainer : r.endContainer, first ? 0 : r.endOffset);
});
