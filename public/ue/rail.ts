import { copyHook, ICONS, isBig, keepMenu, keyChip, menuHead, registerMenuIcon, rowIcons, setBig, topRow } from '../base/controls.ts';
import { registerTopGroup, topBarMenu } from '../app/topbar.ts';
import { S } from '../base/model.ts';
import { page } from '../base/page.ts';
import { pref, PREFS, setPref } from '../base/prefs.ts';
import { esc } from '../base/text.ts';
import { $, store } from '../base/util.ts';
import { paintBtn } from '../base/railbtn.ts';
import { upFirst, plural } from '../base/words.ts';
import { UE_CONFIGS } from './configs.ts';
import { acts, cfg, choose, clickOpens, clock, countOf, guarded, host, I_AGAIN, I_BOLT, I_CFG, I_EXT, I_FILES, I_MORE, I_PLAY, I_STOP, I_WIN, label, lcOn, live, lookAgain, st, UE_ICON, UEKEY, UEWINKEY } from './uestate.ts';
import { pickUproject, showWindow, winShown } from './window.ts';

function buttonTip() {
  const i = st.info, r = st.run;
  if (!i) return st.err ? `Unreal build\n${st.err}` : 'Unreal build\nLooking for the project.';
  if (i.why === 'none') return 'Choose an Unreal project\nNone is found here. Click to pick one, in this project or in any other folder.';
  if (i.why === 'pick') return 'Choose an Unreal project\nThere is more than one here. Click to pick the one to build and open.';
  if (i.why === 'os') return 'Unreal build\nUnreal builds work on Windows only for now.';
  if (i.why === 'bad-json') return "Unreal build\nThe .uproject can't be read. Click to see why.";
  if (i.why === 'no-engine') return `Unreal build\nEngine ${i.assoc || '?'} is not found. Click to choose its folder.`;
  if (i.why === 'not-engine') return 'Unreal build\nThe chosen engine folder has no Build.bat. Click to fix it.';
  if (i.why === 'unlisted') return "Unreal build\nAmethyst doesn't know the chosen engine. Click to choose its folder.";
  if (i.why === 'no-targets') return 'Unreal build\nThis project has no C++ targets.';
  if (r?.state === 'running') return `${r.action === 'livecoding' ? 'Live Coding' : r.action === 'restart' ? 'Restarting the editor' : 'Building'}: ${clock(Date.now() - r.started)}\nClick to show the build window.`;
  if (r?.state === 'waiting') return 'Waiting\nAnother build runs first. Click to show the build window.';
  if (r?.state === 'failed' && !winShown()) return `${r.action === 'livecoding' ? 'Live Coding' : 'Build'} failed\n${plural(countOf('error'), 'error')}. Click to see the problems.`;
  const { t, config } = cfg();
  if (guarded()) return `Live Coding is off\n${st.ed.guard[0].path} changed outside a function body. Click to see it and restart the editor.`;
  if (lcOn()) return `Live Coding: ${i.name}\nPatches the open editor.`;
  if (clickOpens()) return `Build ${i.name}, then open the editor\nBuilds the Editor target, then opens Unreal Editor when it succeeds.\n\nRight-click for the other builds and options.`;
  return `Build ${i.name}\nBuilds the ${label(t, config)} target.\n\nRight-click for the other builds and options.`;
}

