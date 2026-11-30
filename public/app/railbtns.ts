import { togglePanel } from './pins.ts';
import { bound, show } from '../base/binds.ts';
import { barMenu, copyHook, ICONS, menuButton, menuEl, menuOpen, menuQuery, paintNewBtn, popMenu } from '../base/controls.ts';
import { ask } from '../base/dialog.ts';
import { topBarMenu } from './topbar.ts';
import { renderEditorMeta } from '../editor/editor.ts';
import { toggleInbox } from './float.ts';
import { openWindow } from './popout.ts';
import { web } from '../minds/minds.ts';
import { addAgent } from './modes.ts';
import { stripMenu } from './railside.ts';
import { api, S } from '../base/model.ts';
import { newQuickAgent, toggleQuickAgent } from '../chat/qagent.ts';
import { agentRight, agentShort, pinOf } from '../base/agentmenu.ts';
import { PROG, toggleQuick } from '../terminal/qterm.ts';
import { ueBtnPic, ueMenu, ueTip, ueWinTip } from '../ue/rail.ts';
import { ueClick } from '../ue/ue.ts';
import { I_WIN } from '../ue/uestate.ts';
import { showWindow } from '../ue/window.ts';
import { gem } from '../base/kinds.ts';
import { shows } from './tabs.ts';
import { page } from '../base/page.ts';
import { tell } from '../base/notify.ts';
import { userOf } from '../usage/usage.ts';
import { chatsOn, isOff, onPref } from '../base/prefs.ts';
import { onTheme, setTheme } from '../base/theme.ts';
import { $, agentName, AM, quietly, showErr } from '../base/util.ts';
import { esc } from '../base/text.ts';
import { forgetAm } from '../base/windows.ts';
import { render } from './views.ts';
import { MAKE } from './quick.ts';
import { baseOf } from './slots.ts';
import { sideShown, toggleGit, toggleGithub, toggleIndex, toggleSetup } from './side.ts';
import './timer.ts';

const act = (el: HTMLElement, icon: string, word: string) => {
  el.innerHTML = ICONS[icon];
  el.setAttribute('aria-label', word);
};
act($('#btn-index'), 'explorer', 'explorer');
act($('#btn-git'), 'git', 'source control');
act($('#btn-github'), 'pr', 'GitHub');
act($('#btn-setup'), 'setup', 'agent setup');
act($('#btn-site'), 'site', 'site');
act($('#btn-settings'), 'settings', 'settings');
const actTitle = (sel: string, what: string, id: string) => {
  const el = $(sel);
  el.title = what;
  el.dataset.tipKeys = `${id}:show or hide`;
  el.dataset.tipSet = `keys/more:${id}`;
};
actTitle('#btn-index', "Explorer\nThe project's files and folders.", 'explorerKey');
actTitle('#btn-git', 'Source control\nCommit, push and switch branches.', 'gitKey');
$('#btn-index').addEventListener('click', () => toggleIndex());
$('#btn-git').addEventListener('click', () => toggleGit());
$('#btn-github').addEventListener('click', () => toggleGithub());
$('#btn-setup').addEventListener('click', () => toggleSetup());
const STRIP = [['explorer', '#btn-index'], ['git', '#btn-git'], ['github', '#btn-github'], ['agent setup', '#btn-setup'], ['site', '#btn-site']];
const paintStrip = () => STRIP.forEach(([k, sel]) => ($(sel).hidden = isOff('act:off', k)));
paintStrip();
onPref('act:off', () => {
  if (isOff('act:off', 'agent setup') && S.sideView === 'setup' && sideShown()) toggleSetup(false);
  if (isOff('act:off', 'github') && S.sideView === 'github' && sideShown()) toggleGithub(false);
  paintStrip();
});
barMenu(':is(#switch, #dash > .slots) > .sv[data-g=strip]', '', { open: (el, e) => stripMenu(el, e.clientX, e.clientY) });
barMenu('#pins > .bt', '');

