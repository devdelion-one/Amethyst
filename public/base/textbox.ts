import { QUOTE_RE, quoteSplit, refLabel, refText } from './chattext.ts';
import { chipCopy, chipX, copy, fileTag, imgTag, notPicture, readB64 } from './chips.ts';
import { findBar } from './findbar.ts';
import { imgHover, viewImage } from './images.ts';
import { FILE_EXT, IMG_MD, LINK_RE, imgLink, linkAt, outKeys, outTo, relIn, withHint } from './links.ts';
import { S, api, imgUrl, projectOf } from './model.ts';
import { refuse } from './notify.ts';
import { esc } from './text.ts';
import { baseName, quietly, showErr } from './util.ts';
import type { CompletionContext } from '@codemirror/autocomplete';
import type { EditorState, Extension, Range as Ranged } from '@codemirror/state';
import type { Decoration, DecorationSet, EditorView, ViewUpdate, WidgetType } from '@codemirror/view';
import type * as CM from '/vendor/codemirror.mjs';

export type Lib = typeof CM & { look: ReturnType<typeof look> };

const FOLD_WORDS = { fold: 'Fold\nFolds the lines under this one.', unfold: 'Unfold\nShows the folded lines again.' };

let lib = null as Promise<Lib> | null;
export function cm() {
  if (!lib) {
    lib = import('/vendor/codemirror.mjs').then((L) => ({ ...L, look: look(L) }));
    lib.catch(() => (lib = null));
  }
  return lib;
}
export const warmCode = () => quietly(cm());
export const codeLib = () => cm();

const ROLE_TAGS = (t: typeof CM.tags) => ({
  keyword: [t.keyword, t.controlKeyword, t.operatorKeyword, t.moduleKeyword, t.self],
  declaration: t.definitionKeyword,
  modifier: t.modifier,
  type: [t.typeName, t.className, t.tagName],
  builtin: [t.standard(t.typeName), t.standard(t.variableName)],
  namespace: t.namespace,
  function: [t.function(t.variableName), t.function(t.propertyName), t.function(t.definition(t.variableName))],
  member: [t.propertyName, t.attributeName],
  variable: [t.variableName, t.definition(t.variableName), t.labelName],
  string: [t.string, t.special(t.string), t.character, t.regexp, t.escape],
  number: [t.number, t.bool, t.null, t.atom, t.unit, t.literal],
  comment: t.comment,
  preproc: [t.processingInstruction, t.meta],
  macro: [t.macroName, t.special(t.name), t.annotation],
  operator: [t.operator, t.punctuation, t.separator, t.bracket, t.derefOperator],
});

