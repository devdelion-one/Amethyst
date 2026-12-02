import { api, atLaunch, S } from '../base/model.ts';
import { agentPrograms } from '../base/stream.ts';
import { askWorkspace, switchWorkspace } from '../app/levels.ts';
import { CHATS, quietly, setSave, showErr, folderName, shortAgent, joinPath, caseKey } from '../base/util.ts';
import { agentOf } from '../base/agents.ts';
import { esc } from '../base/text.ts';
import { chatOn, chatsOn, pref, setOff, setPref, wasSet } from '../base/prefs.ts';
import { tell } from '../base/notify.ts';
import { ask } from '../base/dialog.ts';
import { bands, ICONS, menuHead, menuOpen, popMenu } from '../base/controls.ts';
import { untipIn } from '../base/tips.ts';
import { POP, WIN } from '../base/windows.ts';
import { basicPins } from '../app/quick.ts';
import { useTheme } from '../app/railbtns.ts';
import { themeCards } from '../app/themecards.ts';
import { openExternal } from '../app/tabs.ts';
import { countMore, countNow, countReady, countTog, hasCount, onCount, setCount, toggleCountMore } from '../app/count.ts';
import { COUNT, countDetails } from '../app/count-words.ts';
import { reloadAll } from '../app/views.ts';
import type { WorkspaceEntry } from '../base/types.ts';
import { tourDue } from './tutorial.ts';
import { andList, plural } from '../base/words.ts';

type Agent = { id: string; name: string; version: string | null; cliVersion?: string | null; installCmd?: string | null; installGuide?: string; hint: string };
type Found = { path: string; agents: string[]; last: number; create?: boolean };
type Engine = { id: string; dir: string; from?: string };
type Place = { key: string; name: string; path: string; draft: boolean };
type InstallState = { busy: boolean; ok?: boolean; text: string; guide?: string };

const FRESH = 60 * 24 * 3600e3;
const desk = window.amethyst;
const under = (parent: string, name: string) => (parent ? joinPath(parent, name.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'Workspace') : name.trim() || 'Workspace');

const IC = {
  dl: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v7.5m0 0L5 7m3 3 3-3M3 12.5h10"/></svg>',
  ext: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 3H13v3.5M13 3 7.5 8.5M11 9.5V13H3V5h3.5"/></svg>',
  refresh: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.4-3.5M13 2.5v2.5h-2.5"/></svg>',
  chevL: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5 5.5 8 10 12.5"/></svg>',
  chevR: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5"/></svg>',
  plus: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>',
  folder: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5h4l1.5 1.5h5.5v6.5h-11z"/></svg>',
  folderPlus: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5h4l1.5 1.5h5.5v6.5h-11zM8 7.5v3.5M6.25 9.25h3.5"/></svg>',
  info: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M8 7v4M8 5h.01"/></svg>',
  check: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5"/></svg>',
};

let el: HTMLElement | null = null;
let agents: Agent[] | null = null, projects: Found[] | null = null, more = 0, already = 0, engines: Engine[] | null = null;
let ticked = new Set<string>(), ueOn = false, busy = false, skipSetup = false;
let pick: boolean | null = null, one = false, pageH = 0, ctPop = false;
let first = false, startAs: 'basics' | 'all' | null = null, hand = new Set<string>(), found: Set<string> | null = null;
let known: WorkspaceEntry[] = [];
let view: 'main' | 'ws' | 'pj' = 'main', drafts: Place[] = [], made: Place[] = [], places = new Map<string, string>(), dflt = '', draftN = 0;
let customNames = new Map<string, string>();
let installing = new Map<string, InstallState>();
let newWsName = 'Workspace', newWsPath = '', newWsPathEdited = false;

const BASICS: [string, string[], string[]?][] = [
  ['modesHidden', ['term'], []],
  ['bar:off', ['timer', 'keys', 'hitch', 'clips']],
  ['drafts:off', ['sketch']],
  ['qterm:off', ['agent']],
  ['barend:off', ['pins', 'win']],
  ['act:off', ['site']],
];
function startWith(basics: boolean) {
  for (const [k, ids, shown = []] of BASICS) {
    const out = basics ? shown : [...ids, ...shown];
    setPref(k, [...new Set([...pref(k), ...(basics ? ids : [])])].filter((x: string) => !out.includes(x)));
  }
  setPref('forget:on', !basics);
  if (!basics) basicPins(false);
}
const START: ['basics' | 'all', string, string][] = [
  ['basics', 'The Basics', 'The Basics\nClean layout with the editor, orchestration, quick tools, usage bars and settings. Extra tools wait in Settings until you turn them on.'],
  ['all', 'Everything', 'Everything\nShows every mode, button and tool in the bars.\n\nYou can hide any of them later with a right-click on its bar.'],
];
const startRows = () =>
  `<div class="wl-sts"><span class="wl-dim">Start with</span><div class="wl-seg" role="group" aria-label="Start with">${START.map(([k, name, line]) => `<button class="wl-seg-btn${startAs === k ? ' on' : ''}" data-wl-as="${k}" aria-pressed="${startAs === k}" title="${esc(line)}" data-tip-icon="option"><span class="tx">${esc(name)}</span></button>`).join('')}</div></div>`;