const newWindowKey = () => show(bound('newWindowKey'));
act($('#btn-pins'), 'pin', 'pinned');
actTitle('#btn-pins', 'Pinned\nShows or hides the list of the files and chats you pinned.', 'pinsKey');
$('#btn-pins').addEventListener('click', togglePanel);
act($('#btn-win'), 'window', 'new window');
const winTitle = () => {
  const b = $('#btn-win');
  b.title = window.amethyst?.newAmethyst ? 'New window\nOpens another window of this Amethyst, or a new Amethyst with its own tabs, chats and account.' : 'New window\nOpens another window of the app.';
  b.dataset.tipKeys = 'newWindowKey:new window';
};
winTitle();
$('#btn-win').addEventListener('mouseover', winTitle);
let amAccts: { accounts?: ({ id: string; signedIn?: boolean; email?: string } & Record<string, any>)[]; ams?: Record<number, string> } | null = null;
const acctOf = (n: number) => {
  const c = amAccts?.accounts?.find((x) => x.id === (amAccts!.ams?.[n] || amAccts!.ams?.[1]));
  return c && { name: c.signedIn ? userOf(c) : 'not signed in', tip: `its claude account${c.email ? ': ' + c.email : ''}\n\nswitch it in usage, from that Amethyst` };
};
const fillAccts = (m: HTMLElement) => m.querySelectorAll<HTMLElement>('[data-acct]').forEach((s) => {
  const c = acctOf(+s.dataset.acct!);
  s.textContent = c?.name || '';
  s.hidden = !c;
});
async function winMenu() {
  const b = $('#btn-win').getBoundingClientRect(), key = newWindowKey(), all = (await window.amethyst!.amethysts?.()) || [];
  const card = (a: { n: number; open?: boolean }) => {
    const me = a.n === AM, st = me ? 'me' : a.open ? 'open' : 'closed';
    const inner = `<b class="am-n">Amethyst ${a.n}</b><span class="am-st ${st}">${({ me: 'this one', open: 'open', closed: 'closed' } as Record<string, string>)[st]}</span><span class="am-acct"><span class="am-chip" data-acct="${a.n}" hidden></span></span>`;
    const x = a.open || a.n === 1 ? '<span class="qk-pin"></span>' : `<button class="qk-pin" data-forget="${a.n}" title="Forget Amethyst ${a.n}\nDeletes its tabs, layouts and sets, after asking. Its chats keep running, in Amethyst 1's list." aria-label="forget Amethyst ${a.n}">×</button>`;
    return `<div class="qk-row am-card">${me ? `<div class="mi" data-me>${inner}</div>` : `<button class="mi" data-am="${a.n}">${inner}</button>`}${x}</div>`;
  };
  const plus = (attr: string, what: string, d: string, k = '') => `<button class="mi am-new" ${attr}><span class="am-plus">+</span><span class="am-t">${what}<span class="am-d">${d}</span></span>${k && `<kbd>${esc(k)}</kbd>`}</button>`;
  const html = `<div class="am-lbl"><span>Amethysts</span><span>account</span></div>${all.map(card).join('')}<div class="sep"></div>`
    + plus('data-win', 'a new window of this Amethyst', 'for a second screen: shares its tabs, sets and chats', key)
    + plus('data-new', 'a new Amethyst', 'separate: its own tabs, sets, chats and account');
  popMenu(b.right + 6, b.top, html, async (btn) => {
    const d = btn.dataset;
    if ('win' in d) return openWindow();
    if (d.am) return window.amethyst!.openAmethyst(+d.am);
    if (d.forget && (await ask({ title: `Forget Amethyst ${d.forget}?`, text: "Its tabs, layouts and sets are deleted. Its chats keep running, in Amethyst 1's list.", confirm: true }))) {
      api('PUT', '/api/agent/account', { dropAm: +d.forget }).catch(showErr);
      return forgetAm(+d.forget);
    }
    if ('new' in d) return window.amethyst!.newAmethyst();
  });
  const m = menuEl()!;
  menuQuery('[data-me]')?.addEventListener('click', (e) => tell(e.currentTarget as HTMLElement, { title: "You're already in this one", ms: 2500 }));
  fillAccts(m);
  const r = await quietly(api('GET', '/api/agents/usage?age=3600000'), null);
  if (!r?.claude) return;
  amAccts = r.claude;
  if (menuOpen()) fillAccts(m);
}
menuButton($('#btn-win'), () => (window.amethyst?.newAmethyst ? winMenu() : openWindow()));

const sb = $('#btn-scratch');
sb.innerHTML = gem('scratch');
sb.setAttribute('aria-label', 'scratch pad');
const scratchTitle = () => {
  sb.title = 'Scratch pad\nA page to write on quickly, from anywhere.';
  sb.dataset.tipKeys = 'scratch:show or hide';
};
scratchTitle();
sb.addEventListener('mouseover', scratchTitle);
sb.addEventListener('click', () => MAKE.scratch[4]());

