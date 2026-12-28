import { ask } from '../base/dialog.ts';
import { bands, ICONS, MARK_NOS, markName, menuHead, popMenu } from '../base/controls.ts';
import { TOOL_DEF } from '../base/drive.ts';
import { appSettings, putSettings } from '../base/appsettings.ts';
import type { Tools } from '../base/drive.ts';
import { repairLine, setShare } from '../base/accounts.ts';
import { icon } from '../base/icon.ts';
import { gem } from '../base/kinds.ts';
import { api } from '../base/model.ts';
import { page } from '../base/page.ts';
import { chatOn, isChanged, isOff, keyed, pref, PREFS, resetPref, setOff, setPref } from '../base/prefs.ts';
import { theme as tokens } from '../base/theme.ts';
import { agentOf } from '../base/agents.ts';
import { agentPrograms } from '../base/stream.ts';
import { esc } from '../base/text.ts';
import { CHATS, setSave, showErr, shortAgent } from '../base/util.ts';
import { writerLine, writerRowClick, writerRowHtml } from '../base/writer.ts';
import { defaultModeLabel, defaultModeMap, defaultModeOf, defaultModesFor, setDefaultMode } from '../base/defaultmode.ts';
import { marksRowHtml } from './setchat.ts';
import { pinClick, pinHtml, pinInit } from './setpin.ts';
import { addPart, box, chipAt, dot, HEX, pickHex, rowHtml } from './setstd.ts';
import type { At, Choice, Item, Row } from './setstd.ts';
import { andList, upFirst } from '../base/words.ts';

export const AGENTS_LEAD = 'Which agents you use, what a click on + opens, the writing helper, how working and finished chats show, Claude\'s cache, switching agents, marks, worktrees, Claude accounts and what chats may do with Amethyst\'s tools.';

type Acc = { id: string; email?: string; where?: string; share?: 'main' | 'all' | 'own'; fixed?: string[]; kept?: string[]; waits?: string[] };

const DESKTOP = window.amethyst?.desktop ? window.amethyst : null;
const redraw = () => page.renderSettings();
const at = (key: string, o: Partial<At> = {}): At => ({ key, place: 'ag', ...o });
const shown = (key: string) => {
  const e = PREFS[key];
  return (!!DESKTOP || !e.desktop) && (!e.when || e.when());
};

const sw = (key: string, old: string, o: Partial<Row> = {}): Row => {
  const e = PREFS[key], on = () => keyed(e.on || ''), off = () => keyed(e.off || '');
  return {
    id: key, key, sw: 'onoff', plain: true, noPic: true, at: [at(key)],
    own: { label: e.label, desc: e.desc, find: `${old} ${e.on} ${e.off}` },
    state: () => (pref(key) ? on() : off()), alt: () => (pref(key) ? off() : on()), ...o,
  };
};
const pk = (key: string, old: string): Row => {
  const e = PREFS[key], cs = () => e.choices as Choice[];
  return {
    id: key, key, plain: true, noPic: true, at: [at(key)],
    own: { label: e.label, desc: e.desc, find: `${old} ${cs().flatMap(([, l, t]) => [l, t]).join(' ')}` },
    pick: { get: () => pref(key), set: (v) => setPref(key, v), def: e.def, choices: cs, reset: `p:${key}` },
  };
};

const agentsOn = () => CHATS.filter(([k]) => !isOff('agents:off', k));
const agentsRow = (): Row => ({
  id: 'ag:agents', key: 'agents:off', sw: 'none', plain: true, noPic: true, at: [at('agents:off')],
  own: { label: PREFS['agents:off'].label, desc: PREFS['agents:off'].desc, find: 'agents in use' },
  state: () => {
    const on = agentsOn().map(([, l]) => shortAgent(l)), off = CHATS.filter(([k]) => isOff('agents:off', k)).map(([, l]) => shortAgent(l));
    return `${andList(on)} can start new chats.${off.length ? ` ${andList(off)} can't. Their chats stay.` : ''}`;
  },
  list: () => {
    const last = agentsOn().length === 1;
    return CHATS.map(([k, l]): Item => {
      const on = !isOff('agents:off', k);
      return { id: k, name: shortAgent(l), look: gem('ai'), on, set: (v) => setOff('agents:off', k, !v), lock: on && last ? 'At least one agent stays on. Turn another one on first.' : '' };
    });
  },
  changed: () => isChanged('agents:off'),
});

