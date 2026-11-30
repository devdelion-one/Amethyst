import './railreset.ts';
import '../base/hitch.ts';
import '../base/editmenu.ts';
import { bound } from '../base/binds.ts';
import { setRailBadge, setRailBtnState } from './railbtns.ts';
import './landing.ts';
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
import { openDash } from '../dash/dash.ts';
import { archiveOpenNote, closeEditorNow, flushNow, openMoved, renderEditorMeta, replaceOpenBody, setOpenDir } from '../editor/editor.ts';
import { addProject, moveExt, openFiles, showWsEditor, switchLevel, switchWorkspace } from './levels.ts';
import { web } from '../minds/minds.ts';
import { flushTexts } from './textfile.ts';
import { warmCode } from '../base/textbox.ts';
import { floatOpen, inboxTab } from './float.ts';
import { levelKey, S, showPid } from '../base/model.ts';
import { addAgent, chatFromText, chatPlaces, chatTo, openSettings, paintSwitch, sendChat, showAgent } from './modes.ts';
import { pooled } from '../chat/chat.ts';
import { debugStart } from '../debug/debug.ts';
import { page } from '../base/page.ts';
import type { Page } from '../base/page.ts';
import { renderSettings, settingsAt, settingsName } from './settings.ts';
import { watchUpdate } from '../install/update.ts';
import { level as tabsLevel } from './groups.ts';
import { chatsFor, openDiff, openReviewFile, openReviewTab, refToChat } from './frames.ts';
import { agentPanel } from './tabdrop.ts';
import { openInWindow } from './popout.ts';
import { openReview } from '../editor/review.ts';
import { openPage } from './pagewin.ts';
import { openActivity } from '../chat/activity.ts';
import { activeGroup, editorsOfAm, keepTab, openInTab, openView, shown, shows, sync, tabsState } from './tabs.ts';
import { newInTab } from './newfile.ts';
import { $, anyFailed, anyUnsaved, showErr } from '../base/util.ts';
import { filesEl, layout, mountFiles, moved, reload, reloadAll, render, renderList, sideNow } from './views.ts';
import { nameInTree, renderTree, reveal, treeRow } from './tree.ts';
import { hereIs, POP, SOLO, WIN } from '../base/windows.ts';

const DESKTOP = window.amethyst?.desktop ? window.amethyst : null;

const calls: Page = { openDash, chatFromText, editorsOf: editorsOfAm, activity: openActivity, review: openReview, reviewTab: openReviewTab, openReviewFile, openDiff: (d: any) => openDiff(d, true), openPage, showAgent, addAgent: (b: HTMLElement, place?: string) => addAgent('chat', b, '', undefined, place), agentPanel, sendChat, chatPlaces, chatTo, render, sideNow, reload: reloadAll, layout, moved, openMoved, renderTree, treeRow, renderList, nameInTree, shows, openInTab, openView, keepTab, reveal, openInWindow, toChat: refToChat, chatsFor, floatOpen, inboxTab, showWsEditor, moveExt, openFiles, shownPath: () => (tabsState() ? (shown(activeGroup())?.path ?? null) : null), flushNow, closeEditorNow, renderEditorMeta, setOpenDir, replaceOpenBody, archiveOpenNote, renderSettings, openSettings, openSettingsAt: settingsAt, settingsName, paintSwitch, setRailBtnState, setRailBadge, switchLevel, switchWorkspace, addProject, showGit: () => toggleGit(true), showSide, sideShown, sideOver, mountFiles, filesEl, gitRepo: gitRepoNow, gitRefresh: prChanged, openPr, newPr, openIssue, debug: debugStart };
Object.assign(page, calls);

let held = false;
window.addEventListener('beforeunload', (e) => {
  const all = Promise.all([flushNow(), flushTexts()]);
  if (!anyUnsaved()) return void (held = false);
  e.preventDefault();
  if (held || anyFailed() || !window.amethyst?.holdClose?.()) return void (held = false);
  held = true;
  const end = Date.now() + 1000, tick = (ms: number) => new Promise((r) => setTimeout(r, ms));
  (async () => {
    await Promise.race([all, tick(1000)]);
    while (anyUnsaved() && !anyFailed() && Date.now() < end) await tick(50);
    if (!(await window.amethyst!.closeHeld())) held = false;
  })();
});
window.addEventListener('pageshow', (e) => e.persisted && reload().catch(showErr));

if (location.search.includes('debug')) window.mind = { S, web, tabs: tabsState, bound, pooled };

showPid();
web.level(levelKey());
tabsLevel();
hereIs(() => ({ w: S.wid, p: S.pid }));
const takeFiles = async () => openFiles((await DESKTOP!.takeFiles()) || []);
if (DESKTOP && WIN === 1) DESKTOP.onFiles(takeFiles);
reload()
  .then(() => sync())
  .then(() => POP && !SOLO && new URLSearchParams(location.search).get('act') && newInTab('board'))
  .then((): unknown => DESKTOP && WIN === 1 && takeFiles())
  .then(() => watchUpdate())
  .then(() => requestIdleCallback(warmCode))
  .catch((e: unknown) => {
    showErr(e);
    $('#list').innerHTML = `<div class="hello">Can't reach the Amethyst server. Close Amethyst and start it again.</div>`;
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