const kb = $('#btn-sketch');
kb.innerHTML = gem('sketch');
kb.setAttribute('aria-label', 'sketch board');
const sketchTitle = () => {
  kb.title = 'Sketch board\nA board to paint on and drop images onto.';
  kb.dataset.tipKeys = 'sketch:show or hide';
};
sketchTitle();
kb.addEventListener('mouseover', sketchTitle);
kb.addEventListener('click', () => MAKE.sketch[4]());

const QT: Record<string, string[]> = { term: ['terminal', '', 'quickTerm'], pwsh: ['PowerShell', '<b class="qk-tag">ps</b>', 'quickPwsh'] };
for (const [kind, [name, tag, bind]] of Object.entries(QT)) {
  const b = $('#btn-q' + kind);
  b.innerHTML = gem('term') + tag;
  b.setAttribute('aria-label', 'quick ' + name);
  b.hidden = !PROG[kind as keyof typeof PROG];
  b.title = `Quick ${name}\nShows the project's quick ${name} from anywhere. Hidden, it keeps running.`;
  b.dataset.tipKeys = `${bind}:show or hide`;
  b.addEventListener('click', () => toggleQuick(kind));
}

const uw = $<HTMLElement>('#btn-uewin');
uw.innerHTML = I_WIN;
uw.setAttribute('aria-label', 'Unreal build window');
uw.dataset.tipKeys = 'ueWindow:show or hide';
uw.addEventListener('mouseover', () => (uw.title = ueWinTip()));
uw.addEventListener('click', () => showWindow());
uw.addEventListener('contextmenu', (e) => ueMenu(e));

const ub = $<HTMLElement>('#btn-ue');
ub.dataset.tipKeys = 'ueBuild:build';
ub.addEventListener('mouseover', () => (ub.title = ueTip()));
ub.addEventListener('click', (e) => ueClick(e));
ub.addEventListener('contextmenu', (e) => ueMenu(e));

const qa = $('#btn-qagent');
qa.innerHTML = gem('ai');
qa.setAttribute('aria-label', 'Quick Agent');
qa.addEventListener('mouseover', () => {
  const k = pinOf('quick');
  qa.title = `Quick Agent\nShows the project's Quick Agent from anywhere. Hidden, it keeps working.${chatsOn().length > 1 ? `${k ? ` A new quick chat is ${agentName(k)}.` : ''}\n\nRight-click to pick the agent a new quick chat uses.` : ''}`;
  qa.dataset.tipKeys = 'quickAgent:show or hide';
});
qa.addEventListener('click', () => toggleQuickAgent());
qa.addEventListener('contextmenu', (e: MouseEvent) => agentRight('quick', e, (k) => newQuickAgent(k), ['all rail & dashboard buttons', () => topBarMenu(e.clientX, e.clientY)]));

const nc = $('#btn-newchat');
export const ncInner = () => {
  const on = chatsOn(), k = pinOf('top'), one = on.length === 1 ? on[0][0] : k;
  return gem('ai') + `<span class="nc-l">${esc(one ? `+ ${agentShort(one)}` : '+ Agent')}</span>`;
};
const ncTip = () => {
  const on = chatsOn(), k = pinOf('top');
  const one = on.length === 1 ? on[0][1] : k ? agentName(k) : '';
  nc.title = `New agent\nStarts a new chat with ${one || 'the agent you pick'}: a tab in the editor, a window in agents, a chat in orchestration.\n\nRight-click to pick another agent, pin one, or change its size and color.`;
  nc.setAttribute('aria-label', one ? `a new ${one} chat` : 'a new agent chat');
};
const ncPaint = () => {
  nc.innerHTML = ncInner();
  ncTip();
};
ncPaint();
nc.addEventListener('mouseover', ncTip);
onPref('agents:off', ncPaint);
onPref('agent:pin', ncPaint);
onPref('newbtn:big', ncPaint);
menuButton(nc, () => addAgent());
nc.addEventListener('contextmenu', (e: MouseEvent) => agentRight('top', e, (k) => addAgent('chat', nc, k), ['all rail & dashboard buttons', () => topBarMenu(e.clientX, e.clientY)], true, nc.closest('#dash') ? (copyHook.ref() || 'btn:newchat') : ''));

const ib = $('#btn-inbox');
ib.innerHTML = gem('inbox');
ib.setAttribute('aria-label', 'the inbox');
const inboxTitle = () => {
  ib.title = 'Inbox\nA window with every file in the inbox.';
  ib.dataset.tipKeys = 'inboxKey:show or hide';
};
inboxTitle();
ib.addEventListener('mouseover', inboxTitle);
ib.addEventListener('click', () => toggleInbox());