function look(L: typeof CM) {
  const t = L.tags, mix = (c: string, p: number) => `color-mix(in srgb, ${c} ${p}%, transparent)`;
  return [
    findBar(L),
    L.EditorView.theme({
      '&': { height: '100%', color: 'var(--text)', backgroundColor: 'var(--bg)', fontSize: 'var(--code-size)' },
      '&.cm-focused': { outline: 'none' },
      '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.55' },
      '.cm-content:focus-visible': { outline: 'none' },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)' },
      '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: mix('var(--accent)', 28) },
      '.cm-content': { caretColor: 'var(--accent)' },
      '.cm-gutters': { backgroundColor: `color-mix(in srgb, var(--text) 3%, var(--bg))`, color: 'color-mix(in srgb, var(--text-dim) 80%, var(--bg))', border: 'none' },
      '.cm-lineNumbers': { fontSize: 'calc(var(--code-size) - 2px)' },
      '.cm-lineNumbers .cm-gutterElement': { minWidth: '0', padding: '0' },
      '.cm-num': { display: 'block', boxSizing: 'border-box', minWidth: 'calc(3ch + 14px)', padding: '0 6px 0 8px', lineHeight: 'calc(var(--code-size) * 1.55)' },
      '.cm-num-h1 .cm-num': { lineHeight: 'calc(var(--code-size) * 1.55 * 1.4)' },
      '.cm-num-h2 .cm-num': { lineHeight: 'calc(var(--code-size) * 1.55 * 1.2)' },
      '.cm-num-h3 .cm-num': { lineHeight: 'calc(var(--code-size) * 1.55 * 1.08)' },
      '.cm-num-fold': { cursor: 'pointer' },
      '.cm-num-fold:hover': { color: 'var(--text-strong)' },
      '.cm-activeLine': { backgroundColor: 'transparent' },
      '&.cm-focused .cm-activeLine': { backgroundColor: mix('var(--text)', 3) },
      '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text)' },
      '&.cm-focused .cm-activeLineGutter': { backgroundColor: mix('var(--text)', 3) },
      '.cm-foldPlaceholder': { backgroundColor: 'var(--hover)', border: '1px solid var(--line)', color: 'var(--text-dim)' },
      '&.cm-focused .cm-matchingBracket': { backgroundColor: mix('var(--accent)', 22), outline: '1px solid ' + mix('var(--accent)', 50) },
      '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: mix('var(--danger)', 25) },
      '.cm-selectionMatch': { backgroundColor: mix('var(--accent)', 14) },
      '.cm-searchMatch': { backgroundColor: mix('var(--warn)', 25), outline: '1px solid ' + mix('var(--warn)', 55) },
      '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: mix('var(--accent)', 40) },
      '.cm-panels': { backgroundColor: 'var(--raised)', color: 'var(--text)', fontFamily: 'var(--font)', fontSize: 'var(--fs-sm)' },
      '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--line)' },
      '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--line)' },
      '.cm-panel input, .cm-panel button, .cm-panel label': { fontSize: 'var(--fs-sm)' },
      '.cm-panel label': { display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--text-dim)' },
      '.cm-textfield': { height: '24px', backgroundColor: 'var(--bg)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 'var(--r-sm)' },
      '.cm-panel button': { minHeight: '24px', height: '24px', padding: '0 8px' },
      '.cm-button': { backgroundImage: 'none', backgroundColor: 'var(--hover)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 'var(--r-sm)' },
      '.cm-tooltip': { backgroundColor: 'var(--tip-bg)', color: 'var(--text)', border: 'none', borderRadius: 'var(--tip-r)', boxShadow: 'var(--tip-shadow)' },
      '.cm-tooltip.cm-tooltip-autocomplete': { padding: '4px', borderRadius: 'var(--r-lg)', boxShadow: 'var(--float)' },
      '.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--mono)', maxHeight: '18em', minWidth: '16em' },
      '.cm-tooltip-autocomplete > ul > li': { display: 'flex', alignItems: 'center', gap: '8px', padding: '3px 10px 3px 6px', lineHeight: '1.55', borderRadius: 'var(--r-sm)' },
      '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: mix('var(--accent)', 26), color: 'var(--text-strong)' },
      '.cm-completionIcon': { width: 'auto', padding: '0', opacity: '0.55', fontSize: '0.85em' },
      '.cm-completionMatchedText': { textDecoration: 'none', color: 'var(--accent)', fontWeight: '600' },
      'li[aria-selected] .cm-completionMatchedText': { color: 'inherit' },
      '.cm-completionDetail': { marginLeft: 'auto', paddingLeft: '1.5em', fontStyle: 'normal', fontFamily: 'var(--font)', fontSize: 'var(--fs-xs)', color: 'var(--text-dim)' },
      '.cm-tooltip.cm-completionInfo': { padding: '8px 12px', maxWidth: '380px', fontFamily: 'var(--font)', fontSize: 'var(--fs-sm)', lineHeight: '1.45', borderRadius: 'var(--r-lg)', boxShadow: 'var(--float)' },
      '.cm-macro, .cm-macro *': { color: 'var(--code-macro)', fontWeight: 'var(--code-macro-b)', fontStyle: 'var(--code-macro-i)' },
      '.cm-builtin, .cm-builtin *': { color: 'var(--code-builtin)', fontWeight: 'var(--code-builtin-b)', fontStyle: 'var(--code-builtin-i)' },
      '.cm-md-fence': { backgroundColor: mix('var(--text)', 5) },
      '.cm-md-fence *': { backgroundColor: 'transparent' },
      '.cm-md-code': { backgroundColor: mix('var(--accent)', 10), borderRadius: 'var(--r-xs)' },
      '.cm-md-tick, .cm-md-tick *': { color: mix('var(--text-faint)', 45), backgroundColor: 'transparent' },
      '.cm-content.pm-mod .cm-pm-link': { color: 'var(--accent)', textDecoration: 'underline', textUnderlineOffset: '3px', cursor: 'pointer' },
    }),
    L.syntaxHighlighting(
      L.HighlightStyle.define([
        ...Object.entries(ROLE_TAGS(t)).map(([role, tag]) => ({ tag, color: `var(--code-${role})`, fontWeight: `var(--code-${role}-b)`, fontStyle: `var(--code-${role}-i)` })),
        { tag: [t.processingInstruction, t.contentSeparator, t.url], color: 'var(--text-faint)', fontWeight: 'normal', fontStyle: 'normal' },
        { tag: t.heading, color: 'var(--text-strong)', fontWeight: 'bold' },
        { tag: t.heading1, fontSize: '1.4em' },
        { tag: t.heading2, fontSize: '1.2em' },
        { tag: t.heading3, fontSize: '1.08em' },
        { tag: t.strong, color: 'var(--text-strong)', fontWeight: 'bold' },
        { tag: t.emphasis, fontStyle: 'italic' },
        { tag: t.strikethrough, textDecoration: 'line-through', color: 'var(--text-dim)' },
        { tag: t.monospace, color: 'var(--accent)' },
        { tag: t.quote, color: 'var(--text-dim)' },
        { tag: t.link, color: 'var(--accent)' },
        { tag: t.invalid, color: 'var(--danger)' },
      ]),
    ),
  ];
}