function needs(hint: string) {
  return hint.replace(/^.*?\bneeds\s+/, 'needs ').replace(/:\s+(\S+)\.?$/, ': $1').replace(/\.$/, '');
}
function agentRows() {
  if (!agents) return '<div class="wl-dim">Looking…</div>';
  const last = chatsOn().length === 1;
  return agents
    .map((a) => {
      const [m, c] = agentOf(a.id)?.mark || ['•', ''], name = shortAgent(a.name), can = !!agentOf(a.id), on = !can || chatOn(a.id), lock = can && on && last;
      const tip = lock ? `${name}: in use\nAt least one agent stays on.` : on ? `${name}: in use\n${name} shows in every new agent menu, tile and picker. Click to hide it from all of them.` : `${name}: off\n${name} is hidden from every new agent menu, tile and picker. Click to use it ${a.version ? 'again' : 'once it is installed'}.`;
      const sw = can ? `<button class="wl-sw${on ? ' on' : ''}" data-wl-agent="${esc(a.id)}" role="switch" aria-checked="${on}" aria-label="use ${esc(name)}" title="${esc(tip)}" data-tip-icon="agent"${lock ? ' aria-disabled="true"' : ''}></button>` : '<span></span>';
      const ver = a.cliVersion || (a.id === 'claude' ? null : a.version);
      const inst = installing.get(a.id);
      let st = '';
      if (a.version || ver) {
        st = `<span class="wl-ok">✓ Found${ver ? ', ' + esc(ver) : ''}</span>`;
      } else if (inst?.busy) {
        st = `<button class="wl-inst-btn busy" disabled>Installing…</button>`;
      } else if (a.installCmd) {
        st = `<span class="wl-inst-wrap"><span class="wl-dim">Not found</span><button class="wl-inst-btn" data-wl-install="${esc(a.id)}" title="${esc(`Install ${name}\nRuns: ${a.installCmd}`)}">${IC.dl}<span class="tx">Install</span></button></span>`;
      } else if (a.installGuide) {
        st = `<span class="wl-inst-wrap"><span class="wl-dim">Not found</span><button class="wl-inst-btn guide" data-wl-guide="${esc(a.installGuide)}" title="${esc(`Install Guide\nOpens ${a.installGuide}`)}">${IC.ext}<span class="tx">Install Guide</span></button></span>`;
      } else {
        st = '<span class="wl-dim">Not found</span>';
      }
      const hintText = a.version || ver ? '' : a.installCmd || (a.installGuide ? a.installGuide.replace(/^https?:\/\//, '') : needs(a.hint));
      const logHtml = inst ? `<div class="wl-inst-log${inst.ok ? ' ok' : inst.busy ? '' : ' err'}"><span>${esc(inst.text)}</span>${!inst.busy && !inst.ok && inst.guide ? ` <button class="wl-link" data-wl-guide="${esc(inst.guide)}">Open Install Guide ›</button>` : ''}</div>` : '';
      return `<div class="wl-ag${on ? '' : ' wl-off'}">${sw}<span class="wl-an"><i style="${c ? 'color:' + c : ''}">${m}</i>${esc(name)}</span><span class="wl-hint" title="${esc(hintText)}">${esc(hintText)}</span>${st}</div>${logHtml}`;
    })
    .join('');
}

const dirKey = (p: string) => caseKey(String(p || '').trim().replace(/[\\/]+/g, '/').replace(/\/$/, ''));
const inside = (p: string, of: string) => dirKey(p) === dirKey(of) || dirKey(p).startsWith(dirKey(of) + '/');
const owned = (): Place[] => [...made, ...known.filter((w) => !w.missing && !made.some((m) => m.key === w.id)).map((w) => ({ key: w.id, name: w.name, path: w.path, draft: false }))];
const allPlaces = () => [...drafts, ...owned()];
const placeAt = (key: string) => (key ? allPlaces().find((w) => w.key === key) || null : null);
const placeOf = (path: string) => {
  const k = places.get(path) ?? dflt;
  return placeAt(k) ? k : allPlaces()[0]?.key || '';
};
const placeName = (key: string) => placeAt(key)?.name || 'No workspace yet';
const tickedPaths = () => (skipSetup ? [] : (projects || []).map((p) => p.path).filter((p) => ticked.has(p)));
const projectDisplayName = (p: string) => customNames.get(p) ?? (folderName(p) || p);
const defaultWsPath = (name: string) => under(S.wsNewSuggest || '', name);

function startSays() {
  if (skipSetup) return 'Skipped — Start opens the Workspaces screen so you can set up there.';
  const paths = tickedPaths(), by = new Map<string, number>();
  for (const p of paths) by.set(placeOf(p), (by.get(placeOf(p)) || 0) + 1);
  const parts = drafts.map((d) => `creates ${d.name} (${plural(by.get(d.key) || 0, 'project')})`);
  for (const w of owned()) if (by.get(w.key)) parts.push(`adds ${plural(by.get(w.key)!, 'project')} to ${w.name}`);
  if (by.get('')) parts.push(`brings in ${plural(by.get('')!, 'project')} without a workspace`);
  return parts.length ? `Start ${andList(parts)}.` : 'Start brings in no projects. You can set up workspaces and projects later from the Workspaces screen.';
}

function projectRows() {
  const n = projects ? projects.length + more : 0, t = tickedPaths().length;
  const line = skipSetup
    ? 'Skipped — you will start on the Workspaces screen'
    : !projects
      ? 'Looking for the folders you worked in…'
      : n
        ? `${plural(n, 'folder')} where you've worked with an agent, ${t} selected${drafts.length ? `, ${plural(drafts.length, 'new workspace')}` : ''}`
        : `No agent history found${already ? `, ${already} already here` : ''}. You can add folders by hand.`;
  const says = startSays();
  return `<div class="wl-pjs"><div class="wl-pjs-l"><span class="wl-pjs-n">${esc(line)}</span><span class="wl-says">${esc(says)}</span></div><button class="wl-setup" data-wl-setup title="Set Up Workspaces & Projects&#10;Create a workspace and choose which folders to bring in, or skip and set up from the Workspaces screen." data-tip-icon="workspaces"><span class="tx">Set Up Workspaces &amp; Projects</span>${IC.chevR}</button></div>`;
}

function wsCard(w: Place) {
  const n = tickedPaths().filter((p) => placeOf(p) === w.key).length;
  return `<div class="wl-ws${w.draft ? '' : ' old'}" data-wl-ws="${esc(w.key)}">
    <div class="wl-ws-hd"><b title="${esc(w.name)}">${esc(w.name)}</b><span class="wl-ws-tag${w.draft ? ' new' : ''}">${w.draft ? 'New' : 'Existing'}</span></div>
    <span class="wl-wsp" title="${esc(w.path)}">${esc(w.path)}</span>
    <div class="wl-ws-ft">
      <span class="wl-wsn">${esc(plural(n, 'project'))} assigned</span>
      ${w.draft ? `<div class="wl-ws-acts"><button class="wl-ws-act" data-wl-wsmenu="${esc(w.key)}" aria-label="Edit or remove">⋯</button><button class="wl-ws-act rm" data-wl-wsrm="${esc(w.key)}">Remove</button></div>` : ''}
    </div>
  </div>`;
}

function wsStep() {
  const list = allPlaces();
  const pathVal = newWsPathEdited ? newWsPath : defaultWsPath(newWsName);
  return `<div class="wl-sec">
    <div class="wl-sec-hd"><span class="wl-sec-t"><span class="wl-tick-sm">✓</span>Create a Workspace</span><span class="wl-sec-sub">Groups related projects — your folders stay where they are on disk</span></div>
    <div class="wl-ws-form">
      <div class="wl-field">
        <label for="wl-ws-name">Workspace Name</label>
        <input id="wl-ws-name" data-wl-wsname type="text" value="${esc(newWsName)}" placeholder="e.g. WorkspaceGames or Work" />
        <span class="wl-fhint">Starts with "Workspace" — extend it (e.g. WorkspaceGames) or clear and type your own.</span>
      </div>
      <div class="wl-field">
        <label for="wl-ws-path">Workspace Location</label>
        <div class="wl-path-row">
          <input id="wl-ws-path" data-wl-wspath type="text" value="${esc(pathVal)}" placeholder="Folder for workspace config" />
          ${desk?.pickFolder ? `<button class="wl-browse" data-wl-wsbrowse title="Browse for folder">Browse…</button>` : ''}
        </div>
        <span class="wl-fhint">Config folder for this workspace; your projects stay untouched.</span>
      </div>
      <button class="wl-create-ws" data-wl-createws>${IC.plus}<span class="tx">Create Workspace</span></button>
    </div>
  </div>
  <div class="wl-sec">
    <div class="wl-sec-hd"><span class="wl-sec-t">Your Workspaces <span class="wl-cnt">${list.length}</span></span><span class="wl-sec-sub">Most people start with one and add more later</span></div>
    ${list.length ? `<div class="wl-wss">${list.map(wsCard).join('')}</div>` : '<div class="wl-dim">No workspace yet. Create one above, or skip and create one later from the Workspaces screen.</div>'}
  </div>`;
}

function projectStep() {
  const tCount = tickedPaths().length;
  const total = projects ? projects.length : 0;
  const all = !!projects?.length && projects.every((p) => ticked.has(p.path));
  const callout = `<div class="wl-callout">${IC.info}<span><b>Renaming only changes the display name in Amethyst:</b> the folder on your disk keeps its original name and location.</span></div>`;
  const toolbar = `<div class="wl-pj-bar">
    ${total ? `<label><input type="checkbox" data-wl-all ${all ? 'checked' : ''}>Select All</label>` : ''}
    <button class="wl-act-btn" data-wl-addfolder>${IC.folder}<span class="tx">Add Existing Folder…</span></button>
    <button class="wl-act-btn" data-wl-newfolder>${IC.folderPlus}<span class="tx">New Folder…</span></button>
    <span class="wl-pj-cnt">${total ? `${tCount} of ${total} selected` : already ? `${already} already in Amethyst` : 'No folders yet'}</span>
  </div>`;
  let body = '';
  if (!projects) {
    body = '<div class="wl-dim">Looking…</div>';
  } else if (!projects.length) {
    body = `<div class="wl-dim">No agent history found${already ? ` (${already} already here)` : ''}. Use Add Existing Folder or New Folder above.</div>`;
  } else {
    const head = `<div class="wl-pj-cols"><span></span><span>Project Name (Editable)</span><span>Folder on Disk (Unchanged)</span><span>Assign to Workspace</span></div>`;
    const rows = projects
      .map((p) => {
        const k = placeOf(p.path), on = ticked.has(p.path);
        const disp = projectDisplayName(p.path);
        return `<div class="wl-pj${on ? '' : ' wl-un'}" data-wl-pjrow="${esc(p.path)}">
          <input type="checkbox" data-wl-pj="${esc(p.path)}" ${on ? 'checked' : ''} title="Bring it in&#10;Brings this folder into Amethyst when you press Start. Nothing in the folder changes." aria-label="Select ${esc(disp)}">
          <input class="wl-pjname" type="text" data-wl-pjname="${esc(p.path)}" value="${esc(disp)}" placeholder="${esc(folderName(p.path) || 'Project name')}" title="Rename inside Amethyst — the folder on disk keeps its name and location" aria-label="Display name for ${esc(p.path)}">
          <div class="wl-path-cell" title="${esc(p.path)}" data-tip-mono>
            <span class="wl-path">${esc(p.path)}</span>
            ${p.create ? '<i class="wl-tag new">new</i>' : ''}
            ${p.agents.map((a) => `<i class="wl-tag" title="${esc(a)}&#10;You've used it in this folder.">${esc(a)}</i>`).join('')}
          </div>
          <button class="wl-to${k ? ' in' : ''}${placeAt(k)?.draft ? ' new' : ''}" data-wl-to="${esc(p.path)}" title="${esc(`Workspace: ${placeName(k)}\nWhere this project goes. Click to choose its workspace.`)}"><span class="tx">${esc(placeName(k))}</span><span aria-hidden="true">▾</span></button>
        </div>`;
      })
      .join('');
    body = `${head}<div class="wl-list">${rows}</div>${more ? `<div class="wl-dim wl-more">and ${more} older, not listed</div>` : ''}`;
  }
  return `<div class="wl-sec">
    <div class="wl-sec-hd"><span class="wl-sec-t">Add &amp; Assign to Workspace <span class="wl-cnt">${tCount} selected</span></span><span class="wl-sec-sub">Rename freely in Amethyst — folders on disk stay unchanged</span></div>
    ${callout}${toolbar}${body}
  </div>`;
}

function wizard() {
  const says = startSays();
  const wsCount = allPlaces().length;
  const pjCount = tickedPaths().length;
  const skipBanner = `<div class="wl-skip-bar"><span><b>Prefer to set up later?</b> You can skip this and go straight to the Workspaces screen after pressing Start.</span><button class="wl-act-btn" data-wl-skipws>Skip &amp; Set Up in Workspaces</button></div>`;
  const primaryBtn = view === 'ws'
    ? `<button class="wl-go" data-wl-next title="Add & Assign Projects&#10;Switch to Add & Assign to Workspace." data-tip-keys="=ctrl+enter:projects"><span class="tx">Add &amp; Assign Projects</span>${IC.chevR}<kbd>Ctrl + Enter</kbd></button>`
    : `<button class="wl-go" data-wl-next title="Save & Back to Home&#10;Keeps what you set up here and goes back to Home. Nothing is created until you press Start there." data-tip-keys="=ctrl+enter:save">${IC.check}<span class="tx">Save &amp; Back to Home</span><kbd>Ctrl + Enter</kbd></button>`;
  return `<div class="wl-page wl-wiz" role="dialog" aria-modal="true" aria-label="Workspaces and Projects"${pageH ? ` style="height:${pageH}px"` : ''}>
    <div class="wl-top">
      <div class="wl-hd">
        <h2>Workspaces &amp; Projects</h2>
        <div class="wl-tabs" role="tablist">
          <button class="wl-tab${view === 'ws' ? ' on' : ''}" data-wl-view="ws" role="tab" aria-selected="${view === 'ws'}"><span class="${wsCount ? 'wl-tick-sm' : 'wl-dot-sm'}">${wsCount ? '✓' : '1'}</span><span class="tx">Create Workspace</span><span class="wl-cnt">${wsCount}</span></button>
          <button class="wl-tab${view === 'pj' ? ' on' : ''}" data-wl-view="pj" role="tab" aria-selected="${view === 'pj'}"><span class="wl-dot-sm">+</span><span class="tx">Add &amp; Assign to Workspace</span><span class="wl-cnt">${pjCount}</span></button>
        </div>
      </div>
      <div class="wl-sub">Create a workspace and assign your projects — or jump between tabs freely. Nothing is created until you press Start on Home.</div>
    </div>
    <div class="wl-scroll">${view === 'ws' ? wsStep() : projectStep()}${skipBanner}</div>
    <div class="wl-says wl-says-w">${esc(says)}</div>
    <div class="wl-foot">
      <button class="wl-later" data-wl-back title="Back to Home&#10;Returns to Home. What you set up here stays." data-tip-keys="=esc:back">${IC.chevL}<span class="tx">Back to Home</span></button>
      ${primaryBtn}
    </div>
  </div>`;
}

function wrongWs(name: string, dir: string, except = '') {
  const others = allPlaces().filter((w) => w.key !== except);
  const twin = name && others.find((w) => w.name.trim().toLowerCase() === name.trim().toLowerCase());
  if (twin) return `There's already a workspace named “${twin.name}”: pick another name`;
  if (!dir) return 'Choose a folder for this workspace';
  const same = others.find((w) => dirKey(w.path) === dirKey(dir));
  if (same) return `That folder already is the workspace “${same.name}”: pick another folder`;
  const pj = (projects || []).find((p) => inside(dir, p.path));
  if (pj) return `That folder is inside the project ${pj.path}: a workspace's folder sits outside its projects`;
  return '';
}
function createInlineDraft(over: Element | null) {
  const name = newWsName.trim() || 'Workspace';
  const pathVal = (newWsPathEdited ? newWsPath : defaultWsPath(name)).trim();
  const wrong = wrongWs(name, pathVal);
  if (wrong) {
    tell(over || el, { title: wrong, ms: 4000 });
    return;
  }
  const d: Place = { key: `draft:${++draftN}`, name, path: pathVal, draft: true };
  drafts.push(d);
  skipSetup = false;
  newWsName = 'Workspace';
  newWsPath = '';
  newWsPathEdited = false;
  draw();
}
async function newDraft(over: Element | null, old?: Place): Promise<Place | null> {
  let name = old?.name || 'Workspace', at = old ? { name: old.name, path: old.path } : undefined;
  for (;;) {
    const r = await askWorkspace("One place for the projects that belong together: *Games*, *Work*, *Studies*. It's created when you press Start on Home.", name, (dir) => wrongWs('', dir, old?.key), at);
    if (!r) return null;
    const wrong = wrongWs(r.name, r.path, old?.key);
    if (!wrong && old) {
      old.name = r.name.trim() || old.name;
      old.path = r.path;
      return old;
    }
    if (!wrong) {
      const d: Place = { key: `draft:${++draftN}`, name: r.name.trim() || folderName(r.path) || 'Workspace', path: r.path, draft: true };
      drafts.push(d);
      skipSetup = false;
      return d;
    }
    tell(over || el, { title: wrong, ms: 4000 });
    name = r.name;
    at = { name: r.name, path: r.path };
  }
}
function removeDraft(key: string) {
  drafts = drafts.filter((w) => w.key !== key);
  for (const [p, k] of places) if (k === key) places.set(p, '');
  draw();
}
function placeMenu(over: HTMLElement, paths: string[]) {
  const cur = paths.length === 1 ? placeOf(paths[0]) : null, r = over.getBoundingClientRect();
  const item = (key: string, name: string, d: string) => `<button class="mi${cur === key ? ' on' : ''}" data-wt="${esc(key)}"><span class="mi-n">${esc(name)}</span><span class="d">${esc(d)}</span></button>`;
  const html = `<div class="mh"><span class="mh-n">Assign ${paths.length === 1 ? 'project' : plural(paths.length, 'project')} to</span></div>` + drafts.map((w) => item(w.key, w.name, 'New, created at Start')).join('') + owned().map((w) => item(w.key, w.name, 'Existing')).join('') + `<div class="sep"></div><button class="mi" data-wt-new><span class="mi-n">+ Create Workspace…</span></button>`;
  popMenu(r.left, r.bottom + 2, html, async (b) => {
    let key = b.dataset.wt;
    if ('wtNew' in b.dataset) key = (await newDraft(over))?.key;
    if (key == null) return;
    skipSetup = false;
    for (const p of paths) {
      places.set(p, key);
      ticked.add(p);
    }
    draw();
  });
}
function draftMenu(key: string, x: number, y: number) {
  const d = drafts.find((w) => w.key === key);
  if (!d) return;
  const row = (k: string, ic: string, label: string, tip: string) => `<button class="mi" data-dm="${k}" title="${label}&#10;${tip}"><i class="tb-ic">${ic}</i><span class="mi-n">${label}</span></button>`;
  const html = menuHead(ICONS.workspaces, d.name) + bands({ actions: row('change', ICONS.rename, 'Change Name or Folder…', 'Picks another name or another folder for the workspace.') + row('remove', ICONS.unlist, 'Remove', 'Its projects go to another workspace.') });
  popMenu(x, y, html, async (b) => {
    if (b.dataset.dm === 'remove') return removeDraft(key);
    if (await newDraft(el?.querySelector(`[data-wl-ws="${CSS.escape(key)}"]`) || el, d)) draw();
  });
}
function go(to: 'main' | 'ws' | 'pj') {
  if (!el) return;
  if (to !== 'main') pageH ||= el.querySelector<HTMLElement>('.wl-page')!.getBoundingClientRect().height;
  view = to;
  untipIn(el);
  tell(null);
  draw();
  if (to === 'ws') {
    const inp = el.querySelector<HTMLInputElement>('#wl-ws-name');
    if (inp) {
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
      return;
    }
  }
  el.querySelector<HTMLElement>(to === 'main' ? '[data-wl-setup]' : '[data-wl-next]')?.focus();
}

const engName = (e: Engine) => (/^\d/.test(e.id) ? 'UE ' + e.id : 'UE (source)');
function unrealRows() {
  const list = engines === null ? '<div class="wl-dim">Looking…</div>' : engines.length ? engines.map((e) => `<div class="wl-eng"><b>${esc(engName(e))}</b><span>${esc(e.dir)}</span>${e.from === 'added' ? `<button class="wl-x" data-wl-ueremove="${esc(e.dir)}" aria-label="Remove">×</button>` : ''}</div>`).join('') : '<div class="wl-dim">No engine found</div>';
  return `<div class="wl-ue"><button class="wl-sw${ueOn ? ' on' : ''}" data-wl-ue role="switch" aria-checked="${ueOn}" aria-label="Unreal Engine 5 Support"></button><span class="tx"><b>Unreal Engine 5 Support</b> <span class="wl-dim">build button, build window, C++ help</span></span></div><div class="wl-engs">${list}<button class="wl-link" data-wl-ueadd title="Add Engine Folder&#10;Adds an Unreal Engine you copied by hand and never registered, so the app can build with it." data-tip-icon="folder">+ Add Engine Folder…</button></div>`;
}

const row = (label: string, body: string, extra = '') => `<div class="wl-row"><div class="wl-lbl">${label}${extra}</div><div class="wl-body">${body}</div></div>`;

const countPick = (on: boolean, label: string) => `<button class="wl-ct-btn ${on ? 'yes' : 'no'}${pick === on ? ' on' : ''}" data-wl-count="${on ? '1' : ''}" aria-pressed="${pick === on}"><span class="tx">${label}</span></button>`;
const countRows = () =>
  `<div class="wl-ct"><div class="wl-ct-left"><span class="wl-ct-title">${esc(COUNT.ask)}</span><span class="wl-ct-desc"><span>${esc(COUNT.short)}</span><button class="wl-ct-sent" data-wl-ctpop title="What's sent&#10;Opens a small box with what the app sends, and the yes or no." data-tip-icon="info">What's sent ›</button></span></div>` +
  `<div class="wl-ct-pick">${countPick(true, 'Yes, count me')}${countPick(false, 'No, thanks')}</div></div>`;
const countPop = () => {
  const n = countNow();
  if (!ctPop || !n) return '';
  return `<div class="wl-pop" data-wl-popout><div class="wl-popbox" role="dialog" aria-modal="true" aria-label="${esc(COUNT.ask)}"><div class="wl-pophd"><h3>${esc(COUNT.ask)}</h3><button class="wl-x" data-wl-popx aria-label="Close" title="Close&#10;Closes this box. Nothing is chosen." data-tip-keys="=esc:close">×</button></div><div class="wl-popbd">${countDetails(n)}</div><div class="wl-popft">${countPick(false, 'No, thanks')}${countPick(true, 'Yes, count me')}</div></div></div>`;
};
function popCount(on: boolean) {
  if (!el) return;
  ctPop = on;
  untipIn(el);
  draw();
  el.querySelector<HTMLElement>(on ? '.wl-popbox [data-wl-count]' : '[data-wl-ctpop]')?.focus();
}
const showCount = () => hasCount() && !!countNow();

function draw() {
  if (!el) return;
  const top = el.querySelector('.wl-scroll')?.scrollTop || 0;
  el.classList.toggle('wl-one', one);
  if (one) {
    const more = countMore('welcome');
    el.innerHTML = `<div class="wl-page" role="dialog" aria-modal="true" aria-label="${esc(COUNT.ask)}">
    <div class="wl-top"><h2>${esc(COUNT.ask)}</h2><div class="wl-sub wl-ct-q"><span class="tx">${esc(COUNT.short)}</span>${countTog('welcome')}</div></div>
    ${more ? `<div class="wl-scroll">${more}</div>` : ''}
    <div class="wl-foot"><span class="wl-dim">Asked once, it stays in Settings → Updates</span><div class="wl-ct-pick">${countPick(false, 'No, thanks')}${countPick(true, 'Yes, count me')}</div></div>
  </div>`;
    return;
  }
  if (view !== 'main') {
    el.innerHTML = wizard();
    const sc = el.querySelector('.wl-scroll');
    if (sc) sc.scrollTop = top;
    return;
  }
  el.innerHTML = `<div class="wl-page" role="dialog" aria-modal="true" aria-label="Welcome to Amethyst"${pageH ? ` style="height:${pageH}px"` : ''}>
    <div class="wl-top"><div class="wl-hd"><h2>Welcome to Amethyst</h2>${startRows()}</div><div class="wl-sub">A few things, then you're in. All of them stay in Settings.</div></div>
    <div class="wl-scroll">
      ${row('Theme', themeCards('data-wl-theme'))}
      ${row('Agents', agentRows(), `<div class="wl-agq">Pick the ones you'll use, installed or not</div><button class="wl-again" data-wl-again title="Look Again&#10;Looks for the agents again, for one you installed after the app started." data-tip-icon="history">${IC.refresh}<span class="tx">Look Again</span></button>`)}
      ${row('Projects', projectRows())}
      ${row('Unreal', unrealRows())}
      ${showCount() ? row('Count', countRows()) : ''}
    </div>
    <div class="wl-foot"><button class="wl-later" data-wl-later title="Set Up Later&#10;Closes this page and keeps the app as it is.&#10;&#10;The Welcome page row in Settings, General brings it back." data-tip-set="general:g:wl" data-tip-icon="close"><span class="tx">Set Up Later</span></button><button class="wl-go" data-wl-start ${busy ? 'disabled' : ''} title="Start&#10;Keeps these choices, creates the workspaces you set up, and brings in the selected folders." data-tip-keys="=ctrl+enter:start" data-tip-icon="check"><span class="tx">${busy ? 'Starting…' : 'Start'}</span><kbd>Ctrl + Enter</kbd></button></div>
  </div>${countPop()}`;
  const sc = el.querySelector('.wl-scroll');
  if (sc) sc.scrollTop = top;
}

function tickFound() {
  const now = new Set(agents!.filter((a) => a.version).map((a) => a.id)), was = found;
  found = now;
  const mine = CHATS.map(([k]) => k).filter((k) => !hand.has(k));
  if (!was) {
    if (!first) return;
    const off = mine.filter((k) => !now.has(k));
    for (const k of mine) setOff('agents:off', k, off.includes(k) && (now.size > 0 || k !== CHATS[0][0]));
    return;
  }
  for (const k of mine) if (now.has(k) && !was.has(k)) setOff('agents:off', k, false);
}
async function lookAgents(again = false) {
  try {
    agents = (await agentPrograms({ fresh: true, again }).p).agents;
    tickFound();
  } catch (e) {
    agents = [];
    showErr(e);
  }
  draw();
}
async function installAgent(id: string) {
  const a = agents?.find((x) => x.id === id);
  if (!a || installing.get(id)?.busy) return;
  const name = shortAgent(a.name);
  installing.set(id, { busy: true, text: `Running ${a.installCmd || 'installer'}…` });
  draw();
  try {
    const r: { ok: boolean; version: string | null; cliVersion: string | null; output: string; error?: string; guide?: string } = await api('POST', '/api/agent/cli-install', { agent: id }, '', '');
    const ver = r.cliVersion || r.version;
    if (r.ok) {
      installing.set(id, { busy: false, ok: true, text: `✓ ${name} CLI${ver ? ' ' + ver : ''} installed and ready.` });
      setOff('agents:off', id, false);
      await lookAgents(true);
    } else {
      installing.set(id, { busy: false, ok: false, text: r.error || `Could not install ${name} automatically.`, guide: r.guide || a.installGuide });
      draw();
    }
  } catch (e) {
    installing.set(id, { busy: false, ok: false, text: (e as Error).message || `Install failed.`, guide: a.installGuide });
    draw();
  }
}
async function lookProjects() {
  try {
    const r = await api('GET', '/api/welcome');
    projects = r.projects;
    more = r.more || 0;
    already = r.already || 0;
    ticked = new Set(projects!.filter((p) => Date.now() - p.last < FRESH).map((p) => p.path));
  } catch (e) {
    projects = [];
    showErr(e);
  }
  draw();
}
async function lookEngines(body: Record<string, unknown> = {}) {
  try {
    engines = (await api('POST', '/api/ue/engines', body)).engines;
    if (!wasSet('ue:on') && engines!.length && !body.remove) ueOn = true;
  } catch (e) {
    if (engines === null) engines = [];
    showErr(e);
  }
  draw();
}

export function openWelcome(fresh = false) {
  if (el && !one) return;
  if (el) close();
  one = false;
  first = fresh;
  ctPop = false;
  skipSetup = false;
  startAs = fresh ? 'basics' : null;
  hand = new Set();
  found = null;
  pageH = 0;
  toggleCountMore('welcome', false);
  pick = countNow()?.on ?? null;
  agents = projects = engines = null;
  more = already = 0;
  view = 'main';
  drafts = [];
  made = [];
  places = new Map();
  customNames = new Map();
  installing = new Map();
  newWsName = 'Workspace';
  newWsPath = '';
  newWsPathEdited = false;
  known = [...S.workspaces];
  dflt = !atLaunch() && known.some((w) => w.id === S.wid) ? S.wid : '';
  busy = false;
  ueOn = !!pref('ue:on');
  el = Object.assign(document.createElement('div'), { id: 'welcome' });
  document.body.append(el);
  draw();
  el.querySelector<HTMLElement>('.wl-card.on, .wl-card')?.focus();
  lookAgents();
  lookProjects();
  lookEngines();
  lookWorkspaces();
}
async function lookWorkspaces() {
  try {
    known = (await api('GET', '/api/workspaces', undefined, '', '')).workspaces;
  } catch (e) {
    return showErr(e);
  }
  if (!atLaunch() && known.some((w) => w.id === S.wid)) dflt = S.wid;
  draw();
}

function close() {
  if (el) untipIn(el);
  el?.remove();
  el = null;
}

function openCount() {
  if (el) return;
  one = true;
  toggleCountMore('welcome', false);
  pick = null;
  el = Object.assign(document.createElement('div'), { id: 'welcome' });
  document.body.append(el);
  draw();
  el.querySelector<HTMLElement>('[data-wl-count]')?.focus();
}
function answer(on: boolean) {
  pick = on;
  if (!one) return ctPop ? popCount(false) : draw();
  setCount({ on });
  close();
}
onCount(() => el && draw());

async function leave(start: boolean) {
  if (busy) return;
  busy = true;
  draw();
  try {
    if (start && showCount() && pick === null) {
      busy = false;
      draw();
      const r = el?.querySelector<HTMLElement>('.wl-ct');
      r?.scrollIntoView({ block: 'nearest' });
      tell(r || el, { title: 'Pick Yes or No under Count', ms: 2500 });
      return;
    }
    if (startAs && (start || first)) startWith(startAs === 'basics');
    if (start) {
      if (showCount()) await setCount({ on: pick });
      setPref('ue:on', ueOn);
      const byPath = new Map((projects || []).map((p) => [p.path, p]));
      const groups = new Map<string, { path: string; name?: string; create?: boolean }[]>();
      if (!skipSetup) {
        for (const p of tickedPaths()) {
          const item = byPath.get(p);
          const custom = customNames.get(p)?.trim();
          const def = folderName(p);
          const entry = { path: p, ...(custom && custom !== def ? { name: custom } : {}), ...(item?.create ? { create: true } : {}) };
          groups.set(placeOf(p), [...(groups.get(placeOf(p)) || []), entry]);
        }
      }
      const r: { made: { id: string; name: string; path: string }[]; added: { workspace: string; paths: string[] }[]; failed: { path: string; error: string }[] } = await api('POST', '/api/welcome/start', {
        drafts: skipSetup ? [] : drafts.map((d) => ({ key: d.key, name: d.name, path: d.path })),
        groups: [...groups].map(([workspace, paths]) => ({ workspace, paths })),
      }, '', '');
      made.push(...r.made.map((w) => ({ key: w.id, name: w.name, path: w.path, draft: false })));
      drafts = [];
      const used = new Set([...r.made.map((w) => w.id), ...r.added.filter((g) => g.workspace && g.paths.length).map((g) => g.workspace)]);
      const added = r.added.reduce((n, g) => n + g.paths.length, 0);
      if (r.failed.length) setSave(`Not brought in: ${r.failed.map((f) => `${f.path} (${f.error})`).join(', ')}`, true);
      if (added || r.made.length) reloadAll();
      const into = !skipSetup && atLaunch() && used.size === 1 ? [...used][0] : '';
      if (into) switchWorkspace(into);
    } else await api('PUT', '/api/welcome', { welcomed: true }, '', '');
    if (!start && showCount()) await setCount({ asked: true });
    const tour = first;
    close();
    if (tour) tourDue();
  } catch (e) {
    busy = false;
    draw();
    showErr(e);
  }
}

async function addFolder() {
  const dir = desk?.pickFolder ? await desk.pickFolder({ title: 'Choose an Existing Project Folder' }) : await ask({ title: 'Add Existing Folder', text: 'Full path to the project folder.', placeholder: 'G:\\Projects\\Game' });
  if (!dir) return;
  const p = String(dir).trim();
  if (!projects) projects = [];
  if (!projects.some((x) => x.path.toLowerCase() === p.toLowerCase())) projects.unshift({ path: p, agents: [], last: Date.now() });
  skipSetup = false;
  ticked.add(p);
  draw();
}

async function addNewFolder() {
  const parent = desk?.pickFolder ? await desk.pickFolder({ title: 'Choose Where to Create the New Folder' }) : await ask({ title: 'New Project Folder', text: 'Parent folder path.', placeholder: S.wsNewSuggest || 'G:\\Projects' });
  if (!parent) return;
  const name = await ask({ title: 'New Folder Name', text: `Creates a new folder inside ${parent} when you press Start.`, placeholder: 'MyProject' });
  if (!name || !String(name).trim()) return;
  const p = joinPath(String(parent).trim(), String(name).trim());
  if (!projects) projects = [];
  if (!projects.some((x) => x.path.toLowerCase() === p.toLowerCase())) projects.unshift({ path: p, agents: [], last: Date.now(), create: true });
  skipSetup = false;
  ticked.add(p);
  draw();
}

async function addEngine() {
  const dir = desk?.pickFolder ? await desk.pickFolder({ title: 'Unreal Engine Folder (contains Engine)' }) : await ask({ title: 'Add Engine Folder', text: 'Full path to the folder containing Engine.', placeholder: 'E:\\Unreal Engine\\UE_5.7' });
  if (dir) lookEngines({ add: String(dir) });
}

document.addEventListener('click', (e) => {
  if (!el) return;
  const t = e.target as HTMLElement, at = (sel: string) => t.closest<HTMLElement>(sel);
  let b: HTMLElement | null;
  if ((b = at('[data-wl-count]'))) answer(!!b.dataset.wlCount);
  else if (at('[data-wl-ctpop]')) popCount(true);
  else if (at('[data-wl-popx]') || t.matches('[data-wl-popout]')) popCount(false);
  else if (ctPop) return;
  else if (at('[data-ct-more]')) {
    if (!one) pageH ||= el.querySelector<HTMLElement>('.wl-page')!.getBoundingClientRect().height;
    toggleCountMore('welcome');
    draw();
    el.querySelector('.ct-more')?.scrollIntoView({ block: 'nearest' });
    el.querySelector<HTMLElement>('[data-ct-more]')?.focus();
  } else if ((b = at('[data-wl-as]'))) {
    startAs = b.dataset.wlAs as 'basics' | 'all';
    draw();
    el.querySelector<HTMLElement>(`[data-wl-as="${startAs}"]`)?.focus();
  } else if ((b = at('[data-wl-theme]'))) {
    useTheme(b.dataset.wlTheme!);
    draw();
    el.querySelector<HTMLElement>(`[data-wl-theme="${b.dataset.wlTheme}"]`)?.focus();
  } else if (at('[data-wl-again]')) {
    agents = null;
    draw();
    lookAgents(true);
  } else if ((b = at('[data-wl-install]'))) {
    installAgent(b.dataset.wlInstall!);
  } else if ((b = at('[data-wl-guide]'))) {
    openExternal(b.dataset.wlGuide!);
  } else if (at('[data-wl-setup]')) go('ws');
  else if ((b = at('[data-wl-view]'))) go(b.dataset.wlView as 'ws' | 'pj');
  else if (at('[data-wl-back]')) go('main');
  else if (at('[data-wl-next]')) go(view === 'ws' ? 'pj' : 'main');
  else if (at('[data-wl-skipws]')) {
    skipSetup = true;
    drafts = [];
    ticked.clear();
    go('main');
  } else if ((b = at('[data-wl-createws]'))) {
    createInlineDraft(b);
  } else if (at('[data-wl-wsbrowse]') && desk?.pickFolder) {
    desk.pickFolder({ title: 'Workspace Folder', defaultPath: newWsPathEdited ? newWsPath : defaultWsPath(newWsName) }).then((dir) => {
      if (!dir) return;
      newWsPath = String(dir).trim();
      newWsPathEdited = true;
      draw();
    }, showErr);
  } else if ((b = at('[data-wl-wsrm]'))) {
    removeDraft(b.dataset.wlWsrm!);
  } else if ((b = at('[data-wl-wsmenu]'))) {
    const r = b.getBoundingClientRect();
    draftMenu(b.dataset.wlWsmenu!, r.left, r.bottom + 2);
  } else if ((b = at('[data-wl-to]'))) {
    e.preventDefault();
    placeMenu(b, [b.dataset.wlTo!]);
  } else if (at('[data-wl-addfolder]')) addFolder();
  else if (at('[data-wl-newfolder]')) addNewFolder();
  else if ((b = at('[data-wl-agent]'))) {
    if (b.ariaDisabled === 'true') return tell(b, { title: 'At least one agent stays on', line: 'turn another one on first', ms: 2500 });
    hand.add(b.dataset.wlAgent!);
    setOff('agents:off', b.dataset.wlAgent!, chatOn(b.dataset.wlAgent!));
    draw();
    el.querySelector<HTMLElement>(`[data-wl-agent="${b.dataset.wlAgent}"]`)?.focus();
  } else if (at('[data-wl-ue]')) {
    ueOn = !ueOn;
    draw();
    el.querySelector<HTMLElement>('[data-wl-ue]')?.focus();
  } else if (at('[data-wl-ueadd]')) addEngine();
  else if ((b = at('[data-wl-ueremove]'))) lookEngines({ remove: b.dataset.wlUeremove });
  else if (at('[data-wl-later]')) leave(false);
  else if (at('[data-wl-start]')) leave(true);
});

document.addEventListener('input', (e) => {
  if (!el) return;
  const t = e.target as HTMLInputElement;
  if ('wlWsname' in t.dataset) {
    newWsName = t.value;
    if (!newWsPathEdited) {
      const pathInp = el.querySelector<HTMLInputElement>('[data-wl-wspath]');
      if (pathInp) pathInp.value = defaultWsPath(newWsName);
    }
  } else if ('wlWspath' in t.dataset) {
    newWsPath = t.value;
    newWsPathEdited = true;
  } else if (t.dataset.wlPjname != null) {
    customNames.set(t.dataset.wlPjname, t.value);
  }
});

document.addEventListener('contextmenu', (e) => {
  if (!el) return;
  const c = (e.target as HTMLElement).closest<HTMLElement>('#welcome [data-wl-ws]');
  if (!c || !drafts.some((w) => w.key === c.dataset.wlWs)) return;
  e.preventDefault();
  draftMenu(c.dataset.wlWs!, e.clientX, e.clientY);
});

document.addEventListener('change', (e) => {
  if (!el) return;
  const t = e.target as HTMLInputElement;
  if (t.dataset.wlPj != null) {
    skipSetup = false;
    t.checked ? ticked.add(t.dataset.wlPj) : ticked.delete(t.dataset.wlPj);
  } else if ('wlAll' in t.dataset) {
    skipSetup = false;
    ticked = new Set(t.checked ? (projects || []).map((p) => p.path) : []);
  } else return;
  draw();
  el.querySelector<HTMLElement>(t.dataset.wlPj != null ? `[data-wl-pj="${CSS.escape(t.dataset.wlPj)}"]` : '[data-wl-all]')?.focus();
});

addEventListener(
  'keydown',
  (e) => {
    if (!el || !document.getElementById('keys')?.hidden) return;
    if (one) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        answer(false);
      }
      return;
    }
    if (menuOpen()) return;
    if (ctPop) {
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') popCount(false);
      }
      return;
    }
    if (e.key === 'Escape' && document.getElementById('modal')?.hidden !== false) {
      e.preventDefault();
      e.stopPropagation();
      if (view !== 'main') return go('main');
      return leave(false);
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      if (view !== 'main' && document.getElementById('modal')?.hidden === false) return;
      e.preventDefault();
      e.stopPropagation();
      if (view !== 'main') return go(view === 'ws' ? 'pj' : 'main');
      leave(true);
    }
  },
  true,
);

if (!POP && WIN === 1)
  quietly(
    api('GET', '/api/welcome?status=1', undefined, '', '').then((r) =>
      countReady.then((u) => {
        if (r.welcomed === false) return openWelcome(true);
        if (u && !u.dev && u.on === null && !u.asked) openCount();
      }),
    ),
  );
