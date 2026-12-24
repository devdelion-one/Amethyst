import { is } from '../base/binds.ts';
import { ask } from '../base/dialog.ts';
import { barMenu, popMenu } from '../base/controls.ts';
import { dragWindow, fwHead, RS, sizeBar, winX } from '../base/winframe.ts';
import { createFind } from '../base/find.ts';
import { S } from '../base/model.ts';
import { tell } from '../base/notify.ts';
import { page } from '../base/page.ts';
import { isOff, onPref, pref } from '../base/prefs.ts';
import { tail } from './tail.ts';
import { esc } from '../base/text.ts';
import { $, baseName, parentOf, showErr, store } from '../base/util.ts';
import { WIN } from '../base/windows.ts';
import { askAgent } from './checks.ts';
import { UE_CONFIGS } from './configs.ts';
import { changeEngines } from './engines.ts';
import { below, catMenu, drawElog, drawProblems, logf, paintElogBar, readLog, refreshElog } from './log.ts';
import { acts, call, changed, cfg, choose, countOf, desk, engineName, footNow, guarded, guardSig, host, I_AGAIN, I_BOLT, I_CFG, I_ENG, I_ERR, I_EXT, I_FILES, I_FILT, I_MORE, I_PLAY, I_STOP, I_WARN, label, live, lcOn, load, lookAgain, noteNow, paint, placeNow, progress, setWin, st, UE_ICON, UEKEY, uprojectLabel, W } from './uestate.ts';
import type { Win } from './uestate.ts';

export const ueHead = (pop: boolean) => fwHead('Build', UE_ICON, winX('–', `data-uehide aria-label="${pop ? 'minimize' : 'hide'}"`) + winX('×', 'data-uex title="Close&#10;A running build goes on." aria-label="close"'), '<span class="qt-pj"></span>');
const TABS = [['out', 'Output'], ['problems', 'Problems'], ['ubt', 'UBT log'], ['editor', 'Editor log']];
const ACTS = { build: 'Build', rebuild: 'Rebuild', clean: 'Clean', generate: 'Project files' };

export const winKey = () => `ue:win:${placeNow()}`;
export const tabKey = () => `ue:tab:${placeNow()}`;
export const boxState = () => store.get(winKey(), { open: false });
export const winShown = () => host.winShown(() => boxState().open);

export function showWindow(tab = '') {
  if (!host.hasRail || WIN !== 1 || !pref('ue:on') || !S.pid) return;
  if (tab) store.set(tabKey(), tab);
  host.showWindow(() => {
    store.set(winKey(), { open: true });
    page.layout();
  });
}
export function hideWindow() {
  host.hideWindow(() => {
    store.set(winKey(), { open: false });
    page.layout();
  });
}
export const toggleUe = () => (winShown() ? hideWindow() : showWindow());

const LOG_FILE = (name = 'Open as file') => `<button class="ue-lfile" data-ue="asfile" data-tip-mono title="Open as file&#10;Opens the log as a file tab in the Editor.">${I_FILES}<span class="ue-lfname">${esc(name)}</span></button>`;
const LOG_REF = `<button class="ue-lic" data-ue="refresh" aria-label="Refresh" title="Refresh&#10;Reads the log again, from its file.">${I_AGAIN}</button>`;
const UE_TOP = (go = '', play = '') => `<div class="ue-top"><button class="ue-pick ue-eng" data-ue="engines"></button><button class="ue-pick ue-cfg" data-ue="cfgs"></button><span class="grow"></span><button class="ue-ed" data-ue="editor">${I_EXT}<span>Editor</span></button><button class="ue-play" data-ue="play">${play}</button><button class="ue-sq" data-ue="more" aria-label="More actions">${I_MORE}</button><button class="primary ue-go" data-ue="go">${go}</button></div>`;
export const ueBars = () => ({ top: W?.el.querySelector('.ue-top')?.outerHTML || UE_TOP(`${I_PLAY}<span>Build</span>`, `${I_PLAY}<span>Play</span>`), log: `<div class="ue-lbar">${LOG_FILE('Project.log')}<span class="grow"></span>${LOG_REF}</div>` });
const tabNow = () => (TABS.some(([k]) => k === store.get(tabKey())) ? store.get(tabKey()) : 'out');
export function setTab(k: string) {
  store.set(tabKey(), k);
  paintTabs();
}

