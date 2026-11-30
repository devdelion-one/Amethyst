import { keepMenu, popMenu } from '../base/controls.ts';
import { pref } from '../base/prefs.ts';
import { esc } from '../base/text.ts';
import { baseName, showErr, store } from '../base/util.ts';
import { call, countOf, ELOG_KEEP, hooks, I_FILT, st, W, where, whyLine } from './uestate.ts';
import type { Problem, Row } from './uestate.ts';

export const below = (b: Element) => b.getBoundingClientRect();
const isPath = (f: string | null | undefined) => /^([a-z]:[\\/]|\/)/i.test(f || '');
const lineEl = (text: string, n: number) => {
  const d = document.createElement('div');
  d.className = 'ul';
  d.dataset.n = n as unknown as string;
  d.textContent = text;
  return d;
};
export function markLine(p: Problem) {
  const el = W?.lines.children[p.n - st.first] as HTMLElement | undefined;
  if (!el || el.dataset.p) return;
  el.dataset.p = '1';
  el.classList.add(p.sev === 'error' ? 'e' : 'w');
  const mk = document.createElement('i');
  mk.className = 'ue-mk';
  mk.textContent = p.sev === 'error' ? '✕' : '▲';
  if (!p.file || !isPath(p.file) || !p.text || !el.textContent!.includes(p.file)) return el.prepend(mk);
  const a = document.createElement('a');
  a.className = 'ue-at';
  a.dataset.at = `${p.file}|${p.line}`;
  a.dataset.tipMono = '';
  a.textContent = (baseName(p.file) || p.file) + (p.line ? `:${p.line}` : '');
  const parts: (Node | string)[] = [mk, a];
  if (p.code) {
    const c = document.createElement('span');
    c.className = 'ue-cd';
    c.textContent = p.code;
    parts.push(c);
  }
  el.replaceChildren(...parts, p.text);
}
export function drawLines(lines: string[], from: number) {
  if (!W) return;
  const f = document.createDocumentFragment();
  lines.forEach((t, k) => f.append(lineEl(t, from + k)));
  W.lines.append(f);
  const extra = W.lines.children.length - 50000;
  if (extra > 0) {
    for (let k = 0; k < extra; k++) W.lines.firstChild!.remove();
    st.lines.splice(0, extra);
    st.first += extra;
  }
  W.tail?.kick();
}
export function drawAll() {
  if (!W) return;
  W.lines.replaceChildren();
  W.skip.hidden = !st.first;
  W.skip.textContent = st.first ? `(${st.first} earlier lines not shown)` : '';
  drawLines(st.lines, st.first);
  for (const p of st.problems) markLine(p);
  W.tail?.follow();
  drawProblems();
}

let probTimer = 0;
export const drawProblemsSoon = () => (probTimer ||= requestAnimationFrame(() => ((probTimer = 0), drawProblems())));
export function drawProblems() {
  if (!W) return;
  const pf = ['error', 'warning'].includes(store.get('ue:pf')) ? store.get('ue:pf') : 'all';
  const ec = countOf('error'), wc = countOf('warning');
  for (const b of W.el.querySelectorAll<HTMLElement>('[data-uepf]')) {
    const k = b.dataset.uepf!;
    b.classList.toggle('off', pf !== 'all' && pf !== k);
    b.classList.toggle('on', pf === k);
    b.setAttribute('aria-pressed', String(pf === 'all' || pf === k));
    b.querySelector('span')!.textContent = k === 'error' ? `${ec} ${ec === 1 ? 'Error' : 'Errors'}` : `${wc} ${wc === 1 ? 'Warning' : 'Warnings'}`;
  }
  const list = st.problems.filter((p) => pf === 'all' || p.sev === pf);
  const by = new Map<string, Problem[]>();
  for (const p of list) {
    const k = isPath(p.file) ? p.file : '';
    if (!by.has(k)) by.set(k, []);
    by.get(k)!.push(p);
  }
  const row = (p: Problem) => `<div class="ue-prow ${p.sev}" ${p.file && isPath(p.file) ? `data-at="${esc(p.file)}|${p.line}"` : ''}><span class="ue-sev">${p.sev === 'error' ? '✕' : '▲'}</span><span class="ue-ln">${p.line ? `${p.line}${p.col ? ':' + p.col : ''}` : ''}</span><span class="ue-code">${esc(p.code)}</span><span class="ue-txt">${esc(p.text)}</span>${pref('ue:ask') && p.text ? `<button class="ue-ask" data-ueask="${st.problems.indexOf(p)}" title="Ask the agent&#10;Puts this ${p.sev === 'error' ? 'error' : 'warning'} into the chat you used last in this project, or a new one, to ask the agent to fix it.">Ask agent</button>` : '<span></span>'}</div>`;
  const keys = [...by.keys()].sort((a, b) => ((!a) as unknown as number) - ((!b) as unknown as number) || a.localeCompare(b));
  const groups = keys.map((k) => `<div class="ue-pfile" ${k ? `title="${esc(k)}" data-tip-mono data-tip-cut=".dim"` : ''}><b>${esc(k ? baseName(k) : 'no file')}</b><span class="dim">${esc(k ? k.split(/[\\/]/).slice(0, -1).join('\\') : '')}</span><span class="ue-c">${by.get(k)!.length}</span></div>${by.get(k)!.map(row).join('')}`).join('');
  W.plist.innerHTML = (groups || `<div class="empty">${st.run ? (pf === 'all' ? 'No errors or warnings.' : `No ${pf}s.`) : 'Nothing built yet.'}</div>`);
}

