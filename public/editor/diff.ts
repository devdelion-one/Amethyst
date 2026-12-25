import { ask } from '../base/dialog.ts';
import { barMenu } from '../base/controls.ts';
import { esc } from '../base/text.ts';
import type { DiffNotes, DiffParts, FileDiff } from '../base/types.ts';
import { lineDiff, type Op } from '../base/linediff.ts';
import { baseName, store } from '../base/util.ts';

type Span = [number, number];
type Tok = { from: number; to: number; cls: string };
type Row = { same?: boolean; ln: number | null; rn: number | null; l: string | null; r: string | null; lhl?: Span[]; rhl?: Span[] };
type DiffMode = 'split' | 'unified';

barMenu('.df-head', '');

const CTX = 3;
const FOLD = 8;

const EXT_LANG: Record<string, string> = {
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', mts: 'js', cts: 'js', tsx: 'js',
  c: 'c', h: 'c', cc: 'c', cpp: 'c', cxx: 'c', hpp: 'c', hh: 'c', inl: 'c', cs: 'c', java: 'c', go: 'c', rs: 'c', kt: 'c', kts: 'c', swift: 'c', php: 'c',
  py: 'py', rb: 'py',
  sh: 'sh', bash: 'sh', zsh: 'sh', ps1: 'sh', psm1: 'sh',
  yaml: 'yaml', yml: 'yaml', toml: 'yaml', ini: 'yaml',
  json: 'json', jsonc: 'json', uproject: 'json', uplugin: 'json',
  css: 'css', scss: 'css', less: 'css',
  html: 'html', htm: 'html', xml: 'html', svg: 'html', vue: 'html', svelte: 'html',
  sql: 'sql',
};

const KW: Record<string, Set<string>> = {
  js: new Set('break case catch class const continue debugger default delete do else enum export extends finally for from function get if implements import in instanceof interface let new of package private protected public readonly return set static super switch this throw try type typeof var void while with yield async await as declare namespace abstract override satisfies keyof infer'.split(' ')),
  c: new Set('auto break case catch class const constexpr continue default delete do else enum explicit export extern final fn for friend func go goto if impl import in inline interface let match mod mut namespace new noexcept operator override package private protected pub public return self sizeof static struct super switch template this throw trait try type typedef typename union unsafe use using virtual volatile where while async await defer range select chan map'.split(' ')),
  py: new Set('and as assert async await break class continue def del elif else except finally for from global if import in is lambda match case nonlocal not or pass raise return try while with yield'.split(' ')),
  sh: new Set('if then else elif fi for in do done while until case esac function return local export readonly unset shift exit break continue param foreach switch try catch finally throw'.split(' ')),
  sql: new Set('select from where insert into values update set delete create table alter drop index join left right inner outer on as and or not null is in like order by group having limit offset union all distinct case when then else end primary key foreign references constraint default exists begin commit rollback'.split(' ')),
};
const TYPES = new Set('string number boolean symbol bigint unknown never any object void int long short char float double bool unsigned signed size_t int8 int16 int32 int64 uint8 uint16 uint32 uint64 i8 i16 i32 i64 u8 u16 u32 u64 f32 f64 usize isize str Vec Option Result Promise Map Set Array Record HTMLElement Element'.split(' '));
const LITS = new Set('true false null undefined NaN Infinity nullptr NULL True False None nil'.split(' '));

export function diffLangOf(path: string): string {
  const name = baseName(path);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? EXT_LANG[name.slice(dot + 1).toLowerCase()] || '' : '';
}

