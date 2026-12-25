import { ask } from '../base/dialog.ts';
import { cleanExt, EXT_DEFAULTS, extColors, setExtColors } from '../base/filelook.ts';
import { pjMark } from '../base/kinds.ts';
import { api, S } from '../base/model.ts';
import { appSettings, putSettings } from '../base/appsettings.ts';
import { tell } from '../base/notify.ts';
import { page } from '../base/page.ts';
import { pref, PREFS, setPref } from '../base/prefs.ts';
import { col } from '../base/theme.ts';
import { quietly, setSave, showErr, store } from '../base/util.ts';
import { AGENT_IDS, perAgent } from '../base/agents.ts';
import { esc } from '../base/text.ts';
import { andList } from '../base/words.ts';
import { addPart, box, draftFields, rowHtml } from './setstd.ts';
import type { At, Choice, Item, Pick, Row } from './setstd.ts';

export const GIT_LEAD = 'Where new files go, how the explorer opens and shows names, the archive, what opens outside Amethyst and the settings file.';
export const GH_SET_LEAD = 'Which GitHub account each project in this workspace uses, commit author matching and this project\'s branch names.';

const DESKTOP = window.amethyst?.desktop ? window.amethyst : null;
const redraw = () => page.renderSettings();
const at = (key: string, place: string, o: Partial<At> = {}): At => ({ key, place, on: () => true, ...o });
const FIELDS = '[data-bn], [data-browser]';
const draft = draftFields(FIELDS, (f) => (f.matches('[data-browser]') ? 'browser' : 'bn' + f.dataset.bn));
const field = (k: string, attr: string, now: string, label: string, ph = '', off = false) =>
  `<input class="hr-in" ${attr} value="${esc(draft.typed(k, now))}" aria-label="${esc(label)}" spellcheck="false"${ph ? ` placeholder="${esc(ph)}"` : ''}${off ? ' disabled' : ''}>`;

const archNow = () => appSettings(redraw);

const prefPick = (k: string): Pick => ({ get: () => pref(k), set: (v) => setPref(k, v), def: PREFS[k].def, choices: () => PREFS[k].choices as Choice[], reset: `p:${k}` });
const pickRow = (k: string): Row => ({ id: k, key: k, plain: true, noPic: true, at: [{ key: k, place: 'f-none' }], pick: prefPick(k), note: () => PREFS[k].desc || '' });
const followRow = (): Row => {
  const k = 'side:follow', e = PREFS[k];
  return { id: k, key: k, sw: 'onoff', plain: true, noPic: true, at: [{ key: k, place: 'f-none', on: () => !!pref(k), set: (v) => setPref(k, v), def: e.def }], state: () => (pref(k) ? e.on! : e.off!), alt: () => (pref(k) ? e.off! : e.on!), note: () => e.desc || '' };
};

const OPENS = 'opens and shows the file', SHUT = 'stays closed, with the file selected in it for when you open it';
const LINK_NOTE = 'For a file link in a chat, or a file you pick in search.';
const DOCK = 'explorer:linkDock', OVER = 'explorer:linkOver';
function linkState() {
  const d = !!pref(DOCK), o = !!pref(OVER);
  if (d && o) return `The explorer ${OPENS}, beside the page and on top of it.`;
  if (!d && !o) return `The explorer ${SHUT}.`;
  return `Beside the page, the explorer ${d ? OPENS : SHUT}. On top of the page, it ${o ? OPENS : SHUT}.`;
}
const placeAt = (k: string, place: string): At => ({ key: k, place, on: () => !!pref(k), set: (v) => setPref(k, v), def: PREFS[k].def });
const placeItem = (id: string, name: string, k: string): Item => ({ id, name, on: !!pref(k), set: (v) => setPref(k, v) });
const linkRow = (): Row => ({
  id: 'f:link', key: 'f:link', sw: 'onoff', plain: true, noPic: true,
  own: { label: 'Open the explorer on the file when a link opens it', desc: LINK_NOTE, find: `${PREFS[DOCK].label}. ${PREFS[OVER].label}.` },
  at: [placeAt(DOCK, 'f-dock'), placeAt(OVER, 'f-over')],
  state: linkState, note: () => LINK_NOTE,
  list: () => [placeItem('dock', 'Beside the page', DOCK), placeItem('over', 'On top of the page', OVER)],
});