const foldIn = (L: Lib, state: EditorState, from: number, to: number) => {
  let hit = null as { from: number; to: number } | null;
  L.foldedRanges(state).between(from, to, (a, b) => {
    if (!hit || hit.from > a) hit = { from: a, to: b };
  });
  return hit as { from: number; to: number } | null;
};
const headingAt = (L: Lib, state: EditorState, from: number, to: number) => {
  let level = 0;
  L.syntaxTree(state).iterate({ from, to, enter: (n) => void (level ||= +(/^(?:ATX|Setext)Heading([1-3])$/.exec(n.name)?.[1] || 0)) });
  return level;
};

export function lineNumbers(L: Lib, folds: boolean): Extension {
  class Num extends L.GutterMarker {
    n: string;
    tip: string;
    elementClass: string;
    constructor(n: string, tip = '', cls = '') {
      super();
      this.n = n;
      this.tip = tip;
      this.elementClass = cls;
    }
    eq(o: Num) {
      return this.n === o.n && this.tip === o.tip && this.elementClass === o.elementClass;
    }
    toDOM() {
      const el = document.createElement('span');
      el.className = 'cm-num';
      el.textContent = this.n;
      if (this.tip) el.title = this.tip, el.dataset.tipIcon = this.tip === FOLD_WORDS.fold ? 'foldAll' : 'unfoldAll';
      return el;
    }
  }
  const widest = (state: EditorState) => '9'.repeat(Math.max(3, String(state.doc.lines).length));
  return L.gutter({
    class: 'cm-lineNumbers',
    lineMarker(v, b) {
      const { state } = v, line = state.doc.lineAt(b.from);
      const tip = !folds ? '' : foldIn(L, state, b.from, b.to) ? FOLD_WORDS.unfold : L.foldable(state, b.from, b.to) ? FOLD_WORDS.fold : '';
      const h = headingAt(L, state, line.from, line.to);
      return new Num(String(line.number), tip, [h && `cm-num-h${h}`, tip && 'cm-num-fold'].filter(Boolean).join(' '));
    },
    lineMarkerChange: (u) => L.syntaxTree(u.startState) !== L.syntaxTree(u.state) || L.foldedRanges(u.startState) !== L.foldedRanges(u.state) || u.startState.facet(L.language) !== u.state.facet(L.language),
    initialSpacer: (v) => new Num(widest(v.state)),
    updateSpacer: (was, u) => ((was as Num).n === widest(u.state) ? was : new Num(widest(u.state))),
    domEventHandlers: {
      mousedown(v, b, ev) {
        const e = ev as MouseEvent;
        if (!folds || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return false;
        const shut = foldIn(L, v.state, b.from, b.to), open = shut ? null : L.foldable(v.state, b.from, b.to);
        if (!shut && !open) return false;
        v.dispatch({ effects: shut ? L.unfoldEffect.of(shut) : L.foldEffect.of(open!) });
        return true;
      },
    },
  });
}

export async function codeView(parent: HTMLElement, name: string, doc: string) {
  const L = await cm();
  return new L.EditorView({ parent, state: L.EditorState.create({ doc, extensions: [L.languageFor(name), L.look, /\.(md|markdown)$/i.test(name) ? mdLook(L) : [], L.EditorState.readOnly.of(true), L.EditorView.editable.of(false)] }) });
}

export async function noteView(parent: HTMLElement, doc: string, more: (L: Lib) => Extension) {
  const L = await cm();
  const extensions = [more(L), L.codeSetup, lineNumbers(L, true), L.languageFor('.md'), L.look, mdLook(L), L.EditorView.lineWrapping, linkDeco(L), atDeco(L), atFiles(L), imgChips(L), pathChips(L)];
  return new L.EditorView({ parent, state: L.EditorState.create({ doc, extensions }) });
}

export const mdLook = (L: Lib) => {
  const band = L.Decoration.line({ class: 'cm-md-fence' });
  const code = L.Decoration.mark({ class: 'cm-md-code' }), tick = L.Decoration.mark({ class: 'cm-md-tick' });
  const lines = (v: EditorView) => {
    const out: Ranged<Decoration>[] = [], doc = v.state.doc;
    for (const { from, to } of v.visibleRanges)
      L.syntaxTree(v.state).iterate({
        from,
        to,
        enter(n) {
          if (n.name === 'InlineCode') {
            const marks = n.node.getChildren('CodeMark');
            if (marks.length < 2) return false;
            const a = marks[0], b = marks[marks.length - 1];
            out.push(tick.range(a.from, a.to), tick.range(b.from, b.to));
            if (a.to < b.from) out.push(code.range(a.to, b.from));
            return false;
          }
          if (n.name !== 'FencedCode') return;
          for (let at = doc.lineAt(Math.max(n.from, from)); ; at = doc.line(at.number + 1)) {
            out.push(band.range(at.from));
            if (at.to >= Math.min(n.to, to) || at.number === doc.lines) break;
          }
          return false;
        },
      });
    return L.Decoration.set(out, true);
  };
  return L.ViewPlugin.fromClass(
    class {
      declare decorations: DecorationSet;
      constructor(v: EditorView) {
        this.decorations = lines(v);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged || L.syntaxTree(u.startState) !== L.syntaxTree(u.state)) this.decorations = lines(u.view);
      }
    },
    { decorations: (p) => p.decorations },
  );
};