barMenu('.ue-top, .ue-lbar', 'ue');

export function makeWin() {
  const el = document.createElement('section');
  el.className = 'box qtwin uewin';
  el.hidden = true;
  el.setAttribute('aria-label', 'Unreal build');
  const tabs = TABS.map(([k, l]) => `<button class="ue-tab" role="tab" data-uetab="${k}">${l}${k === 'problems' ? '<i class="ue-pdot"></i>' : ''}</button>`).join('');
  const log = (k: string) => `<div class="ue-pane ue-log" data-pane="${k}"><div class="ue-lbar">${LOG_FILE('Log.txt')}<span class="grow"></span>${LOG_REF}</div><pre class="ue-ltext"></pre></div>`;
  const elog = `<div class="ue-pane ue-log ue-elog" data-pane="editor"><div class="ue-lbar"><button class="ue-tg e" data-uelv="err">${I_ERR}<span>Errors</span></button><button class="ue-tg w" data-uelv="warn">${I_WARN}<span>Warnings</span></button><button class="ue-tg ue-lcat" data-uelcat title="Categories&#10;Chooses which of the log's categories show. The count is how many show now.">${I_FILT}<span>Categories 0/0 ▾</span></button><span class="grow"></span>${LOG_FILE('Editor.log')}${LOG_REF}</div><div class="ue-lskip dim" hidden></div><div class="ue-lrows"></div></div>`;
  el.innerHTML = ueHead(host.pop) +
    UE_TOP() +
    `<div class="ue-note" role="status" hidden></div>` +
    `<div class="ue-tabs" role="tablist">${tabs}</div>` +
    `<div class="ue-panes"><div class="ue-pane ue-out" data-pane="out"><div class="ue-skip dim" hidden></div><div class="ue-lines"></div></div>` +
    `<div class="ue-pane ue-probs" data-pane="problems"><div class="ue-pf"><button class="ue-tg e" data-uepf="error">${I_ERR}<span>0 Errors</span></button><button class="ue-tg w" data-uepf="warning">${I_WARN}<span>0 Warnings</span></button></div><div class="ue-plist"></div></div>` +
    log('ubt') + elog + `</div>` +
    `<div class="ue-foot" aria-live="polite"><i class="ue-pbar"></i><span class="ue-fs"></span><button class="ue-fc ue-fe" data-uetab="problems" data-uefilter="error"></button><button class="ue-fc ue-fw" data-uetab="problems" data-uefilter="warning"></button><span class="ue-ft"></span><span class="ue-fwhat"></span></div>${host.pop ? '' : RS}`;
  ($('#app') || document.body).append(el);
  const q = <T = HTMLElement>(s: string) => el.querySelector(s) as T;
  const w: Win = { el, pj: q('.qt-pj'), note: q('.ue-note'), foot: q('.ue-foot'), lines: q('.ue-lines'), skip: q('.ue-skip'), out: q('.ue-out'), plist: q('.ue-plist'), go: q<HTMLButtonElement>('.ue-go'), eng: q<HTMLButtonElement>('.ue-eng'), cfgb: q<HTMLButtonElement>('.ue-cfg'), fr: null, logs: {} };
  setWin(w);
  w.find = createFind(q('.ue-panes'), { out: { label: 'output', tip: 'Find in the output\nLooks in the build output.', root: w.lines, view: w.out, reveal: (r) => r.startContainer.parentElement?.closest('.ul')?.scrollIntoView({ block: 'center' }), leave: () => {} } });
  if (host.pop && desk?.onSize) desk.onSize(sizeBar(q('.fw-head'), (k) => desk!.sizeWindow(k), 'ue'));
  if (host.pop) dragWindow(q('.fw-head'));
  q('[data-uehide]').title = host.hideTip;
  const paintOff = () => el.querySelectorAll<HTMLElement>('.ue-top [data-ue], .ue-lbar [data-ue]').forEach((b: HTMLElement) => (b.hidden = isOff('ue:off', b.dataset.ue!)));
  paintOff();
  onPref('ue:off', paintOff);
  el.addEventListener('click', onClick);
  const ep = el.querySelector<HTMLElement>('[data-pane="editor"]')!;
  w.tail = tail(w.out);
  w.etail = tail(ep);
  el.addEventListener('keydown', (e) => {
    if (!is(e, 'find')) return;
    e.preventDefault();
    setTab('out');
    w.find!.open('out');
  });
  return w;
}