const ringsRows = (): Row[] => (shown('agent:pinRings') ? [sw('agent:pinRings', 'Pin rings in the agent lists')] : []);

function pickDefaultMode(agent: string, label: string, btn: HTMLElement) {
  const cur = defaultModeOf(agent);
  const opts = [{ value: '', name: 'Agent default' }, ...defaultModesFor(agent)];
  const rows = opts.map((o) => {
    const on = o.value === cur;
    const ic = o.value ? icon(o.value) : '';
    return `<button class="mi pick chk${on ? ' on' : ''}" role="menuitemradio" aria-checked="${on}" data-dm="${esc(o.value)}" data-shut>${ic ? `<i class="tb-ic">${ic}</i>` : ''}<span class="mi-n">${esc(o.name)}</span></button>`;
  }).join('');
  const r = btn.getBoundingClientRect();
  const [m] = agentOf(agent)?.mark || ['•'];
  popMenu(r.left, r.bottom + 6, menuHead(m, `${label} default mode`) + bands({ pick: ['mode', rows] }), (b) => {
    if (b.dataset.dm == null) return;
    const v = b.dataset.dm;
    setDefaultMode(agent, v);
    setSave(`Default mode: ${label}, ${defaultModeLabel(agent, v)}`);
    redraw();
  });
}
const defaultModeState = () => {
  const m = defaultModeMap();
  const set = CHATS.filter(([k]) => m[k]).map(([k, l]) => `${shortAgent(l)}: ${defaultModeLabel(k, m[k])}`);
  return set.length ? `${set.join('; ')}.` : 'Every agent starts in its own default mode.';
};
const defaultModeRow = (): Row => ({
  id: 'ag:defaultMode', key: 'agent:defaultMode', sw: 'none', plain: true, noPic: true, at: [at('agent:defaultMode')],
  own: { label: PREFS['agent:defaultMode'].label, desc: PREFS['agent:defaultMode'].desc, find: 'default mode bypass skip permissions auto plan sandbox accept edits' },
  state: defaultModeState,
  list: () => CHATS.filter(([k]) => !isOff('agents:off', k) || defaultModeOf(k)).map(([k, l]): Item => {
    const [m, c] = agentOf(k)?.mark || ['•', ''];
    const name = shortAgent(l), cur = defaultModeLabel(k);
    return {
      id: k,
      name,
      look: `<i style="${c ? 'color:' + c : ''}">${m}</i>`,
      btn: {
        label: `${cur} ▾`,
        tip: `Default mode for ${name}\nUsed when a new ${name} chat starts in a project with no remembered mode.`,
        run: (btn) => pickDefaultMode(k, name, btn),
      },
    };
  }),
  reset: () => (resetPref('agent:defaultMode'), setSave('Default mode: reset'), redraw()),
  changed: () => Object.values(defaultModeMap()).some(Boolean),
});

const writerRow = (): Row => ({
  id: 'ag:writer', key: 'writer:use', sw: 'none', plain: true, noPic: true, at: [at('writer:use')],
  own: { label: 'Who writes commit messages and pull request descriptions', desc: 'It writes when you click ✦. Pick the agent first, then its model.', find: 'Writing helper' },
  state: writerLine, ctl: writerRowHtml, changed: () => isChanged('writer:use'),
});

const workColorNow = () => {
  const c = String(pref('work:color') || '').trim().toLowerCase();
  return c === 'accent' ? 'accent' : HEX.test(c) ? 'any' : '';
};
const workColorChoices = (): Choice[] => {
  const c = String(pref('work:color') || '').trim().toLowerCase();
  return [
    ['', 'Grey', 'The working mark is grey.'],
    ['accent', 'Accent', 'The working mark is in the accent colour.', dot(tokens().accent)],
    ['any', 'Any colour', 'The working mark is in the colour you picked.', dot(HEX.test(c) ? c : '#888888')],
  ];
};
const workColorRow = (): Row => ({
  id: 'work:color', key: 'work:color', plain: true, noPic: true, at: [at('work:color')],
  own: { label: PREFS['work:color'].label, desc: PREFS['work:color'].desc, find: 'working mark color grey accent pick any colour' },
  pick: {
    get: workColorNow,
    set: (v) => {
      if (v !== 'any') return setPref('work:color', v);
      pickHex(chipAt('work:color', 'any'), String(pref('work:color') || ''), (hex) => (setPref('work:color', hex), setSave(`Working mark colour: ${hex}`), redraw()));
    },
    def: '',
    choices: workColorChoices,
    reset: 'p:work:color',
  },
  state: () => (workColorChoices().find(([v]) => v === workColorNow()) || ['', '', ''])[2],
});