const BTNS: Record<string, [string, string, HTMLElement]> = { scratch: ['drafts:off', 'scratch', sb], sketch: ['drafts:off', 'sketch', kb], inbox: ['drafts:off', 'inbox', ib], term: ['qterm:off', 'term', $('#btn-qterm')], pwsh: ['qterm:off', 'pwsh', $('#btn-qpwsh')], agent: ['qterm:off', 'agent', qa], newchat: ['qterm:off', 'newchat', nc], more: ['barend:off', 'more', $('#btn-more')], pins: ['barend:off', 'pins', $('#btn-pins')], win: ['barend:off', 'win', $('#btn-win')] };
const paintBtns = () => Object.values(BTNS).forEach(([key, id, el]) => el.classList.toggle('off', isOff(key, id)));
paintBtns();
onPref('drafts:off', paintBtns);
onPref('qterm:off', paintBtns);
onPref('barend:off', paintBtns);

for (const g of ['quick', 'agent', 'win', 'ue']) barMenu(`:is(#switch, #dash > .slots) > .sv[data-g=${g}]`, '', { open: (_el, e) => topBarMenu(e.clientX, e.clientY, { tray: g }) });

const desk = window.amethyst, hb = $('#st-hitch');
if (desk?.hitchWindow) {
  const lit = (on: boolean) => (hb.classList.toggle('on', on), hb.setAttribute('aria-expanded', String(on)));
  hb.innerHTML = ICONS.bug;
  hb.title = 'Freeze log\nShows or hides a live window of what was slow, and what each click redrew and loaded.';
  hb.hidden = false;
  hb.addEventListener('click', () => desk.hitchWindow(hb.classList.contains('on') ? null : true).then(lit));
  desk.onHitchPop(lit);
  desk.hitchWindow().then(lit);
}

onTheme(() => {
  paintNewBtn();
  web.refreshTheme();
  if (shows('settings')) page.renderSettings();
  if (S.open) renderEditorMeta();
  render();
});
export function setRailBtnState(id: string, states: Record<string, boolean>) {
  const b = $<HTMLElement | null>('#' + id);
  if (!b) return;
  for (const [k, v] of Object.entries(states)) b.classList.toggle(k, v);
}
export function setRailBadge(id: string, n: number) {
  const btn = $<HTMLElement | null>('#' + id);
  if (!btn) return;
  let badge = btn.querySelector<HTMLElement>('.act-n');
  if (!badge) btn.append((badge = Object.assign(document.createElement('span'), { className: 'act-n' })));
  badge.hidden = !n;
  badge.textContent = n > 99 ? '99+' : String(n);
}

export function railBtnPic(ref: string): string {
  const k = baseOf(ref);
  if (k === 'btn:index') return `<button id="btn-index">${ICONS.explorer}</button>`;
  if (k === 'btn:git') return `<button id="btn-git">${ICONS.git}</button>`;
  if (k === 'btn:github') return `<button id="btn-github">${ICONS.pr}</button>`;
  if (k === 'btn:setup') return `<button id="btn-setup">${ICONS.setup}</button>`;
  if (k === 'btn:site') return `<a id="btn-site">${ICONS.site}</a>`;
  if (k === 'btn:win') return `<button id="btn-win">${ICONS.window}</button>`;
  if (k === 'btn:pins') return `<button id="btn-pins">${ICONS.pin}</button>`;
  if (k === 'btn:ue') return `<button id="btn-ue">${ueBtnPic()}</button>`;
  if (k === 'btn:uewin') return `<button id="btn-uewin">${I_WIN}</button>`;
  if (k === 'btn:inbox') return `<button id="btn-inbox">${gem('inbox')}</button>`;
  if (k === 'btn:qagent') return `<button id="btn-qagent">${gem('ai')}</button>`;
  if (k === 'btn:qpwsh') return `<button id="btn-qpwsh">${gem('term')}<b class="qk-tag">ps</b></button>`;
  if (k === 'btn:qterm') return `<button id="btn-qterm">${gem('term')}</button>`;
  if (k === 'btn:sketch') return `<button id="btn-sketch">${gem('sketch')}</button>`;
  if (k === 'btn:scratch') return `<button id="btn-scratch">${gem('scratch')}</button>`;
  if (k === 'btn:more') return `<button id="btn-more">${ICONS.newAny}</button>`;
  if (k === 'btn:newchat') return `<button id="btn-newchat">${ncInner()}</button>`;
  return '';
}
export const qagentBtnPic = (): string => `<button class="pn-qa" tabindex="-1">${gem('ai')}</button>`;

export function useTheme(name: string) {
  setTheme(name);
}