async function onClick(e: MouseEvent) {
  const b = (e.target as Element).closest<HTMLElement>('button,[data-at]');
  if (!b) return;
  const d = b.dataset;
  if ('uehide' in d) return host.minimize(hideWindow);
  if ('uex' in d) return hideWindow();
  if ('ueask' in d) {
    const p = st.problems[Number(d.ueask)];
    if (!p) return;
    return host.askAgent(p, askAgent);
  }
  if (d.uetab) {
    if (d.uefilter) {
      store.set('ue:pf', d.uefilter);
      drawProblems();
    }
    return setTab(d.uetab);
  }
  if (d.uepf) {
    const cur = ['error', 'warning'].includes(store.get('ue:pf')) ? store.get('ue:pf') : 'all';
    const next = cur === 'all' ? d.uepf : 'all';
    store.set('ue:pf', next);
    return drawProblems();
  }
  if (d.at) {
    const [abs, line] = d.at.split('|');
    return acts.openAt(abs, +line);
  }
  if (d.uesay === 'anyway') {
    const w = store.get('ue:warn', null);
    store.set('ue:warn', null);
    return acts.act(w?.action || 'build', true);
  }
  if (d.uesay === 'nowarn') return (store.set('ue:warn', null), paint());
  if (d.uesay === 'uproject') return pickUproject(below(b));
  if (d.uesay === 'engine') return engineMenu(b);
  if (d.uesay === 'useeng') return useEngine(st.info!.engine!.dir);
  if (d.uesay === 'openproj') return acts.openAt(st.info!.path);
  if (d.uesay === 'restart') return acts.restartBuild();
  if (d.uesay === 'lcanyway') return (store.set('ue:guardoff', guardSig()), acts.liveCoding(true));
  if (d.uesay === 'guardoff') return (store.set('ue:guardoff', guardSig()), paint());
  if (d.uesay === 'restartoff') return (store.set('ue:restartoff', st.run?.id || 0), paint());
  if (d.uelv) {
    const cur = logf();
    store.set('ue:logf', { ...cur, v: cur.v === d.uelv ? 'all' : d.uelv });
    return drawElog();
  }
  if ('uelcat' in d) return catMenu(b);
  const a = d.ue;
  if (!a) return;
  if (a === 'go') return live(st.run) ? acts.cancel() : guarded() ? acts.restartBuild() : acts.act('build');
  if (a === 'engines') return engineMenu(b);
  if (a === 'cfgs') return cfgMenu(b);
  if (a === 'more') return moreMenu(b);
  if (a === 'editor') return acts.openEditor();
  if (a === 'play') return st.ed.linked ? acts.playStop() : tell(b, { title: "Can't play from here yet", line: st.ed.open ? "Amethyst can't reach this Unreal Editor: it wasn't opened from Amethyst" : 'Open the editor from Amethyst first (the editor button)', ms: 2600 });
  if (a === 'refresh') return tabNow() === 'editor' ? refreshElog() : readLog(tabNow(), true);
  if (a === 'asfile') return tabNow() === 'editor' ? st.elogPath && acts.openAt(st.elogPath) : W!.logs[tabNow()]?.path && acts.openAt(W!.logs[tabNow()].path);
  if (ACTS[a as keyof typeof ACTS]) acts.act(a);
}