const workRows = (): Row[] => [pk('work:mark', 'Something working shows'), sw('work:moves', 'Working mark moves'), workColorRow(), pk('tab:done', 'a tab whose agent finished'), sw('done:sound', 'Sound when a chat finishes')];
const cacheRows = (): Row[] => [...(shown('cache:notice') ? [sw('cache:notice', "Notice before a chat's cache runs out")] : []), sw('cache:color', "Color a chat's time as its cache runs out")];
const noticeRows = (): Row[] => (shown('notice:screen') ? [pk('notice:screen', 'chat notifications show on')] : []);
const moveRows = (): Row[] => [
  pk('chat:beside', 'ctrl click on an earlier chat'),
  sw('chat:setupAt', 'at mention global memory instructions rules skills agent setup'),
  sw('scratch:chatGo', 'follow the chat you send scratch text to'),
  sw('deck:moveGo', 'follow a chat you move with »'),
  ...(shown('deck:setAms') ? [sw('deck:setAms', 'other Amethysts in the » menu')] : []),
];
const switchRows = (): Row[] => [sw('chat:handoffAsk', 'continue with another agent improved handoff')];
const subRows = (): Row[] => [sw('subagents:on', 'Advanced subagents mode')];
const clearRows = (): Row[] => [sw('clear:ask', 'Ask before clearing a chat'), sw('rewind:files', 'restore points for going back')];
const longRows = (): Row[] => [sw('chat:recent', 'draw only the recent part of long chats')];

const markLook = (n: number) => `<i class="mk-d m${n}">${ICONS['mark' + n]}</i>`;
function setMark(n: number, v: string) {
  const names = [...pref('marks:names')];
  names[n - 1] = v.trim().slice(0, 40);
  for (let i = 0; i < names.length; i++) names[i] ??= '';
  setPref('marks:names', names);
}
const marksRow = (): Row => ({
  id: 'ag:marks', key: 'marks:names', sw: 'none', plain: true, noPic: true, at: [at('marks:names')],
  own: { label: 'Mark names', desc: 'What each mark means to you, on chats, files and folders.', find: 'marks' },
  state: () => `Your marks are called ${andList(MARK_NOS.map(markName))}.`,
  list: () => MARK_NOS.map((n): Item => ({ id: String(n), name: `Mark ${n}`, look: markLook(n), field: { get: () => pref('marks:names')[n - 1] ?? '', set: (v) => setMark(n, v), label: `Name of mark ${n}`, ph: `mark ${n}` } })),
  changed: () => isChanged('marks:names'),
});

const archNow = () => appSettings(redraw) || {};
async function putArch(body: Record<string, unknown>, said: () => string) {
  try {
    await putSettings(body);
    setSave(said());
  } catch (e) {
    showErr(e);
  }
  redraw();
}
const setWorktrees = (to: string) => putArch({ worktrees: to }, () => `Worktrees folder: ${archNow().worktrees}`);
async function changeWorktrees() {
  const now = archNow().worktrees || '';
  const to = DESKTOP
    ? await DESKTOP.pickFolder({ title: 'the worktrees folder', defaultPath: now })
    : await ask({ title: 'Worktrees folder', text: "Where new chats' worktrees go: a folder outside your projects. The ones made already stay where they are.", label: 'folder', value: now });
  if (to && to.trim() && to.trim() !== now) await setWorktrees(to.trim());
}
const worktreesRow = (): Row => ({
  id: 'ag:wt', key: 'ag:wt', sw: 'none', plain: true, noPic: true, at: [at('ag:wt', { on: () => true })],
  own: { label: 'Worktrees folder', desc: 'It must be outside every project. The worktrees made already stay where they are. On your projects\' drive, paths are shorter and the system drive stays free.', find: 'worktrees folder' },
  state: () => (archNow().worktrees ? "New chats' worktrees go in the folder below." : 'Looking for the worktrees folder.'),
  value: () => archNow().worktrees || '',
  btn: { label: 'Change…', tip: 'Change\nAnother folder for new worktrees. The ones already made stay where they are.', run: () => void changeWorktrees() },
  reset: () => void setWorktrees(''), changed: () => !!archNow().worktrees && archNow().worktrees !== archNow().worktreesDefault,
});