const sameExt = () => JSON.stringify(extColors()) === JSON.stringify(EXT_DEFAULTS);
const EXT_NOTE = 'An extension with no colour is dimmed. Putting the list back to the defaults drops your changes to it.';
const saveExt = (map: Record<string, string> | null, msg: string) => (setExtColors(map), setSave(msg));
function renameExt(from: string, v: string) {
  const to = cleanExt(v), m = extColors();
  if (!to) return { title: "That extension can't be used", line: 'Write one like .md or cpp.' };
  if (to === from) return;
  if (m[to]) return { title: `${to} already has a colour`, line: 'Each extension has one colour. Change that one, or remove it first.' };
  saveExt(Object.fromEntries(Object.entries(m).map(([k, c]) => [k === from ? to : k, c])), `Colours of each extension: ${from} is now ${to}`);
}
async function addExt() {
  const x = cleanExt((await ask({ title: 'Add an extension', text: 'The extension to give a colour, like .md or cpp.', value: '.' })) || '');
  if (!x) return;
  const m = extColors();
  if (!m[x]) m[x] = '#d9e0d3';
  saveExt(m, `Colours of each extension: ${x} added`);
  redraw();
}
async function renameAsk(from: string, el: HTMLElement) {
  const v = await ask({ title: `Rename ${from}`, text: 'The extension this colour is for, like .md or cpp.', label: 'extension', value: from });
  if (v == null) return;
  const bad = renameExt(from, v);
  if (bad) return void tell(el.isConnected ? el : null, { ...bad, ms: 4000 });
  redraw();
}
const extItem = ([x, hex]: [string, string]): Item => ({
  id: x, name: x,
  look: `<input type="color" class="ct-dot" data-ec-color="${esc(x)}" value="${esc(hex)}" title="${esc(`Colour of ${x}: ${hex}\nClick to change it.`)}" aria-label="${esc(`${x} colour`)}">`,
  btn: { label: 'rename…', tip: `Rename ${x}\nGives this colour to another extension.`, run: (el) => void renameAsk(x, el) },
  remove: { label: `Remove ${x}`, tip: `Remove ${x}\nTakes the colour off ${x}. Its files show dimmed.`, run: () => {
    const m = extColors();
    delete m[x];
    saveExt(m, `Colours of each extension: ${x} removed`);
  } },
});
const extColRow = (): Row => ({
  id: 'f:extcol', key: 'f:extcol', sw: 'none', plain: true, noPic: true,
  own: { label: 'Colours of each extension', desc: EXT_NOTE, find: 'extension colors' },
  at: [at('f:extcol', 'f-none')],
  state: () => (pref('explorer:ext') === 'color' ? 'Each extension in the list shows in its colour.' : `File extensions are ${pref('explorer:ext') === 'plain' ? 'plain' : 'dimmed'} now, so these colours don't show. Set them to coloured above to see them.`),
  note: () => EXT_NOTE,
  list: () => Object.entries(extColors()).map(extItem),
  add: { label: '+ add an extension', tip: 'Add an extension\nGives one more extension a colour.', run: () => void addExt() },
  reset: () => saveExt(null, 'Colours of each extension: the defaults'), changed: () => !sameExt(),
});

const ARCH_NOTE = 'Changing it moves everything already archived to the new folder. Nothing is deleted. On the same drive as a project, archiving only moves a thing. On another drive it is copied there, then removed from the project, and copied back when you restore it.';
async function moveArchive(to: string, near: Element | null) {
  try {
    await putSettings({ archive: to });
    setSave(`Archive folder: ${archNow()!.archive}`);
  } catch (e) {
    redraw();
    return near?.isConnected ? tell(near, { title: "The archive can't go there", line: (e as Error).message, ms: 5000 }) : showErr(e);
  }
  redraw();
}
async function changeArchive(near: Element) {
  const now = archNow()?.archive || '';
  const to = DESKTOP
    ? await DESKTOP.pickFolder({ title: 'The archive folder', defaultPath: now })
    : await ask({ title: 'Archive folder', text: 'Where archived things go: an empty folder, or a new one, outside your projects. Everything archived now moves along. Nothing is deleted.', label: 'folder', value: now });
  if (to && to.trim() && to.trim() !== now) await moveArchive(to.trim(), near);
}
const openArchRow = (): Row => ({
  id: 'f:arch', key: 'f:arch', sw: 'none', plain: true, noPic: true, noReset: true,
  own: { label: 'Open the archive', desc: 'Everything you archived, to bring back.', find: 'archived things' },
  at: [at('f:arch', 'f-none')],
  state: () => 'Everything you archived, to bring back.',
  ctl: () => `<button class="chip" data-view="archive" title="Open the archive&#10;Bring archived things back from here." data-tip-keys="=4:open the archive"><kbd>4</kbd>open the archive</button>`,
});
const archDirRow = (): Row => ({
  id: 'f:archdir', key: 'f:archdir', sw: 'none', plain: true, noPic: true,
  own: { label: 'Archive folder', desc: ARCH_NOTE, find: 'archive folder' },
  at: [at('f:archdir', 'f-none')],
  state: () => (archNow() ? 'Archived things are in the folder below.' : 'Looking for the archive folder.'),
  note: () => ARCH_NOTE,
  value: () => archNow()?.archive || '',
  btn: { label: 'change…', tip: 'Change\nAnother folder for the archive. Everything archived moves along. Nothing is deleted.', run: (el) => void changeArchive(el) },
  reset: () => void moveArchive('', null), changed: () => !!archNow() && archNow()!.archive !== archNow()!.default,
});