function moreMenu(b: Element) {
  const off = !st.info || !!st.info.why || live(st.run);
  const what: Record<string, string> = { rebuild: 'clean, then build', clean: 'delete what the build made', generate: 'the Visual Studio / Rider files, again' };
  const html = Object.entries(what).map(([a, d]) => `<button class="mi" data-ueact="${a}"${off ? ' disabled' : ''}>${ACTS[a as keyof typeof ACTS]}<span class="d">${esc(d)}</span></button>`).join('');
  const r = below(b);
  popMenu(r.left, r.bottom + 2, html, (m) => acts.act(m.dataset.ueact!));
}
function cfgMenu(b: Element) {
  const i = st.info, { t, config } = cfg();
  if (!i?.targets?.length) return;
  let html = '<div class="ml">Configuration (Win64)</div>';
  for (const x of i.targets) for (const c of (UE_CONFIGS as Record<string, string[]>)[x.type]) html += `<button class="mi" data-uecfg="${esc(x.name)}|${c}">${x.name === t?.name && c === config ? '✓' : '&nbsp;&nbsp;'} ${esc(label(x, c))}<span class="d">${esc(x.name)}</span></button>`;
  html += `<div class="sep"></div><button class="mi" data-ueup>Unreal project: ${esc(uprojectLabel(i.uproject))}<span class="d">click to choose another</span></button>`;
  const r = below(b);
  popMenu(r.left, r.bottom + 2, html, (m) => {
    if ('ueup' in m.dataset) return setTimeout(() => pickUproject(r));
    const [target, c] = m.dataset.uecfg!.split('|');
    choose({ target, config: c });
  });
}
function engineMenu(b: Element) {
  const i = st.info, all = i?.engines || [], cur = i?.engine;
  let html = '<div class="ml">Engine</div>';
  html += all.map((x) => `<button class="mi" data-ueeng="${esc(x.dir)}" data-ueid="${esc(x.id)}">${cur && cur.dir.toLowerCase() === x.dir.toLowerCase() ? '✓' : '&nbsp;&nbsp;'} ${esc(engineName(x))}${x.id === i?.assoc ? ' (project)' : ''}<span class="d">${esc(x.dir)}</span></button>`).join('') || '<div class="ml">None found on this PC</div>';
  html += `<div class="sep"></div><button class="mi" data-uechoose>choose folder…<span class="d">the folder with Engine in it</span></button>`;
  if (st.choice.engine) html += `<button class="mi" data-uedetect>use the one EngineAssociation names</button>`;
  html += `<button class="mi" data-ueagain>look again</button>`;
  const r = below(b);
  popMenu(r.left, r.bottom + 2, html, async (m) => {
    const d = m.dataset;
    if ('ueagain' in d) return load(true);
    if ('uedetect' in d) return choose({ engine: '' });
    if ('uechoose' in d) return pickEngine();
    useEngine(d.ueeng!, { engine: d.ueid && d.ueid === i?.assoc ? '' : d.ueeng });
  });
}
async function useEngine(dir: string, patch: Record<string, string | undefined> | null = null, add = false) {
  if (!(await changeEngines({ ...(add ? { add: dir } : {}), ok: dir, uproject: st.choice.uproject }, st.where))) return;
  if (patch) return choose(patch);
  changed();
  return load();
}
async function pickEngine() {
  const dir = desk?.pickFolder ? await desk.pickFolder({ title: 'the Unreal Engine folder (the one with Engine in it)', defaultPath: st.info?.engine?.dir || '' }) : await ask({ title: 'Unreal Engine folder', text: 'Its full path: the folder with Engine in it.', value: st.info?.engine?.dir || '', placeholder: 'E:\\Unreal Engine\\UE_5.7' });
  if (dir) useEngine(String(dir), { engine: String(dir) }, true);
}
const useProject = (uproject: string) => choose({ uproject, target: '', config: '' });
async function linkElsewhere() {
  const title = 'the folder with the .uproject';
  const dir = desk?.pickFolder ? await desk.pickFolder({ title }) : await ask({ title, text: 'Its full path.', placeholder: 'D:\\GameEngine2' });
  if (!dir) return;
  try {
    const r: { uproject: string } = await call('POST', '/api/ue/link', { dir: String(dir).trim() });
    await useProject(r.uproject);
  } catch (e) {
    showErr(e);
  }
}
export function pickUproject(at: { left: number; bottom: number }) {
  const i = st.info, cur = (i?.uproject || '').toLowerCase();
  let html = '<div class="ml">Unreal project</div>';
  html += (i?.found || []).map((f) => `<button class="mi" data-uelink="${esc(f)}">${f.toLowerCase() === cur ? '✓' : '&nbsp;&nbsp;'} ${esc(baseName(f).replace(/\.uproject$/i, ''))}<span class="d">${esc(uprojectLabel(parentOf(f)))}</span></button>`).join('') || '<div class="ml">None found here</div>';
  html += '<div class="sep"></div><button class="mi" data-uelinkaway title="Choose another folder&#10;Pick a folder with a .uproject, on any drive. It also shows in the explorer.">choose another folder…</button><button class="mi" data-uelinkagain>look again</button>';
  popMenu(at.left, at.bottom + 2, html, (m) => {
    const d = m.dataset;
    if ('uelinkaway' in d) return linkElsewhere();
    if ('uelinkagain' in d) return lookAgain();
    useProject(d.uelink!);
  });
}