export async function readLog(which: string, again = false) {
  if (!W || !st.key) return;
  const pane = W.el.querySelector<HTMLElement>(`[data-pane="${which}"]`)!;
  if (W.logs[which] && !again) return;
  pane.querySelector('.ue-ltext')!.textContent = 'reading…';
  try {
    const r = await call('POST', '/api/ue/log', { which, uproject: st.choice.uproject, engine: st.choice.engine });
    W.logs[which] = r;
    const fb = pane.querySelector<HTMLElement>('.ue-lfile')!;
    fb.querySelector('.ue-lfname')!.textContent = r.path ? baseName(r.path) || r.path : 'Log.txt';
    fb.title = r.path ? `Open as file\n${r.path}` : 'Open as file\nOpens the log as a file tab in the Editor.';
    const txt = pane.querySelector('.ue-ltext')!;
    txt.textContent = r.missing ? `No log yet at ${r.path}.` : r.why ? whyLine() : (r.cut ? '(the start is cut: only the last 2 MB)\n' : '') + r.text;
    pane.scrollTop = pane.scrollHeight;
  } catch (e) {
    pane.querySelector('.ue-ltext')!.textContent = (e as Error).message;
  }
}

const ELOG_SHOW = 3000;
const LV_RANK: Record<string, number> = { Fatal: 4, Error: 3, Warning: 2 };
export const logf = (): { v: string; off: string[] } => {
  const f = store.get('ue:logf', null);
  return { v: ['all', 'warn', 'err'].includes(f?.v) ? f.v : 'all', off: Array.isArray(f?.off) ? f.off : [] };
};
function passes(r: Row, f = logf()) {
  const min = f.v === 'err' ? 3 : f.v === 'warn' ? 2 : 0;
  return (LV_RANK[r.v] || 0) >= min && !f.off.includes(r.c || '—');
}
function rowEl(r: Row) {
  const d = document.createElement('div');
  d.className = `ue-lr${LV_RANK[r.v] >= 3 ? ' e' : r.v === 'Warning' ? ' w' : r.v === 'Verbose' || r.v === 'VeryVerbose' ? ' v' : ''}`;
  const t = document.createElement('span'), c = document.createElement('span'), x = document.createElement('span');
  t.className = 'ue-lt';
  t.textContent = r.t;
  c.className = 'ue-lc';
  c.textContent = r.c;
  c.title = r.c;
  c.dataset.tipCut = '';
  x.className = 'ue-lx';
  x.textContent = (r.v === 'Log' || r.v === 'Display' ? '' : r.v + ': ') + r.x;
  d.append(t, c, x);
  return d;
}
const elogPane = () => W?.el.querySelector<HTMLElement>('[data-pane="editor"]') || null;
export function paintElogBar() {
  const pane = elogPane();
  if (!pane) return;
  const f = logf(), cats = new Set(st.elog.map((r) => r.c || '—'));
  for (const b of pane.querySelectorAll<HTMLElement>('[data-uelv]')) {
    const lv = b.dataset.uelv!;
    b.classList.toggle('on', f.v === lv);
    b.classList.toggle('off', f.v === 'err' && lv === 'warn');
    b.setAttribute('aria-pressed', String(f.v === lv));
  }
  const hid = f.off.filter((c) => cats.has(c)).length;
  pane.querySelector('.ue-lcat > span')!.textContent = `Categories ${cats.size - hid}/${cats.size} ▾`;
  const fb = pane.querySelector<HTMLElement>('.ue-lfile')!;
  fb.querySelector('.ue-lfname')!.textContent = st.elogPath ? baseName(st.elogPath) || st.elogPath : 'Editor.log';
  fb.title = st.elogPath ? `Open as file\n${st.elogPath}` : 'Open as file\nOpens the log as a file tab in the Editor.';
}
export function drawElog() {
  const pane = elogPane();
  if (!pane) return;
  const list = st.elog.filter((r) => passes(r)), shown = list.slice(-ELOG_SHOW), f = document.createDocumentFragment();
  for (const r of shown) f.append(rowEl(r));
  const box = pane.querySelector<HTMLElement>('.ue-lrows')!, skip = pane.querySelector<HTMLElement>('.ue-lskip')!;
  box.replaceChildren(f);
  if (!shown.length) box.innerHTML = `<div class="empty">${st.elog.length ? 'No lines match the filter.' : st.elogPath ? 'No editor log yet: it starts when Unreal Editor opens this project.' : 'Unreal Editor’s log shows here while it runs.'}</div>`;
  skip.hidden = list.length <= ELOG_SHOW;
  skip.textContent = `(${list.length - ELOG_SHOW} earlier lines not shown: open as a file tab to read them)`;
  paintElogBar();
  W?.etail?.kick();
}
export function addElog(rows: Row[]) {
  const pane = elogPane();
  if (!pane) return;
  const box = pane.querySelector<HTMLElement>('.ue-lrows')!, f = document.createDocumentFragment();
  const add = rows.filter((r) => passes(r));
  if (add.length && box.querySelector('.empty')) box.replaceChildren();
  for (const r of add) f.append(rowEl(r));
  box.append(f);
  for (let k = box.children.length - ELOG_SHOW; k > 0; k--) box.firstElementChild!.remove();
  paintElogBar();
  W?.etail?.kick();
}
export async function refreshElog() {
  try {
    const r = await call('POST', '/api/ue/log', { which: 'editor', rows: true, lines: ELOG_KEEP, ...where() });
    st.elog = r.rows || [];
    if (r.path) st.elogPath = r.path;
  } catch (e) {
    showErr(e);
  }
  drawElog();
}
export function catMenu(b: Element) {
  const f = logf(), n = new Map<string, number>();
  for (const r of st.elog) n.set(r.c || '—', (n.get(r.c || '—') || 0) + 1);
  const cats = [...n.keys()].sort((a, b) => a.localeCompare(b));
  let html = `<div class="mh"><i class="mh-ic">${I_FILT}</i><span class="mh-n">Categories</span><span class="ue-cat-acts"><button data-uecat="*">All</button><button data-uecat="!">None</button></span></div>`;
  html += cats.map((c) => `<button class="mi pick chk${f.off.includes(c) ? '' : ' on'}" data-uecat="${esc(c)}"><span class="mi-n">${esc(c)}</span><span class="d">${n.get(c)}</span></button>`).join('') || '<div class="ml">None yet</div>';
  const r = below(b);
  popMenu(r.left, r.bottom + 2, html, (m) => {
    const c = m.dataset.uecat!, now = logf();
    const off = c === '*' ? [] : c === '!' ? cats : now.off.includes(c) ? now.off.filter((x) => x !== c) : [...now.off, c];
    store.set('ue:logf', { ...now, off });
    drawElog();
    if (c === '*' || c === '!') catMenu(b);
  });
  keepMenu(() => catMenu(b));
}

Object.assign(hooks, { all: drawAll, lines: drawLines, mark: markLine, problemsSoon: drawProblemsSoon, elog: drawElog, addElog });