type BranchNames = { names: Record<string, string>; saved: Record<string, string>; defaults: Record<string, string>; examples: Record<string, string> };
let bn: { pid: string | null; at: BranchNames | null } = { pid: null, at: null };
function bnNow() {
  if (S.pid && bn.pid !== S.pid) {
    bn = { pid: S.pid, at: null };
    api('GET', '/api/git/branch-names').then((r: BranchNames) => ((bn.at = r), redraw()), showErr);
  }
  return bn.at;
}
const BN: [string, string, string, (ex: string) => string, string][] = [
  ['chat', "Branch of a chat's own worktree", 'chat worktree', (ex) => `A chat's own worktree gets a branch like ${ex}.`, "You can use {chat}, the chat's code, and {user}, your git user name."],
  ['issue', 'Branch for an issue you start on', 'issue', (ex) => `Starting on issue 12 makes a branch like ${ex}.`, "It needs {n}, the issue's number. You can also use {title}, the issue's title, and {user}, your git user name."],
  ['pr', 'Branch of a pull request opened in its own folder', 'pull request folder', (ex) => `Pull request 12 opens in its own folder on a branch like ${ex}.`, "It needs {n}, the pull request's number. You can also use {user}, your git user name."],
  ['new', 'What the new branch box starts with', 'new branch box', (ex) => (ex ? `The new branch box in source control starts with ${ex}.` : 'The new branch box in source control starts empty.'), 'You can use {user}, your git user name.'],
];
async function saveBn(k: string, v: string) {
  let why = '';
  try {
    bn.at = await api('PUT', '/api/git/branch-names', { [k]: v });
    draft.drop('bn' + k);
    setSave(`${BN.find((x) => x[0] === k)![1]}: ${bn.at!.names[k] || 'empty'}`);
  } catch (e) {
    draft.keep('bn' + k, v);
    why = (e as Error).message;
  }
  redraw();
  if (why) tell(document.querySelector(`#settings [data-bn="${k}"]`), { title: "That pattern can't be used", line: why, ms: 4000 });
}
const bnRow = ([k, label, old, said, note]: (typeof BN)[number]): Row => ({
  id: `f:bn:${k}`, key: `f:bn:${k}`, sw: 'none', plain: true, noPic: true, wide: true,
  own: { label, desc: note, find: old },
  at: [at(`f:bn:${k}`, 'f-none')],
  state: () => {
    const a = bnNow();
    return a ? said(a.examples[k] || (k === 'new' ? '' : a.names[k])) : "Reading this project's branch names.";
  },
  note: () => note,
  ctl: () => field('bn' + k, `data-bn="${k}"`, bn.at?.names[k] ?? '', label, bn.at?.defaults[k] || 'empty', !bn.at),
  reset: () => void saveBn(k, ''), changed: () => !!bn.at && bn.at.saved[k] != null,
});