export function paintButton() {
  if (!$('#btn-ue') || !host.hasRail) return;
  const no = !pref('ue:on') || !S.pid, winOff = no || !pref('ue:winbtn'), off = no || !pref('ue:btn');
  paintBtn('btn-uewin', 'off', (b) => b.classList.toggle('off', winOff));
  const i = st.info, r = st.run, why = i?.why;
  const { t, config } = cfg();
  const cls = !i ? '' : why === 'none' || why === 'os' ? 'none' : why && why !== 'no-targets' ? 'warn' : live(r) ? 'run' : r?.state === 'ok' ? 'ok' : r?.state === 'failed' ? 'fail' : r?.state === 'cancelled' ? 'stop' : '';
  const cf = !i ? '…' : why === 'os' ? 'not Unreal' : why === 'none' || why === 'pick' ? 'choose' : why && why !== 'no-targets' ? 'set up' : why ? 'no C++' : guarded() ? 'Restart' : lcOn() ? 'Live' : label(t, config, true);
  const stHtml = live(r) ? `<i class="ue-ring"></i><span class="ue-tm">${clock(Date.now() - r!.started)}</span>` : cls === 'ok' ? '✓' : cls === 'fail' ? `✕ ${countOf('error')}` : cls === 'stop' ? '✕' : cls === 'warn' ? '!' : '';
  const ed = `<span class="ue-ed" title="${esc(edTip())}">${I_EXT}${st.ed.open ? '<i class="ue-edot"></i>' : ''}</span>`;
  const html = `${UE_ICON}<span class="ue-cf">${cfHtml(cf)}</span><span class="ue-st">${stHtml}</span>${ed}`;
  const keys = i && !i.why ? `${UEKEY}:${live(r) ? 'show the build window' : lcOn() ? 'patch' : 'build'}` : '';
  paintBtn('btn-ue', 'look', (b) => {
    b.classList.toggle('off', off);
    b.className = b.className.replace(/\bue-\w+\b/g, '').trim() + (cls ? ` ue-${cls}` : '');
    if (b.dataset.html !== html) {
      b.innerHTML = html;
      b.dataset.html = html;
    }
    b.setAttribute('aria-label', `Unreal build, ${cf}`);
    if (keys) b.dataset.tipKeys = keys;
    else delete b.dataset.tipKeys;
    if (b.matches(':hover')) b.title = buttonTip();
  });
}
const chooseLater = (b: Element) => {
  const r = b.getBoundingClientRect();
  setTimeout(() => pickUproject(r));
};
export const ueTip = () => buttonTip();
const cfHtml = (cf: string) => {
  const m = cf.match(/^(.+?)( (?:Editor|Client|Server|Program))$/);
  return m ? `${esc(m[1])}<span class="ue-ty">${esc(m[2])}</span>` : esc(cf);
};
function edTip() {
  if (st.ed.open) return 'Open the editor\nUnreal Editor is open: this brings it up.';
  const t = st.info?.targets?.find((x) => x.type === 'Editor');
  return `Build, then open the editor\nBuilds ${t?.name || 'the Editor target'} and opens Unreal Editor when it succeeds.`;
}