function syntaxTokens(line: string, lang: string): Tok[] {
  if (!lang || !line) return [];
  const toks: Tok[] = [];
  if (lang === 'html') {
    const re = /<!--[\s\S]*?(?:-->|$)|<\/?([A-Za-z][\w:-]*)|"[^"]*"|'[^']*'/g;
    for (let m; (m = re.exec(line)); ) {
      if (m[0].startsWith('<!--')) toks.push({ from: m.index, to: m.index + m[0].length, cls: 'cmt' });
      else if (m[1]) toks.push({ from: m.index, to: m.index + m[0].length, cls: 'typ' });
      else toks.push({ from: m.index, to: m.index + m[0].length, cls: 'str' });
    }
    return toks;
  }
  if (lang === 'css') {
    const re = /\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|@[a-z-]+|--[\w-]+|#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|s|ms|deg|ch|fr)?\b|([a-z-]+)(?=\s*:)/g;
    for (let m; (m = re.exec(line)); ) {
      const s = m[0];
      const cls = s.startsWith('/*') ? 'cmt' : s[0] === '"' || s[0] === "'" ? 'str' : s[0] === '@' ? 'pre' : s.startsWith('--') || m[1] ? 'fn' : 'num';
      toks.push({ from: m.index, to: m.index + s.length, cls });
    }
    return toks;
  }
  if (lang === 'json') {
    const re = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\])*"(?=\s*:)|"(?:\\.|[^"\\])*"|\b(?:true|false|null)\b|-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/g;
    for (let m; (m = re.exec(line)); ) {
      const s = m[0];
      const cls = s.startsWith('/') ? 'cmt' : s[0] === '"' ? (line.slice(m.index + s.length).match(/^\s*:/) ? 'fn' : 'str') : 'num';
      toks.push({ from: m.index, to: m.index + s.length, cls });
    }
    return toks;
  }
  if (lang === 'yaml') {
    const re = /#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|^\s*([\w.-]+)(?=\s*[:=])|\b(?:true|false|null|yes|no)\b|\b\d+(?:\.\d+)?\b/g;
    for (let m; (m = re.exec(line)); ) {
      const s = m[0];
      if (m[1]) {
        const at = m.index + s.indexOf(m[1]);
        toks.push({ from: at, to: at + m[1].length, cls: 'fn' });
      } else {
        const cls = s[0] === '#' ? 'cmt' : s[0] === '"' || s[0] === "'" ? 'str' : 'num';
        toks.push({ from: m.index, to: m.index + s.length, cls });
      }
    }
    return toks;
  }
  const cmt = lang === 'py' || lang === 'sh' ? '#[^\\n]*' : lang === 'sql' ? '--[^\\n]*|\\/\\*[\\s\\S]*?(?:\\*\\/|$)' : '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?(?:\\*\\/|$)';
  const pre = lang === 'c' ? '^\\s*#\\s*[a-z]+|' : '';
  const re = new RegExp(`${pre}${cmt}|"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|\`(?:\\\\.|[^\`\\\\])*\`|\\b(?:0[xXbBoO][0-9a-fA-F_]+|\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\b|\\b[A-Za-z_$][\\w$]*\\b`, 'g');
  const kws = KW[lang];
  for (let m; (m = re.exec(line)); ) {
    const s = m[0], from = m.index, to = from + s.length;
    if (lang === 'c' && /^\s*#/.test(s)) {
      toks.push({ from, to, cls: 'pre' });
    } else if ((lang === 'py' || lang === 'sh') && s[0] === '#') {
      toks.push({ from, to, cls: 'cmt' });
    } else if (s.startsWith('//') || s.startsWith('/*') || (lang === 'sql' && s.startsWith('--'))) {
      toks.push({ from, to, cls: 'cmt' });
    } else if (s[0] === '"' || s[0] === "'" || s[0] === '`') {
      toks.push({ from, to, cls: 'str' });
    } else if (s[0] >= '0' && s[0] <= '9') {
      toks.push({ from, to, cls: 'num' });
    } else if (LITS.has(s)) {
      toks.push({ from, to, cls: 'num' });
    } else if (kws?.has(lang === 'sql' ? s.toLowerCase() : s)) {
      toks.push({ from, to, cls: 'kw' });
    } else if (TYPES.has(s) || (/^[A-Z][A-Za-z0-9_]*$/.test(s) && /[a-z]/.test(s))) {
      toks.push({ from, to, cls: 'typ' });
    } else if (line[to] === '(') {
      toks.push({ from, to, cls: 'fn' });
    }
  }
  return toks;
}

function tokenizeWords(s: string) {
  const out: { text: string; from: number; to: number }[] = [];
  const re = /[\w$]+|\s+|[^\w$\s]/g;
  for (let m; (m = re.exec(s)); ) out.push({ text: m[0], from: m.index, to: m.index + m[0].length });
  return out;
}

function mergeSpans(xs: Span[]): Span[] {
  const out: Span[] = [];
  for (const [f, t] of xs) {
    if (t <= f) continue;
    const prev = out[out.length - 1];
    if (prev && prev[1] === f) prev[1] = t;
    else out.push([f, t]);
  }
  return out;
}