const EDGE = 'Web links open in Microsoft Edge (msedge).';
async function saveBrowser(v: string) {
  if (v === (archNow()?.browser || '')) return;
  try {
    await putSettings({ browser: v });
    draft.drop('browser');
    setSave(`Browser for web links: ${v || 'msedge'}`);
  } catch (e) {
    draft.keep('browser', v);
    redraw();
    return void tell(document.querySelector('#settings [data-browser]'), { title: "That browser isn't found", line: `${(e as Error).message} Web links still open in ${archNow()?.browser || 'msedge'}.`, ms: 6000 });
  }
  redraw();
}
const browserRow = (): Row => ({
  id: 'f:browser', key: 'f:browser', sw: 'none', plain: true, noPic: true, wide: true,
  own: { label: 'Browser for web links', desc: "Type a program's name, such as chrome, or its full path. A name Windows can't find says so.", find: 'browser for outside links msedge' },
  at: [at('f:browser', 'f-none')],
  state: () => (archNow()?.browser ? `Web links open in ${archNow()!.browser}.` : EDGE),
  note: () => "Type a program's name, such as chrome, or its full path. A name Windows can't find says so.",
  ctl: () => field('browser', 'data-browser', archNow()?.browser || '', 'Browser for web links', 'msedge'),
  reset: () => void saveBrowser(''), changed: () => !!archNow()?.browser,
});
const button = (id: string, label: string, state: string, desc: string, find: string, btn: Row['btn']): Row => ({
  id, key: id, sw: 'none', plain: true, noPic: true, noReset: true,
  own: { label, desc, find }, at: [at(id, 'f-none')], state: () => state, note: () => desc, btn,
});
const outsideRows = (): Row[] => [
  browserRow(),
  ...(DESKTOP ? [button('f:apps', 'Make Amethyst the app for text and Markdown files', "Windows decides which app opens .txt and .md files. The button opens Windows' default apps on Amethyst.", 'Only in the desktop app.', 'text and markdown files make Amethyst their default app in Windows', { label: 'open default apps', tip: "Open default apps\nOpens Windows' default apps on Amethyst.", run: () => DESKTOP!.defaultApps() })] : []),
];