export const linkDeco = (L: Lib) => {
  const deco = new L.MatchDecorator({ regexp: new RegExp(LINK_RE), decoration: L.Decoration.mark({ class: 'cm-pm-link' }) });
  return L.ViewPlugin.fromClass(
    class {
      declare decorations: DecorationSet;
      constructor(v: EditorView) {
        this.decorations = deco.createDeco(v);
      }
      update(u: ViewUpdate) {
        this.decorations = deco.updateDeco(u, this.decorations);
      }
    },
    { decorations: (p) => p.decorations },
  );
};
const replaced = (L: Lib, regexp: RegExp, widgetOf: (m: RegExpExecArray) => WidgetType | null) => {
  const deco = new L.MatchDecorator({ regexp: new RegExp(regexp), decoration: (m: any) => ((m = widgetOf(m)) ? L.Decoration.replace({ widget: m }) : null) });
  return L.ViewPlugin.fromClass(
    class {
      declare decorations: DecorationSet;
      constructor(v: EditorView) {
        this.decorations = deco.createDeco(v);
      }
      update(u: ViewUpdate) {
        this.decorations = deco.updateDeco(u, this.decorations);
      }
    },
    { decorations: (p) => p.decorations, provide: (p) => L.EditorView.atomicRanges.of((v) => v.plugin(p)?.decorations ?? L.Decoration.none) },
  );
};
const removeChip = (view: EditorView, el: Element, len: number) => {
  try {
    const from = view.posAtDOM(el);
    view.dispatch({ changes: { from, to: from + len }, userEvent: 'delete' });
    view.focus();
  } catch {}
};
const keepCaret = (e: MouseEvent) => (e.target as Element).closest('.chip-x, .img-copy') && e.preventDefault();
const chipSel = (L: Lib) =>
  L.EditorView.updateListener.of((u) => {
    if (!u.selectionSet && !u.docChanged && !u.viewportChanged && !u.focusChanged) return;
    const v = u.view, rs = v.state.selection.ranges.filter((r) => !r.empty);
    for (const el of v.contentDOM.querySelectorAll('.img-chip, .quote-chip')) {
      let at = -1;
      if (rs.length) try { at = v.posAtDOM(el); } catch {}
      el.classList.toggle('sel', rs.some((r) => at >= r.from && at < r.to));
    }
  });