export function intralineDiff(a: string, b: string): [Span[], Span[]] {
  if (a === b || !a || !b) return [[], []];
  const ta = tokenizeWords(a), tb = tokenizeWords(b);
  let p = 0;
  while (p < ta.length && p < tb.length && ta[p].text === tb[p].text) p++;
  let s = 0;
  while (s < ta.length - p && s < tb.length - p && ta[ta.length - 1 - s].text === tb[tb.length - 1 - s].text) s++;
  const A = ta.slice(p, ta.length - s), B = tb.slice(p, tb.length - s);
  if (!A.length && !B.length) return [[], []];
  let sameChars = 0;
  for (let i = 0; i < p; i++) sameChars += ta[i].text.length;
  for (let i = 0; i < s; i++) sameChars += ta[ta.length - 1 - i].text.length;
  const ra: Span[] = [], rb: Span[] = [];
  if (A.length * B.length <= 40000) {
    const n = A.length, m = B.length, w = m + 1;
    const L = new Uint16Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i * w + j] = A[i].text === B[j].text ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && A[i].text === B[j].text) {
        sameChars += A[i].text.length;
        i++;
        j++;
      } else if (i < n && (j >= m || L[(i + 1) * w + j] >= L[i * w + j + 1])) {
        ra.push([A[i].from, A[i].to]);
        i++;
      } else {
        rb.push([B[j].from, B[j].to]);
        j++;
      }
    }
  } else {
    if (A.length) ra.push([A[0].from, A[A.length - 1].to]);
    if (B.length) rb.push([B[0].from, B[B.length - 1].to]);
  }
  const maxLen = Math.max(a.length, b.length);
  if (maxLen > 0 && sameChars / maxLen < 0.25) return [[], []];
  return [mergeSpans(ra), mergeSpans(rb)];
}

function renderTokens(line: string, toks: Tok[], from: number, to: number) {
  let out = '', pos = from;
  for (const tk of toks) {
    if (tk.to <= from) continue;
    if (tk.from >= to) break;
    const a = Math.max(tk.from, from), b = Math.min(tk.to, to);
    if (a > pos) out += esc(line.slice(pos, a));
    out += `<span class="df-t-${tk.cls}">${esc(line.slice(a, b))}</span>`;
    pos = b;
  }
  if (pos < to) out += esc(line.slice(pos, to));
  return out;
}

export function renderDiffLine(line: string, lang: string, hl: Span[] = []): string {
  if (!line) return ' ';
  const toks = lang ? syntaxTokens(line, lang) : [];
  if (!hl.length) return renderTokens(line, toks, 0, line.length) || ' ';
  let out = '', pos = 0;
  for (const [a, b] of hl) {
    if (a > pos) out += renderTokens(line, toks, pos, a);
    out += `<mark class="df-hl">${renderTokens(line, toks, a, b)}</mark>`;
    pos = b;
  }
  if (pos < line.length) out += renderTokens(line, toks, pos, line.length);
  return out || ' ';
}

function rows(ops: Op[]) {
  const out: Row[] = [];
  let o = 0, n = 0;
  for (let k = 0; k < ops.length; ) {
    if (ops[k][0] === 'same') {
      out.push({ same: true, ln: ++o, rn: ++n, l: ops[k][1], r: ops[k][2] });
      k++;
      continue;
    }
    const dels: (string | null)[] = [], adds: (string | null)[] = [];
    for (; k < ops.length && ops[k][0] !== 'same'; k++) (ops[k][0] === 'del' ? dels : adds).push(ops[k][0] === 'del' ? ops[k][1] : ops[k][2]);
    for (let i = 0; i < Math.max(dels.length, adds.length); i++) {
      const l = dels[i] ?? null, r = adds[i] ?? null;
      const [lhl, rhl] = l != null && r != null ? intralineDiff(l, r) : [[], []];
      out.push({ ln: i < dels.length ? ++o : null, l, rn: i < adds.length ? ++n : null, r, lhl, rhl });
    }
  }
  return out;
}

const cell = (num: number | null, text: string | null, cls: string, side: string, lang: string, hl?: Span[]) => `<span class="df-n"${num ? ` data-side="${side}" data-line="${num}"` : ''}>${num ?? ''}</span><span class="df-t ${text == null ? 'none' : cls}">${text == null ? '' : renderDiffLine(text, lang, hl)}</span>`;

function splitLiner(lang: string, notes?: DiffNotes) {
  const at = (side: string, n: number | null) => (n ? (notes?.list || []).filter((x) => x.side === side && x.line === n).map((x) => `<div class="df-note">${x.html}</div>`).join('') : '');
  const one = (r: Row) => `<div class="df-row">${cell(r.ln, r.l, r.same ? '' : 'del', 'old', lang, r.lhl)}${cell(r.rn, r.r, r.same ? '' : 'add', 'new', lang, r.rhl)}</div>${at('old', r.same ? null : r.ln)}${at('new', r.rn)}`;
  return { same: one, run: (rs: Row[]) => rs.map(one).join('') };
}