const SAVED = () => ['theme3', 'far', 'solid', 'look', 'code', 'codePreset', 'setColors', 'colors:tray', 'files:extColors', ...Object.keys(PREFS).filter((k) => !PREFS[k].local), 'newtab-order', 'timer:steps', 'forget:colors', ...AGENT_IDS.map((a) => perAgent('modelKeys', a))];
function download(file: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = file;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function exportSettings() {
  const [k, s] = await Promise.all([api('GET', '/api/keys'), api('GET', '/api/settings')]);
  const browser = Object.fromEntries(SAVED().map((key) => [key, store.text(key)]));
  download('amethyst-settings.json', JSON.stringify({ amethyst: 'settings', version: 1, browser, ...(k.broken ? {} : { keys: k.keys }), openWith: s.browser || '' }, null, 2) + '\n');
  setSave(k.broken ? `Saved your settings to a file, but not your keys: ${k.path} can't be read.` : 'Saved every setting to amethyst-settings.json.');
}
async function importSettings(text: string) {
  const f = JSON.parse(text);
  if (f?.amethyst !== 'settings' || !f.browser || typeof f.browser !== 'object') throw new Error("it isn't an Amethyst settings file");
  if (Object.values(f.browser).some((v) => v !== null && typeof v !== 'string')) throw new Error('a setting in it is not text');
  if (f.keys != null) await api('PUT', '/api/keys', { keys: f.keys });
  if (typeof f.openWith === 'string') await api('PUT', '/api/settings', { browser: f.openWith }).catch(showErr);
  for (const key of SAVED().filter((x) => x in f.browser)) {
    if (f.browser[key] === null) store.del(key);
    else store.setText(key, f.browser[key]);
  }
  location.reload();
}
const pickAll = document.createElement('input');
pickAll.type = 'file';
pickAll.accept = '.json,application/json';
pickAll.addEventListener('change', async () => {
  const f = pickAll.files![0];
  pickAll.value = '';
  if (!f) return;
  try {
    await importSettings(await f.text());
  } catch (e) {
    setSave(`${f.name}: ${(e as Error).message}. Nothing changed.`, true);
  }
});
const LOAD_ASK = { title: 'Load settings from a file?', text: "Replaces your settings with the file's and reloads this window. Folders and branch names stay as they are." };
async function loadAsk() {
  if (!(await ask({ ...LOAD_ASK, confirm: true }))) return;
  pickAll.click();
}
const fileRows = (): Row[] => [
  button('f:save', 'Save every setting to a file', 'Saves amethyst-settings.json with your settings and your keys.', "The archive folder, the worktrees folder, branch names and Amethyst tools aren't in it.", 'settings file export every setting in one file, to load on another PC', { label: 'save to a file', tip: 'Save to a file\nSaves amethyst-settings.json with every setting and your keys.', run: () => void exportSettings().catch(showErr) }),
  button('f:load', 'Load settings from a file', "Asks first, then replaces your settings with the file's and reloads this window.", "Settings that aren't in the file stay as they are.", 'settings file import loads a settings file and reloads this window', { label: 'load a file', tip: 'Load a file\nAsks first, then loads a settings file and reloads this window.', run: () => void loadAsk() }),
];

const newRows = (): Row[] => [pickRow('newfile:to')];
const exRows = (): Row[] => [followRow(), linkRow(), pickRow('explorer:ext'), extColRow()];
const archRows = (): Row[] => [openArchRow(), archDirRow()];
const bnRows = (): Row[] => (S.pid ? BN.map(bnRow) : []);

type GhProjectRow = { id: string; name: string; color: string | null; repo: boolean; remote: string; https: boolean; account: string };
type GhAccountsData = { accounts: string[]; syncIdentity: boolean; projects: GhProjectRow[] };
let ghState: { key: string; loading: boolean; at: GhAccountsData | null } = { key: '', loading: false, at: null };

function loadGhAccounts(fresh = false) {
  const key = `${S.wid || ''}|${(S.projects || []).map((p) => p.id).join(',')}`;
  if (!fresh && ghState.key === key && (ghState.at || ghState.loading)) return ghState.at;
  ghState = { key, loading: true, at: ghState.key === key ? ghState.at : null };
  quietly(api('GET', fresh ? '/api/gh/accounts?fresh=1' : '/api/gh/accounts'), null).then((r: GhAccountsData | null) => {
    if (ghState.key !== key) return;
    ghState = { key, loading: false, at: r || { accounts: [], syncIdentity: true, projects: [] } };
    redraw();
  });
  return ghState.at;
}

async function setProjectAccount(pid: string, name: string, account: string) {
  const d = ghState.at;
  const hit = d?.projects.find((p) => p.id === pid);
  if (hit && hit.account.toLowerCase() === account.toLowerCase()) return;
  try {
    await api('POST', '/api/gh/account', { pid, account });
    if (hit) hit.account = account;
    if (pid === S.pid) page.gitRefresh?.();
    setSave(`${name}: GitHub account ${account}`);
    redraw();
  } catch (e) {
    showErr(e);
  }
}

async function setSyncIdentity(on: boolean) {
  try {
    const r = await api('POST', '/api/gh/account', { syncIdentity: on });
    if (ghState.at) ghState.at.syncIdentity = !!r.syncIdentity;
    setSave(`Match commit author and gh CLI: ${on ? 'on' : 'off'}`);
    redraw();
  } catch (e) {
    showErr(e);
  }
}

async function signInAnother() {
  try {
    const r = await api('POST', '/api/git/login');
    setSave(r.opened ? 'Sign in in the window that opened, then come back here.' : `Sign in from a terminal: ${r.cmd}`);
    const onFocus = () => {
      window.removeEventListener('focus', onFocus);
      loadGhAccounts(true);
    };
    window.addEventListener('focus', onFocus);
  } catch (e) {
    showErr(e);
  }
}

const ghProjectsRow = (): Row => ({
  id: 'gh:projects', key: 'gh:projects', sw: 'none', plain: true, noPic: true, noReset: true,
  own: {
    label: 'Projects in this workspace',
    desc: "New projects match their remote URL's owner automatically when possible.",
    find: 'github account per project credentials user login switch',
  },
  at: [at('gh:projects', 'f-none')],
  state: () => {
    const d = loadGhAccounts();
    if (!d) return 'Reading GitHub accounts in this workspace.';
    const accts = d.accounts, gitPjs = d.projects.filter((p) => p.repo);
    if (!accts.length) return 'No GitHub account is signed in on this PC yet.';
    const who = `${accts.length === 1 ? '1 account' : `${accts.length} accounts`} signed in (${andList(accts)}).`;
    const pjs = gitPjs.length ? `${gitPjs.length === 1 ? '1 project' : `${gitPjs.length} projects`} in git.` : 'No project in this workspace is in git yet.';
    return `${who} ${pjs}`;
  },
  note: () => "New projects match their remote URL's owner automatically when possible.",
  btn: {
    label: '+ sign in to another…',
    tip: 'Sign in to GitHub\nOpens GitHub sign-in in a terminal window.',
    run: () => void signInAnother(),
  },
  list: () => {
    const d = loadGhAccounts();
    if (!d) return [];
    const accts = d.accounts;
    return d.projects.filter((p) => p.repo).map((p): Item => {
      const cur = accts.find((a) => a.toLowerCase() === (p.account || '').toLowerCase()) || p.account || '';
      const choices = (): Choice[] => {
        const list = cur && !accts.some((a) => a.toLowerCase() === cur.toLowerCase()) ? [cur, ...accts] : accts;
        return list.map((a): Choice => [a, a, `Use ${a} in ${p.name}'s git config.`]);
      };
      const pc = p.color ? col(p.color) : 'var(--text-dim)';
      const tint = ` style="--pc:${esc(pc)}${p.color ? `;color:${esc(col(p.color))}` : ''}"`;
      return {
        id: p.id,
        name: p.name,
        sub: p.remote ? `github.com/${p.remote}` : p.account ? `uses ${p.account} (no GitHub remote yet)` : 'no GitHub remote yet',
        look: `<span${tint}>${pjMark()}</span>`,
        ...(choices().length
          ? {
              pick: {
                get: () => cur,
                set: (v) => void setProjectAccount(p.id, p.name, v),
                choices,
              },
            }
          : {}),
      };
    });
  },
});

const SYNC_ON = "Sets local user.name, noreply user.email and GH_TOKEN when you pick a project's account.";
const SYNC_OFF = "Only git push, pull and fetch credentials use the project's account; commit author and gh CLI stay global.";
const ghSyncRow = (): Row => ({
  id: 'gh:sync', key: 'gh:sync', sw: 'onoff', plain: true, noPic: true,
  own: {
    label: "Match commit author and gh CLI to each project's account",
    desc: 'Keeps commits and pull requests under the same GitHub account as pushes.',
    find: 'commit author email user.name user.email gh cli token sync identity',
  },
  at: [at('gh:sync', 'f-none', { on: () => loadGhAccounts()?.syncIdentity !== false, set: (v) => void setSyncIdentity(v), def: true })],
  state: () => (loadGhAccounts()?.syncIdentity !== false ? SYNC_ON : SYNC_OFF),
  alt: () => (loadGhAccounts()?.syncIdentity !== false ? SYNC_OFF : SYNC_ON),
  note: () => 'Keeps commits and pull requests under the same GitHub account as pushes.',
  reset: () => void setSyncIdentity(true),
  changed: () => !!ghState.at && !ghState.at.syncIdentity,
});

const ghRows = (): Row[] => [ghProjectsRow(), ghSyncRow()];

addPart({ rows: () => [...newRows(), ...exRows(), ...archRows(), ...outsideRows(), ...fileRows()], example: () => '', home: 'files' });
addPart({ rows: () => [...ghRows(), ...bnRows()], example: () => '', home: 'git' });

const rows = (list: Row[]) => list.map(rowHtml).join('');
export function gitHtml() {
  return box('fnew', 'New files', rows(newRows()), 'Making a new file when no folder is picked in the explorer.') +
    box('fex', 'Explorer', rows(exRows()), 'The file tree, as a column beside the page or on top of it.') +
    box('farch', 'Archive', rows(archRows()), 'Where the things you archive go, to bring back later. Press 4 to open it.') +
    box('fout', 'Opening things outside Amethyst', rows(outsideRows()), 'Web links and files that Amethyst hands to another program.') +
    box('ffile', 'Settings file', rows(fileRows()), 'Every setting in one file, to move them to another PC.');
}

export function ghSetHtml() {
  return box('fgh', 'GitHub account per project', rows(ghRows()), 'Each project stores its own account in .git/config — changing it here or in Source Control updates the same setting.') +
    box('fbn', 'Branch names in this project', S.pid ? rows(bnRows()) : '<div class="cc-help" data-bn-none>Open a project to set its branch names.</div>', 'The names Amethyst gives new branches in the project you are in. Each project keeps its own.');
}

const busy = new Set<string>();
async function apply(f: HTMLInputElement) {
  const k = f.matches('[data-browser]') ? 'browser' : f.dataset.bn!;
  if (busy.has(k) || (k !== 'browser' && f.value === (bn.at?.names[k] ?? ''))) return;
  busy.add(k);
  try {
    await (k === 'browser' ? saveBrowser(f.value.trim()) : saveBn(k, f.value));
  } finally {
    busy.delete(k);
  }
}
export function gitInit(root: HTMLElement) {
  draft.listen(root, (f) => void apply(f));
  root.addEventListener('change', (e: Event) => {
    const t = e.target as HTMLInputElement;
    if (t.matches(FIELDS)) return void apply(t);
    if (t.dataset.ecColor == null) return;
    const hex = t.value.toLowerCase();
    saveExt({ ...extColors(), [t.dataset.ecColor]: hex }, `Colours of each extension: ${t.dataset.ecColor} is ${hex}`);
    redraw();
  });
}