const TOOLS: [keyof Tools, string, string, string, string, string][] = [
  ['chats', 'Chats can drive other chats', 'chats can drive other chats', "A chat you ask can send work to this project's other chats, wait for them, read their answers and set their model.", "Only you start and drive chats, in Amethyst's own window. @ lists only files.", "Agents outside Amethyst and terminals follow the same switch. An agent's own built-in subagents work either way."],
  ['asks', "Chats can answer other chats' permission asks", "chats answer other chats' permission asks", "Other chats, agents outside Amethyst and terminals can answer a chat's asks, but nothing is allowed on its own and subagents' asks still come to you. When a chat skips permissions, you can let each subagent it starts skip them too.", 'Only you answer when a chat asks to run a command or edit a file.', "This is a big change: with it on, other chats can let a chat run commands without you. Adding a project, Unreal builds, calls and changes in the debugged program, and a repo's hooks no longer ask you first either."],
  ['path', 'The amethyst command in terminals', 'the amethyst command in terminals', 'New terminals can run the amethyst command.', "New terminals don't know the amethyst command.", 'Agents outside Amethyst connect with amethyst mcp add.'],
  ['debug', 'Chats can control the debugger', 'agents can control the debugger', 'A chat you ask can start, step and pause the debugger, set breakpoints and change values. You see each step in the debug column.', 'Chats can only read where it stopped, the stack and the variables.', 'Agents outside Amethyst and terminals follow the same switch. Ending Unreal Editor needs them to say so outright.'],
];
const toolNow = (k: keyof Tools) => (archNow().tools || TOOL_DEF)[k];
const setTool = (k: keyof Tools, v: boolean, label: string) => putArch({ tools: { [k]: v } }, () => `${label}: ${archNow().tools![k] ? 'on' : 'off'}`);
const toolRows = (): Row[] => TOOLS.map(([k, label, old, on, off, desc]) => ({
  id: `ag:tool:${k}`, key: `ag:tool:${k}`, sw: 'onoff', plain: true, noPic: true,
  at: [at(`ag:tool:${k}`, { on: () => toolNow(k), set: (v) => void setTool(k, v, label), def: TOOL_DEF[k] })],
  own: { label, desc, find: `${old} ${on} ${off}` },
  state: () => (toolNow(k) ? on : off), alt: () => (toolNow(k) ? off : on),
  reset: () => void setTool(k, TOOL_DEF[k], label), changed: () => toolNow(k) !== TOOL_DEF[k],
}));

const SHARE: Choice[] = [
  ['all', 'Shared with main', "This account uses the main account's CLAUDE.md, settings, rules, skills, plugins and memory."],
  ['own', 'Its own', 'This account has its own copies of CLAUDE.md, settings, rules, skills, plugins and memory.'],
];
let accs: Acc[] | null = null, accsAsked = false;
function accsNow() {
  if (!accsAsked) {
    accsAsked = true;
    api('GET', '/api/agent/accounts/setup').then((r) => ((accs = r.accounts), redraw()), () => ((accs = []), redraw()));
  }
  return accs || [];
}
const added = () => accsNow().filter((a) => a.share && a.share !== 'main');
const whoOf = (a: Acc) => (a.id === 'default' ? 'Main account' : a.email ? a.email.split('@')[0] : a.id);
function accState() {
  const own = added().filter((a) => a.share === 'own').map(whoOf), all = added().filter((a) => a.share !== 'own').map(whoOf);
  if (!added().length) return 'Only the main account is set up.';
  return [all.length ? `${andList(all)} ${all.length > 1 ? 'use' : 'uses'} the main account's CLAUDE.md, settings, rules, skills, plugins and memory.` : '', own.length ? `${andList(own)} ${own.length > 1 ? 'have their' : 'has its'} own copies.` : ''].filter(Boolean).join(' ');
}
const accRows = (): Row[] => (accsNow().length && chatOn('claude') ? [{
  id: 'ag:accounts', key: 'ag:accounts', sw: 'none', plain: true, noPic: true, noReset: true, at: [at('ag:accounts', { on: () => true })],
  own: { label: 'What each Claude account shares with the main one', desc: 'Chat history is shared either way, so chats move between accounts.', find: 'claude accounts shared with main its own' },
  state: accState,
  list: () => accsNow().map((a): Item => {
    const fix = repairLine({ ...a, repair: a.share === 'main' ? null : { fixed: a.fixed || [], kept: a.kept || [], waits: a.waits || [] } });
    const sub = [a.where || '', fix ? `${upFirst(fix)}.` : ''].filter(Boolean).join(' ');
    return {
      id: a.id, name: whoOf(a), sub,
      ...(a.share && a.share !== 'main' ? { pick: { get: () => a.share as string, set: (v: string) => void (a.share !== v && setShare(a.id, v).then(() => ((accsAsked = false), redraw()), showErr)), choices: () => SHARE } } : {}),
    };
  }),
}] : []);