function unifiedLiner(lang: string, notes?: DiffNotes) {
  const at = (side: string, n: number | null) => (n ? (notes?.list || []).filter((x) => x.side === side && x.line === n).map((x) => `<div class="df-note">${x.html}</div>`).join('') : '');
  const urow = (ln: number | null, rn: number | null, text: string, cls: string, hl?: Span[]) =>
    `<div class="df-row df-u"><span class="df-n"${ln ? ` data-side="old" data-line="${ln}"` : ''}>${ln ?? ''}</span><span class="df-n"${rn ? ` data-side="new" data-line="${rn}"` : ''}>${rn ?? ''}</span><span class="df-t ${cls}">${renderDiffLine(text, lang, hl)}</span></div>`;
  const same = (r: Row) => `${urow(r.ln, r.rn, r.r ?? '', '')}${at('new', r.rn)}`;
  const run = (rs: Row[]) => {
    let html = '';
    for (const r of rs) if (r.l != null) html += `${urow(r.ln, null, r.l, 'del', r.lhl)}${at('old', r.ln)}`;
    for (const r of rs) if (r.r != null) html += `${urow(null, r.rn, r.r, 'add', r.rhl)}${at('new', r.rn)}`;
    return html;
  };
  return { same, run };
}

function block(all: Row[], folds: Row[][], same: (r: Row) => string, runFn: (rs: Row[]) => string, before: (run: number) => string) {
  let html = '', run = 0;
  for (let i = 0; i < all.length; ) {
    let j = i;
    while (j < all.length && all[j].same) j++;
    const n = j - i, head = i === 0, tail = j === all.length;
    const keepA = head ? 0 : CTX, keepB = tail ? 0 : CTX;
    if (n > FOLD && n > keepA + keepB) {
      html += all.slice(i, i + keepA).map(same).join('');
      folds.push(all.slice(i + keepA, j - keepB));
      html += `<button class="df-fold" data-fold="${folds.length - 1}">⋯ ${n - keepA - keepB} unchanged lines</button>`;
      html += all.slice(j - keepB, j).map(same).join('');
    } else html += all.slice(i, j).map(same).join('');
    i = j;
    if (i < all.length) {
      const start = i;
      while (i < all.length && !all[i].same) i++;
      html += `<div class="df-hunk" data-hunk="${run}">${before(run)}${runFn(all.slice(start, i))}</div>`;
      run++;
    }
  }
  return html;
}

const TIPS = {
  on: 'Staged part\nThe next commit takes this part; the rest of the file waits.\n\nUncheck to take it out of the stage.',
  off: 'Stage this part\nThe next commit takes this part; the rest of the file waits.',
  half: 'Partly staged\nSome of these lines were staged from a terminal. Check to stage the whole part.',
};
function partBar(p: DiffParts | undefined) {
  if (!p || p.runs.length === 0) return () => '';
  return (run: number) => {
    const k = p.runs[run];
    if (k == null || p.runs.indexOf(k) !== run) return '';
    const s = p.list[k], half = s === 'part';
    return `<div class="df-part"><label class="df-pk" title="${esc(half ? TIPS.half : s ? TIPS.on : TIPS.off)}" data-tip-icon="check"><input type="checkbox" data-df-stage="${k}"${s === true ? ' checked' : ''}${half ? ' data-half' : ''}>commit this part</label><button class="df-pb" data-df-drop="${k}" title="Discard\nThese lines go back to the last commit.\n\nUndo is offered after.">discard…</button></div>`;
  };
}