export const imgChips = (L: Lib, acts: ChipActs = {}) => {
  class Chip extends L.WidgetType {
    declare rel: string;
    declare len: number;
    constructor(rel: string, len: number) {
      super();
      this.rel = rel;
      this.len = len;
    }
    eq(o: Chip) {
      return o.rel === this.rel && o.len === this.len;
    }
    toDOM(view: EditorView) {
      const t = document.createElement('template'), { rel, len } = this, url = (acts.url || imgUrl)(rel);
      t.innerHTML = imgTag(rel, url);
      const el = t.content.firstChild as HTMLElement;
      el.addEventListener('mouseenter', () => imgHover(el, url, rel));
      el.addEventListener('mouseleave', () => imgHover(null));
      el.addEventListener('mousedown', keepCaret);
      el.addEventListener('click', (e) => {
        const b = (e.target as Element).closest('.img-copy');
        if ((e.target as Element).closest('.chip-x')) removeChip(view, el, len);
        else if (b) copy(imgLink(rel), b, url);
        else viewImage(url, imgLink(rel));
      });
      if (acts.menu) el.addEventListener('contextmenu', (e) => (e.preventDefault(), acts.menu!(e, rel, 'img')));
      return el;
    }
  }
  return [replaced(L, IMG_MD, (m) => new Chip(m[1] || m[2], m[0].length)), chipSel(L)];
};
export type ChipActs = { url?: (rel: string) => string; menu?: (e: MouseEvent, rel: string, kind: string) => void; known?: (rel: string) => boolean; open?: (rel: string, e: MouseEvent) => void; tip?: (rel: string) => string; quote?: (text: string) => void };
const PATH_LINE = /^(?:[A-Za-z]:[\\/][^\n]*?|\/[^\s/]+(?:\/[^\s/]+)+)(?=[ \t]*$)/;
const pathOk = (p: string) => !/^[A-Za-z]:/.test(p) || !/\s/.test(baseName(p)) || FILE_EXT.test(p);
export const pathChips = (L: Lib, acts?: ChipActs) => {
  class Chip extends L.WidgetType {
    declare abs: string;
    declare len: number;
    constructor(abs: string, len: number) {
      super();
      this.abs = abs;
      this.len = len;
    }
    eq(o: Chip) {
      return o.abs === this.abs && o.len === this.len;
    }
    toDOM(view: EditorView) {
      const t = document.createElement('template'), { abs, len } = this;
      t.innerHTML = fileTag(abs.replace(/\\/g, '/'));
      const el = t.content.firstChild as HTMLElement;
      const rel = projectRel(abs);
      el.title = rel != null && acts?.known?.(rel) ? withHint(rel) : `${abs}\nA file outside the project, named in your message.`;
      el.dataset.tipOut = outTo();
      el.dataset.tipKeys = outKeys();
      el.setAttribute('data-tip-mono', '');
      el.addEventListener('mousedown', (e) => e.preventDefault());
      el.addEventListener('click', (e) => {
        const b = (e.target as Element).closest('.img-copy'), rel = projectRel(abs);
        if ((e.target as Element).closest('.chip-x')) removeChip(view, el, len);
        else if (b) (copy as (text: string, b: Element, pic?: string) => Promise<unknown>)(abs, b);
        else if (rel != null && acts?.known!(rel)) acts.open!(rel, e);
      });
      return el;
    }
  }
  const build = (v: EditorView) => {
    const doc = v.state.doc, caret = v.hasFocus ? doc.lineAt(v.state.selection.main.head).number : -1, out: Ranged<Decoration>[] = [];
    let done = 0;
    for (const { from, to } of v.visibleRanges) {
      for (let n = Math.max(doc.lineAt(from).number, done + 1), end = doc.lineAt(to).number; n <= end; n++) {
        done = n;
        if (n === caret) continue;
        const line = doc.line(n), m = PATH_LINE.exec(line.text), abs = m?.[0].trimEnd();
        if (abs && pathOk(abs)) out.push(L.Decoration.replace({ widget: new Chip(abs, m![0].length) }).range(line.from, line.from + m![0].length));
      }
    }
    return L.Decoration.set(out);
  };
  return L.ViewPlugin.fromClass(
    class {
      declare decorations: DecorationSet;
      constructor(v: EditorView) {
        this.decorations = build(v);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.selectionSet || u.focusChanged || u.viewportChanged) this.decorations = build(u.view);
      }
    },
    { decorations: (p) => p.decorations, provide: (p) => L.EditorView.atomicRanges.of((v) => v.plugin(p)?.decorations ?? L.Decoration.none) },
  );
};
export const quoteChips = (L: Lib, acts: ChipActs) => {
  class Chip extends L.WidgetType {
    declare n: number;
    declare text: string;
    declare len: number;
    constructor(n: number, text: string, len: number) {
      super();
      this.n = n;
      this.text = text;
      this.len = len;
    }
    eq(o: Chip) {
      return o.n === this.n && o.text === this.text;
    }
    toDOM(view: EditorView) {
      const el = document.createElement('span'), { text, len } = this, q = quoteSplit(text), ref = q.from != null;
      el.className = 'quote-chip';
      const said = q.text.length > 200 ? q.text.slice(0, 200) + '…' : q.text;
      el.title = ref ? `${q.from!.replace(/^terminal · /, 'Terminal output: ').replace(/^terminal$/, 'Terminal output')}\n“${said}”` : `Quote ${this.n}\n“${said}”\nClick to show where it is in the chat.`;
      el.innerHTML = `<span class="in">${chipX}<span class="qn">${this.n}</span><span class="qt">${esc(ref ? refLabel(q.from!) : text)}</span>${ref ? chipCopy('reference') : ''}</span>`;
      el.addEventListener('mousedown', keepCaret);
      el.addEventListener('click', (e) => {
        const b = (e.target as Element).closest('.img-copy');
        if ((e.target as Element).closest('.chip-x')) removeChip(view, el, len);
        else if (b) (copy as (text: string, b: Element, pic?: string) => Promise<unknown>)(refText(q.from!, q.text), b);
        else if (!ref) acts.quote?.(text);
      });
      return el;
    }
  }
  const build = (v: EditorView) => {
    let n = 0;
    return L.Decoration.set([...v.state.doc.toString().matchAll(QUOTE_RE)].map((m) => L.Decoration.replace({ widget: new Chip(++n, m[1], m[0].length) }).range(m.index, m.index + m[0].length)));
  };
  return L.ViewPlugin.fromClass(
    class {
      declare decorations: DecorationSet;
      constructor(v: EditorView) {
        this.decorations = build(v);
      }
      update(u: ViewUpdate) {
        if (u.docChanged) this.decorations = build(u.view);
      }
    },
    { decorations: (p) => p.decorations, provide: (p) => L.EditorView.atomicRanges.of((v) => v.plugin(p)?.decorations ?? L.Decoration.none) },
  );
};
export const fileChips = (L: Lib, acts: ChipActs) => {
  class Chip extends L.WidgetType {
    declare rel: string;
    constructor(rel: string) {
      super();
      this.rel = rel;
    }
    eq(o: Chip) {
      return o.rel === this.rel;
    }
    toDOM(view: EditorView) {
      const t = document.createElement('template'), { rel } = this;
      t.innerHTML = fileTag(rel);
      const el = t.content.firstChild as HTMLElement;
      el.title = acts.tip!(rel);
      el.dataset.tipOut = outTo();
      el.dataset.tipKeys = outKeys();
      el.setAttribute('data-tip-mono', '');
      el.draggable = true;
      el.dataset.drag = 'link:' + rel;
      el.addEventListener('dragend', (e) => {
        if (e.dataTransfer!.dropEffect === 'none') return;
        try {
          const from = view.posAtDOM(el), to = from + 1 + rel.length;
          if (view.state.sliceDoc(from, to) === '@' + rel) view.dispatch({ changes: { from, to }, userEvent: 'delete' });
        } catch {}
      });
      el.addEventListener('mousedown', keepCaret);
      el.addEventListener('click', (e) => {
        const b = (e.target as Element).closest('.img-copy');
        if ((e.target as Element).closest('.chip-x')) removeChip(view, el, 1 + rel.length);
        else if (b) (copy as (text: string, b: Element, pic?: string) => Promise<unknown>)(rel, b);
        else acts.open!(rel, e);
      });
      el.addEventListener('contextmenu', (e) => (e.preventDefault(), acts.menu!(e, rel, 'file')));
      return el;
    }
  }
  return replaced(L, AT_RE, (m) => (acts.known!(m[0].slice(1)) ? new Chip(m[0].slice(1)) : null));
};
export async function saveImages(files: File[], over: Element = document.body) {
  const paths: string[] = [];
  for (const f of files) {
    const no = notPicture(f);
    if (no) refuse(over, no);
    else {
      try {
        const name = /^image\.\w+$/i.test(f.name) ? '' : f.name;
        paths.push((await api('POST', '/api/image', { name, mimeType: f.type, data: await readB64(f) })).path);
      } catch (e) {
        showErr(e);
      }
    }
  }
  return paths;
}
export function linkUnder(view: EditorView, e: MouseEvent, at: boolean) {
  const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
  if (pos == null) return null;
  const line = view.state.doc.lineAt(pos), x = pos - line.from, hit = linkAt(line.text, x);
  if (hit?.kind === 'url' || hit?.kind === 'rel') return hit;
  if (!at) return null;
  for (const m of line.text.matchAll(AT_RE)) if (x >= m.index && x <= m.index + m[0].length && known(m[0].slice(1))) return { kind: 'at', href: m[0].slice(1) };
  return null;
}