const parts = [agentsRow, ringsRows, defaultModeRow, writerRow, workRows, cacheRows, noticeRows, moveRows, switchRows, subRows, clearRows, longRows, marksRow, worktreesRow, accRows, toolRows];
addPart({ rows: () => parts.flatMap((f) => f()), example: () => '', home: 'agents' });

const rows = (list: Row[]) => list.map(rowHtml).join('');
const boxOf = (id: string, title: string, list: Row[], sub: string, pre = '', post = '') => (list.length || pre ? box(id, title, pre + rows(list) + post, sub) : '');
type CliInfo = { id: string; name: string; version: string | null; cliVersion?: string | null; latest?: string | null; updateAvailable?: boolean; hint: string };
let cliList: CliInfo[] | null = null, cliLoading = false, cliCheckedLatest = false;
const cliUpdating = new Set<string>(), cliErr = new Map<string, string>();
function loadClis(again = false, latest = false, draw = true) {
  if (cliLoading && !again) return;
  cliLoading = true;
  if (latest) cliCheckedLatest = true;
  if (draw) redraw();
  agentPrograms({ fresh: true, again, latest: latest || cliCheckedLatest }).p.then(
    (r) => {
      cliList = r?.agents || [];
      cliLoading = false;
      redraw();
    },
    (e) => {
      cliLoading = false;
      showErr(e);
      redraw();
    },
  );
}
function cliBoxHtml() {
  if (!cliList && !cliLoading) loadClis(false, false, false);
  const items = cliList || CHATS.map(([id, name]): CliInfo => ({ id, name, version: null, cliVersion: null, hint: '' }));
  const trs = items.map((a) => {
    const [m, c] = agentOf(a.id)?.mark || ['•', ''];
    const ver = a.cliVersion || (a.id === 'claude' ? null : a.version);
    const busy = cliUpdating.has(a.id), err = cliErr.get(a.id);
    let st = '<span class="cli-st cli-dim">Checking…</span>', act = '';
    if (cliList) {
      if (err) st = `<span class="cli-st cli-err" title="${esc(err)}">Update failed</span>`;
      else if (!ver) st = `<span class="cli-st cli-dim" title="${esc(a.hint || '')}">Not installed</span>`;
      else if (a.updateAvailable && a.latest) {
        st = `<span class="cli-st cli-new">New: ${esc(a.latest)}</span>`;
        act = `<button class="chip primary cli-upd" data-cli-update="${esc(a.id)}"${busy ? ' disabled' : ''}>${busy ? 'Updating…' : 'Update'}</button>`;
      } else if (a.latest) st = '<span class="cli-st cli-ok">Up to date</span>';
      else st = '<span class="cli-st cli-ok">Installed</span>';
    }
    return `<tr><td class="cli-ag"><i style="${c ? 'color:' + c : ''}">${m}</i>${esc(shortAgent(a.name))}</td><td class="cli-ver" title="${ver ? esc(ver) : ''}">${ver ? esc(ver) : '—'}</td><td>${st}</td><td class="cli-act">${act}</td></tr>`;
  }).join('');
  const bar = `<div class="cli-bar"><button class="chip" data-cli-check${cliLoading ? ' disabled' : ''}>${cliLoading ? 'Checking…' : 'Check for updates'}</button></div>`;
  const table = `<div class="cli-wrap"><table class="cli-tbl"><thead><tr><th>Agent</th><th>Installed</th><th>Status</th><th></th></tr></thead><tbody>${trs}</tbody></table></div>`;
  return box('ag-clis', 'Agent CLIs', bar + table, 'Current CLI version of each agent. Nothing updates on its own: check for updates and click Update when you want one.');
}
function cliClick(t: Element): boolean {
  const chk = t.closest<HTMLElement>('[data-cli-check]');
  if (chk) {
    cliErr.clear();
    loadClis(true, true);
    return true;
  }
  const upd = t.closest<HTMLElement>('[data-cli-update]');
  if (!upd) return false;
  const id = upd.dataset.cliUpdate!;
  if (cliUpdating.has(id)) return true;
  cliUpdating.add(id);
  cliErr.delete(id);
  redraw();
  api('POST', '/api/agent/cli-update', { agent: id }).then(
    (r) => {
      cliUpdating.delete(id);
      if (r?.ok) setSave(`${shortAgent(agentOf(id)?.name || id)} updated${r.version ? ' to ' + r.version : ''}`);
      else cliErr.set(id, r?.error || 'Update failed');
      loadClis(true, true);
    },
    (e) => {
      cliUpdating.delete(id);
      cliErr.set(id, e?.message || 'Update failed');
      showErr(e);
      redraw();
    },
  );
  return true;
}