function paintTabs() {
  if (!W) return;
  const k = tabNow();
  for (const b of W.el.querySelectorAll<HTMLElement>('[data-uetab]')) {
    b.classList.toggle('on', b.dataset.uetab === k);
    b.setAttribute('aria-selected', (b.dataset.uetab === k) as unknown as string);
  }
  for (const p of W.el.querySelectorAll<HTMLElement>('[data-pane]')) p.hidden = p.dataset.pane !== k;
  if (k === 'ubt') readLog(k);
  if (k === 'editor') {
    paintElogBar();
    W.etail?.kick();
  }
}

export function paintWin() {
  if (!W) return;
  const i = st.info, ok = i && !i.why, run = live(st.run), { t, config } = cfg();
  W.pj.textContent = st.where?.name ? ` ${st.where.name}` : '';
  const put = (el: HTMLElement, html: string) => {
    if (el.dataset.html === html) return;
    el.innerHTML = html;
    el.dataset.html = html;
  };
  put(W.eng, `${I_ENG}<span class="ue-pt">${esc(engineName(i?.engine))}</span><span class="cv">▾</span>`);
  W.eng.title = i?.engine ? `Engine: ${engineName(i.engine)}\n${i.engine.how === 'detected' ? `Found from EngineAssociation ${i.assoc}` : 'Chosen for this project'}, in ${i.engine.dir}. Click to choose another.` : '';
  W.eng.disabled = !i || i.why === 'none' || i.why === 'os';
  put(W.cfgb, `${I_CFG}<span class="ue-pt">${esc(t ? label(t, config) : 'No configuration')}</span>${t ? '<span class="cv">▾</span>' : ''}`);
  W.cfgb.title = t ? `Target: ${t.name}, ${label(t, config)}\nWhat a build makes, for Win64. Click to choose another target or configuration.` : 'Target and configuration\nNone to build yet.';
  W.cfgb.disabled = !ok;
  const g = guarded(), lc = lcOn();
  put(W.go, `${run ? I_STOP : g ? I_AGAIN : lc ? I_BOLT : I_PLAY}<span>${run ? 'Cancel' : g ? 'Restart and build' : lc ? 'Hot Reload' : 'Build'}</span>`);
  W.go.title = run ? (st.run?.action === 'livecoding' ? 'Cancel\nStops following this Hot Reload compile. Unreal has no way to cancel it from outside.' : '') : g ? `Restart and build\nSaves, closes Unreal Editor, builds, and opens it again. Live Coding is off for this change: ${st.ed.guard[0].path} changed outside a function body.` : lc ? 'Hot Reload\nPatches the open Unreal Editor with your changes using Live Coding.' : `Build\nBuilds ${t?.name || 'the project'}, ${label(t, config)}.`;
  W.go.dataset.tipKeys = run ? '' : `${UEKEY}:${g ? 'restart and build' : lc ? 'Hot Reload' : 'build'}`;
  W.go.classList.toggle('stop', run);
  W.go.disabled = !ok;
  const edb = W.el.querySelector<HTMLButtonElement>('.ue-top [data-ue="editor"]')!;
  edb.disabled = !i?.engine || !i.path || ['bad-json', 'not-engine', 'unlisted'].includes(i.why as string);
  edb.classList.toggle('linked', !!st.ed.linked);
  edb.classList.toggle('open', !st.ed.linked && !!st.ed.open);
  edb.title = st.ed.linked ? 'Editor: linked\nUnreal Editor is open and linked to Amethyst. Hot Reload, play and stop work from here.' : st.ed.open ? "Editor: not linked\nUnreal Editor is open, but it wasn't opened from Amethyst, so Amethyst can't reach it.\n\nClose it and open it from here to link it." : pref('ue:link') ? 'Editor\nOpens the project in Unreal Editor, linked to Amethyst, so Hot Reload, play and stop work from here.' : 'Editor\nOpens the project in Unreal Editor.';
  const pb = W.el.querySelector<HTMLButtonElement>('.ue-top [data-ue="play"]')!;
  put(pb, `${st.ed.playing ? I_STOP : I_PLAY}<span>${st.ed.playing ? 'Stop' : 'Play'}</span>`);
  pb.classList.toggle('on', st.ed.playing);
  pb.setAttribute('aria-disabled', String(!st.ed.linked));
  pb.title = st.ed.playing ? '' : st.ed.linked ? 'Play\nPlays the project in Unreal Editor (Play In Editor).' : st.ed.open ? "Play\nNot possible now. Amethyst can't reach this Unreal Editor: it wasn't opened from Amethyst." : 'Play\nNot possible now. Open the editor from Amethyst first, with the Editor button.';
  const nt = noteNow();
  W.note.hidden = !nt;
  put(W.note, nt ? `<i>!</i><div><b>${esc(nt.title)}</b>${nt.text ? `<p>${esc(nt.text)}</p>` : ''}${nt.btns ? `<div class="row">${nt.btns.map(([k, l, c]) => `<button${c ? ` class="${c}"` : ''} data-uesay="${k}">${esc(l)}</button>`).join('')}</div>` : ''}</div>` : '');
  const n = countOf('error'), wn = countOf('warning'), f = footNow();
  W.foot.className = 'ue-foot' + (f.cls ? ` ${f.cls}` : '');
  put(W.foot.querySelector('.ue-fs')!, `<i>${f.mark}</i><span>${esc(f.word)}</span>`);
  const fc = (sel: string, k: number, mark: string, cls: string) => {
    const b = W!.foot.querySelector<HTMLElement>(sel)!;
    b.textContent = `${mark} ${k}`;
    b.className = `ue-fc ${sel.slice(1)}${!f.counts ? ' no' : k ? ` ${cls}` : ''}`;
  };
  fc('.ue-fe', n, '✕', 'e');
  fc('.ue-fw', wn, '▲', 'w');
  W.foot.querySelector('.ue-ft')!.textContent = f.time;
  W.foot.querySelector('.ue-fwhat')!.textContent = f.what;
  const p = st.run?.state === 'running' ? progress() : null;
  W.foot.querySelector<HTMLElement>('.ue-pbar')!.style.width = p && p.of ? `${Math.min(100, (100 * p.n) / p.of)}%` : '0';
  W.el.querySelector('.ue-pdot')!.className = 'ue-pdot' + (n ? ' e' : wn ? ' w' : '');
  paintTabs();
}