export function createDiff(d: FileDiff, { openFile }: { openFile: (rel: string) => unknown }) {
  const el = document.createElement('div');
  let mode: DiffMode = store.text('diffView') === 'unified' ? 'unified' : 'split';
  el.className = `diff${mode === 'unified' ? ' unified' : ''}`;
  el.tabIndex = -1;
  const lang = diffLangOf(d.path);
  let folds: Row[][] = [], gen = d.parts?.gen() ?? 0, busy = false, hunkIdx = -1;
  const split = splitLiner(lang, d.notes);
  const unified = unifiedLiner(lang, d.notes);
  const active = () => (mode === 'unified' ? unified : split);
  el.innerHTML = `<header class="df-head"><b>${esc(baseName(d.path))}</b><span class="dim df-path">${esc(d.path)}</span>
    <span class="df-sum"></span><span class="grow"></span><span class="dim df-said"></span>
    <span class="df-nav" hidden><button type="button" class="outline df-hb" data-df-hunk="-1" title="Previous hunk&#10;Jumps to the previous changed block." aria-label="previous hunk">↑</button><span class="df-hc dim"></span><button type="button" class="outline df-hb" data-df-hunk="1" title="Next hunk&#10;Jumps to the next changed block." aria-label="next hunk">↓</button></span>
    <span class="df-seg" role="group" aria-label="diff layout"><button type="button" class="df-mode" data-df-mode="split" aria-pressed="${mode === 'split'}" title="Split view&#10;Shows before and after side by side.">Split</button><button type="button" class="df-mode" data-df-mode="unified" aria-pressed="${mode === 'unified'}" title="Unified view&#10;Shows changes inline in a single column.">Unified</button></span>
    <button class="outline df-undo" data-df-undo hidden>undo</button>
    ${d.rel ? `<button class="outline" data-df-open>open the file</button>` : ''}</header>
    <div class="df-cols"${mode === 'unified' ? ' hidden' : ''}><span>${!d.oldText ? 'new file' : 'before'}</span><span>after</span></div>${d.notes?.hint ? `<p class="dim df-hint">${esc(d.notes.hint)}</p>` : ''}
    <div class="df-body"></div>`;
  const body = el.querySelector<HTMLElement>('.df-body')!, said = el.querySelector<HTMLElement>('.df-said')!, undo = el.querySelector<HTMLButtonElement>('.df-undo')!;
  const cols = el.querySelector<HTMLElement>('.df-cols')!, nav = el.querySelector<HTMLElement>('.df-nav')!, hc = el.querySelector<HTMLElement>('.df-hc')!;
  function syncNav() {
    const hunks = body.querySelectorAll<HTMLElement>('.df-hunk');
    nav.hidden = hunks.length === 0;
    if (hunkIdx >= hunks.length) hunkIdx = -1;
    hunks.forEach((h, i) => h.classList.toggle('now', i === hunkIdx));
    hc.textContent = hunks.length ? (hunkIdx >= 0 ? `${hunkIdx + 1}/${hunks.length}` : `${hunks.length}`) : '';
  }
  function jumpHunk(dir: 1 | -1) {
    const hunks = [...body.querySelectorAll<HTMLElement>('.df-hunk')];
    if (!hunks.length) return;
    if (hunkIdx < 0) {
      const baseTop = body.getBoundingClientRect().top + 16;
      if (dir > 0) {
        hunkIdx = hunks.findIndex((h) => h.getBoundingClientRect().top > baseTop + 4);
        if (hunkIdx < 0) hunkIdx = 0;
      } else {
        for (let i = hunks.length - 1; i >= 0; i--) {
          if (hunks[i].getBoundingClientRect().top < baseTop - 4) { hunkIdx = i; break; }
        }
        if (hunkIdx < 0) hunkIdx = hunks.length - 1;
      }
    } else {
      hunkIdx = (hunkIdx + dir + hunks.length) % hunks.length;
    }
    hunks.forEach((h, i) => h.classList.toggle('now', i === hunkIdx));
    const target = hunks[hunkIdx];
    hc.textContent = `${hunkIdx + 1}/${hunks.length}`;
    if (typeof body.scrollTo === 'function') {
      body.scrollTo({ top: Math.max(0, body.scrollTop + target.getBoundingClientRect().top - body.getBoundingClientRect().top - 16), behavior: 'smooth' });
    } else {
      target.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    }
  }
  function setMode(next: DiffMode) {
    if (next === mode) return;
    mode = next;
    store.setText('diffView', mode);
    el.classList.toggle('unified', mode === 'unified');
    cols.hidden = mode === 'unified';
    for (const b of el.querySelectorAll<HTMLElement>('[data-df-mode]')) b.setAttribute('aria-pressed', String(b.dataset.dfMode === mode));
    hunkIdx = -1;
    paint();
  }
  function paint() {
    const ops = lineDiff(d.oldText, d.newText);
    const added = ops.filter((x) => x[0] === 'add').length, removed = ops.filter((x) => x[0] === 'del').length;
    el.querySelector('.df-sum')!.innerHTML = `<span class="add">+${added}</span> <span class="del">−${removed}</span>`;
    folds = [];
    const top = body.scrollTop;
    const l = active();
    body.innerHTML = added || removed ? block(rows(ops), folds, l.same, l.run, partBar(d.parts)) : '<p class="dim df-none">no change</p>';
    for (const c of body.querySelectorAll<HTMLInputElement>('[data-df-stage]')) c.indeterminate = 'half' in c.dataset;
    body.scrollTop = top;
    syncNav();
    if (d.parts) gen = d.parts.gen();
  }
  paint();
  async function act(what: 'stage' | 'unstage' | 'discard' | 'undo' | 'fresh', k?: number) {
    if (!d.parts || busy) return;
    busy = true;
    el.classList.add('df-busy');
    const was = JSON.stringify([d.oldText, d.newText, d.parts.list, d.parts.runs]);
    try {
      const r = await d.parts.act(what, k);
      if (r.oldText != null) d.oldText = r.oldText;
      if (r.newText != null) d.newText = r.newText;
      if (what !== 'fresh' || r.line) {
        said.textContent = r.line || '';
        said.classList.toggle('err', !!r.err);
        undo.hidden = !r.undo;
      }
      if (what === 'fresh' && !r.line && JSON.stringify([d.oldText, d.newText, d.parts.list, d.parts.runs]) === was) gen = d.parts.gen();
      else paint();
    } finally {
      busy = false;
      el.classList.remove('df-busy');
    }
  }
  const stale = () => d.parts && !busy && d.parts.gen() !== gen && act('fresh');
  el.addEventListener('pointerenter', stale);
  el.addEventListener('click', async (e) => {
    const t = e.target as Element;
    const f = t.closest('[data-fold]') as HTMLElement;
    if (f) return f.replaceWith(Object.assign(document.createElement('template'), { innerHTML: folds[+f.dataset.fold!].map(active().same).join('') }).content);
    const md = t.closest<HTMLElement>('[data-df-mode]');
    if (md) return setMode(md.dataset.dfMode === 'unified' ? 'unified' : 'split');
    const hb = t.closest<HTMLElement>('[data-df-hunk]');
    if (hb) return jumpHunk(+hb.dataset.dfHunk! > 0 ? 1 : -1);
    if (t.closest('[data-df-open]')) openFile(d.rel!);
    if (t.closest('[data-df-undo]')) return act('undo');
    const box = t.closest<HTMLInputElement>('[data-df-stage]');
    if (box) return act(d.parts?.list[+box.dataset.dfStage!] === true ? 'unstage' : 'stage', +box.dataset.dfStage!);
    const drop = t.closest<HTMLElement>('[data-df-drop]');
    if (drop) {
      const k = +drop.dataset.dfDrop!;
      if (await ask({ title: `Discard this part of ${baseName(d.path)}?`, text: 'Its lines go back to how they are in the last commit, in the file and in the stage. The rest of the file stays. Undo is offered after.', confirm: true })) act('discard', k);
      return;
    }
    const n = t.closest<HTMLElement>('.df-n[data-line]');
    if (n && d.notes?.write) return writeNote(n);
    const cancel = t.closest('[data-df-cancel]');
    if (cancel) return cancel.closest('.df-write')!.remove();
    const add = t.closest<HTMLElement>('[data-df-add]');
    if (add) {
      const box = add.closest<HTMLElement>('.df-write')!, text = box.querySelector('textarea')!.value.trim();
      if (!text) return;
      add.setAttribute('disabled', '');
      d.notes!.write!(box.dataset.side as 'old' | 'new', +box.dataset.line!, text).then(
        (html) => (html ? box.replaceWith(Object.assign(document.createElement('div'), { className: 'df-note', innerHTML: html })) : box.remove()),
        () => add.removeAttribute('disabled'),
      );
    }
  });
  function writeNote(n: HTMLElement) {
    el.querySelector('.df-write')?.remove();
    const row = n.closest('.df-row')!;
    let after: Element = row;
    while (after.nextElementSibling?.classList.contains('df-note')) after = after.nextElementSibling;
    after.insertAdjacentHTML('afterend', `<div class="df-write" data-side="${n.dataset.side}" data-line="${n.dataset.line}"><textarea rows="3" placeholder="a comment on line ${n.dataset.line}"></textarea><div class="df-wrow"><button class="primary" data-df-add>add</button><button data-df-cancel>cancel</button></div></div>`);
    (after.nextElementSibling!.querySelector('textarea') as HTMLTextAreaElement).focus();
  }
  return el;
}