export function agentsHtml() {
  return boxOf('ag-use', 'Agents you use', [agentsRow()], 'The agents in every + list, new chat tile and picker. You open them from any + in the app.') +
    cliBoxHtml() +
    boxOf('ag-new', 'New chat (+)', [...ringsRows(), defaultModeRow()], 'The + buttons that start a chat: the new agent button in the dashboard and in the chat list, + new in Agents, + chat in the scratch pad, Add to chat and the Quick Agent.', pinHtml()) +
    boxOf('ag-writer', 'Writing helper (✦)', [writerRow()], "The ✦ button in source control's commit box and in a new pull request.") +
    boxOf('ag-work', 'Working and finished', workRows(), "How a chat shows it is working or done: on chat tabs, agent rows, list headers, the chat's Working line, project tabs and the mode buttons' corner.") +
    boxOf('ag-cache', "Claude's cache", cacheRows(), "A Claude chat keeps its cache for an hour after its last turn. The time at the right of a chat's row in the chat lists counts it.") +
    boxOf('ag-notice', 'Notifications', noticeRows(), 'The notification a chat sends while its Amethyst is minimized. Only in the desktop app.') +
    boxOf('ag-move', 'Opening and moving chats', moveRows(), 'Ctrl click in the list of earlier chats, sending scratch text with + chat, and the » Move menu on a chat.') +
    boxOf('ag-switch', 'Switching agents', switchRows(), "Continue with, in a chat's menu, carries the chat on with another agent.") +
    boxOf('ag-subs', 'Subagents', subRows(), "The helpers a chat starts for part of its work. Agent activity in the chat's header shows them.") +
    boxOf('ag-clear', 'Clearing and going back', clearRows(), "Clear in a chat's header and menu, and edit on one of your messages to go back to it.") +
    boxOf('ag-long', 'Long chats', longRows(), 'Any chat with many messages, wherever it is open.') +
    boxOf('ag-marks', 'Marks', [marksRow()], "The colored signs you give a chat, a file or a folder to tell it apart. You set one from a chat's mark button or a right-click.", '', marksRowHtml()) +
    boxOf('ag-wt', 'Worktrees', [worktreesRow()], "A chat's own copy of the project, made when you start a chat in its own worktree.") +
    boxOf('ag-acc', 'Claude accounts', accRows(), 'The Claude accounts you added, each with its own sign-in folder. The usage window shows the same setup.') +
    boxOf('ag-tools', 'Amethyst tools', toolRows(), "What chats, agents outside Amethyst and terminals may do with the amethyst command and the MCP server.");
}

export const agentsClick = (t: Element): boolean => cliClick(t) || pinClick(t) || writerRowClick(t);
export const agentsInit = (root: HTMLElement) => pinInit(root);