const I_CLEAN = '<svg class="ic" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M8 6V4.5h4V6M6 6l.7 9.5h6.6L14 6"/></svg>';
const ACT_ROWS: Record<string, [string, string, string]> = {
  build: [I_PLAY, 'build', 'Builds the configuration ticked below.'],
  rebuild: [I_AGAIN, 'rebuild', 'Cleans, then builds everything again.'],
  clean: [I_CLEAN, 'clean', 'Deletes what the last build made.'],
  generate: [I_FILES, 'make project files', 'Makes the project files again (the .sln), for Visual Studio or Rider.'],
};
export function ueMenu(e: MouseEvent) {
  e.preventDefault();
  const i = st.info, ok = i && !i.why, run = live(st.run), { t, config } = cfg();
  const mi = (attrs: string, ic: string, text: string, tip: string, key = '', off = false) => `<button class="mi" ${attrs}${off ? ' disabled' : ''} title="${esc(`${upFirst(text)}
${tip}`)}"><i class="tb-ic">${ic}</i><span class="mi-n">${esc(text)}</span>${key}</button>`;
  const groups: string[] = [];
  let cfgs = '';
  if (ok) {
    for (const x of i.targets) for (const c of (UE_CONFIGS as Record<string, string[]>)[x.type]) cfgs += topRow(x.name === t?.name && c === config, `data-uecfg="${esc(x.name)}|${c}" title="${esc(`${label(x, c)}
Builds ${x.name} as ${label(x, c)}.`)}"`, I_CFG, esc(label(x, c)));
    if (run) groups.push(mi('data-ueact="cancel"', I_STOP, st.run?.action === 'livecoding' ? 'stop following Live Coding' : 'cancel the build', st.run?.action === 'livecoding' ? 'Amethyst stops following this Live Coding compile. Unreal has no way to cancel it from outside.' : 'Stops the build that is running.'));
    else {
      groups.push(Object.entries(ACT_ROWS).map(([a, [ic, text, tip]]) => mi(`data-ueact="${a}"`, ic, text, tip, a === 'build' ? keyChip(UEKEY) : '')).join(''));
      if (st.ed.linked) groups.push(mi('data-ueact="live"', I_BOLT, 'Hot Reload the open editor', guarded() ? 'A change needs a restart first: this shows why.' : 'Live Coding: builds your change and patches it into the editor while it runs.') + (guarded() ? mi('data-ueact="restart"', I_AGAIN, 'restart and build', 'Saves, closes the editor, builds and opens it again.') : ''));
    }
    if (st.ed.linked) groups.push(mi('data-ueact="play"', st.ed.playing ? I_STOP : I_PLAY, st.ed.playing ? 'stop playing' : 'play in the editor', st.ed.playing ? 'Stops playing in the open editor.' : 'Starts playing in the open editor.'));
  }
  if (ok && acts.create && pref('ue:new')) groups.push(mi('data-uenew="class"', ICONS.ueClass, 'new class…', `Adds a C++ class to ${i.name}.`, keyChip('ueNewClass')) + mi('data-uenew="module"', ICONS.ueModule, 'new module…', 'Adds a C++ module.', keyChip('ueNewModule')) + mi('data-uenew="plugin"', ICONS.uePlugin, 'new plugin…', 'Adds a plugin.', keyChip('ueNewPlugin')));
  if (ok && pref('debug:on')) groups.push(mi('data-ueact="debug"', ICONS.bug, 'debug the editor', st.ed.open ? 'Attaches the debugger to the open editor.' : 'Starts the editor under the debugger.'));
  groups.push(mi('data-ueact="window"', I_WIN, 'show the build window', 'The build’s output, problems and logs.', keyChip(UEWINKEY)) + (i?.engine ? mi('data-ueact="editor"', I_EXT, 'open the editor', 'Opens the project in the Unreal Editor.', '', !i.path) : ''));
  const ce = !!pref('ue:clickeditor');
  const ref = copyHook.ref(), bigId = ref === 'btn:ue' || ref.startsWith('btn:ue~') ? ref : 'btn:ue';
  const opt = (k: string, on: boolean, attrs: string, ic: string, more = '') => topRow(on, `${attrs} title="${esc(`${PREFS[k].label}\n${PREFS[k].on}${more}`)}"`, ic, esc(PREFS[k].label));
  const opts = opt('ue:big', isBig(bigId), 'data-ueopt="big"', UE_ICON, ' Applies to this button only.') +
    opt('ue:clickeditor', ce, `data-ueopt="click" data-v="${ce ? 0 : 1}"`, I_EXT) +
    opt('ue:edlog', !!pref('ue:edlog'), 'data-ueopt="edlog"', I_WIN);
  topBarMenu(e.clientX, e.clientY, { tray: 'ue', head: menuHead(UE_ICON, 'Unreal build'), acts: groups.join('<div class="sep"></div>'), opts, pick: cfgs ? ['configuration', cfgs] : undefined, onPick: (b) => {
    const d = b.dataset;
    if (d.ueopt === 'big') return setBig(bigId, !isBig(bigId));
    if (d.ueopt === 'click') return setPref('ue:clickeditor', d.v === '1');
    if (d.ueopt === 'edlog') return setPref('ue:edlog', !pref('ue:edlog'));
    if (d.uecfg) {
      const [target, c] = d.uecfg.split('|');
      return choose({ target, config: c });
    }
    if (d.uenew) return acts.create?.(d.uenew);
    if (d.ueact === 'window') return showWindow();
    if (d.ueact === 'uproject') return chooseLater(b);
    if (d.ueact === 'debug') return page.debug('editor');
    if (d.ueact === 'editor') return acts.openEditor();
    if (d.ueact === 'cancel') return acts.cancel();
    if (d.ueact === 'live') return guarded() ? (store.set('ue:guardoff', ''), showWindow('out')) : acts.liveCoding();
    if (d.ueact === 'restart') return acts.restartBuild();
    if (d.ueact === 'play') return acts.playStop();
    if (d.ueact) acts.act(d.ueact);
  } });
  keepMenu(() => ueMenu(e));
}

registerMenuIcon('ue', () => I_WIN);
rowIcons({ 'ue:btn': () => UE_ICON, 'ue:winbtn': () => I_WIN, 'ue:off:editor': () => I_EXT, 'ue:off:play': () => I_PLAY, 'ue:off:more': () => I_MORE, 'ue:off:refresh': () => I_AGAIN, 'ue:off:asfile': () => ICONS.tab });
if (host.hasRail) {
  registerTopGroup('ue', {
    acts: () => (S.pid ? `<button class="mi" data-tbact="ue" data-ue="again">look for Unreal again</button><button class="mi" data-tbact="ue" data-ue="uproject">choose Unreal project…</button>` : ''),
    onAct: (b) => (b.dataset.ue === 'uproject' ? chooseLater(b) : lookAgain()),
  });
}
export const ueBtnPic = () => `${UE_ICON}<span class="ue-cf">…</span><span class="ue-st"></span>`;
export const ueWinTip = () => "Build window\nThe Unreal build's output, problems and logs, in a window of its own.";