const AT_RE = /(?<!\S)@\S+?(?=[.,;:!?)]*(?:\s|$))/g;
const known = (p: string) => S.thoughts.has(p) || S.dirs.has(p.endsWith('/') ? p.slice(0, -1) : p);
export const atDeco = (L: Lib) => {
  const mark = L.Decoration.mark({ class: 'cm-pm-link' });
  const deco = new L.MatchDecorator({ regexp: new RegExp(AT_RE), decoration: (m) => (known(m[0].slice(1)) ? mark : null) });
  return L.ViewPlugin.fromClass(
    class {
      declare decorations: DecorationSet;
      constructor(v: EditorView) {
        this.decorations = deco.createDeco(v);
      }
      update(u: ViewUpdate) {
        this.decorations = deco.updateDeco(u, this.decorations);
      }
    },
    { decorations: (p) => p.decorations },
  );
};
const atData = [
  {
    autocomplete: (c: CompletionContext) => {
      const m = c.matchBefore(/(?<!\S)@[^\s@]*/);
      if (!m) return null;
      const q = m.text.slice(1).toLowerCase(), first = (t: { name: string }) => (t.name.toLowerCase().startsWith(q) ? 0 : 1);
      const fit = [...S.thoughts.values(), ...[...S.dirs.values()].filter((d) => d.path).map((d) => ({ path: d.path + '/', name: d.name }))].filter((t) => t.path.toLowerCase().includes(q)).sort((a, b) => first(a) - first(b) || a.path.localeCompare(b.path));
      return { from: m.from, filter: false, options: fit.slice(0, 50).map((t) => ({ label: '@' + t.path, apply: '@' + t.path + ' ' })) };
    },
  },
];
export const atFiles = (L: Lib) => L.EditorState.languageData.of(() => atData);
export const projectRel = (abs: string, root = projectOf(S.pid)?.path) => relIn(abs, root);
