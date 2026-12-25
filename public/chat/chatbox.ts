import { AGENT_MENTION_RE, agentChipHtml, formatMentionBody } from '../base/agentmentions.ts';
import type { AgentMention } from '../base/agentmentions.ts';
import { chipX } from '../base/chips.ts';
import { bands, menuHead, miRow, popMenu } from '../base/controls.ts';
import { effortsForAgent, knownAgentMention } from '../base/drive.ts';
import { fmtKey } from '../base/fmt.ts';
import { span } from '../base/hitch.ts';
import { icon } from '../base/icon.ts';
import { IMG_MD } from '../base/links.ts';
import { esc } from '../base/text.ts';
import { TOOL_IC } from '../base/tools.ts';
import { cm, fileChips, imgChips, pathChips, quoteChips } from '../base/textbox.ts';
import type { ChipActs, Lib } from '../base/textbox.ts';
import { showErr } from '../base/util.ts';
import type { Compartment, Range as Ranged } from '@codemirror/state';
import type { Decoration, DecorationSet, EditorView, ViewUpdate } from '@codemirror/view';

function deleteChip(view: EditorView, el: Element, len: number) {
  try {
    const from = view.posAtDOM(el);
    let to = from + len;
    const after = view.state.sliceDoc(to, to + 1);
    const before = from > 0 ? view.state.sliceDoc(from - 1, from) : '';
    if (after === ' ' && (from === 0 || before === ' ')) to++;
    view.dispatch({ changes: { from, to }, userEvent: 'delete' });
    view.focus();
  } catch {}
}

function agentChips(L: Lib, acts: ChipActs) {
  class Chip extends L.WidgetType {
    declare hit: AgentMention;
    declare rawBody: string;
    declare len: number;
    constructor(hit: AgentMention, rawBody: string, len: number) {
      super();
      this.hit = hit;
      this.rawBody = rawBody;
      this.len = len;
    }
    eq(o: Chip) {
      return o.hit.token === this.hit.token && o.hit.label === this.hit.label && o.hit.effort === this.hit.effort && o.hit.run === this.hit.run && o.rawBody === this.rawBody && o.len === this.len;
    }
    toDOM(view: EditorView) {
      const t = document.createElement('template');
      t.innerHTML = agentChipHtml(this.hit, chipX);
      const el = t.content.firstChild as HTMLElement;
      el.addEventListener('mousedown', (e) => {
        if (e.button === 2 || (e.target as Element).closest('.chip-x')) e.preventDefault();
      });
      el.addEventListener('click', (e) => {
        if (!(e.target as Element).closest('.chip-x')) return;
        deleteChip(view, el, this.len);
      });
      el.addEventListener('contextmenu', (e) => {
        if (view.state.readOnly) return;
        e.preventDefault();
        e.stopPropagation();
        const hit = this.hit;
        const pickRow = (attrs: string, on: boolean, label: string, tip: string, ic = '') =>
          `<button class="mi pick chk${on ? ' on' : ''}" role="menuitemradio" aria-checked="${on}" data-shut ${attrs} title="${esc(tip)}">${ic ? `<i class="tb-ic">${ic}</i>` : ''}<span class="mi-n">${esc(label)}</span></button>`;
        const runRows =
          pickRow('data-ag-run="subagent"', hit.run !== 'chat', 'subagent in this chat', 'Subagent in this chat\nRuns inside this chat and brings its answer back here.', icon('subs')) +
          pickRow('data-ag-run="chat"', hit.run === 'chat', 'full chat in Orchestration', 'Full chat in Orchestration\nStarts a visible chat of its own in Orchestration that stays open.', icon('subWin'));
        const list = [...effortsForAgent(hit.agent)];
        if (hit.effort && !list.some((o) => o.value === hit.effort)) list.push({ value: hit.effort, name: hit.effort[0].toUpperCase() + hit.effort.slice(1) });
        const effortRows =
          pickRow('data-ag-effort=""', !hit.effort, 'agent default', "Agent default\nUses the agent's default thinking effort.") +
          list.map((o) => pickRow(`data-ag-effort="${esc(o.value)}"`, hit.effort === o.value, o.name.toLowerCase(), `${o.name}\nRuns this mention at ${o.name.toLowerCase()} thinking effort.`)).join('');
        const removeRow = miRow('data-ag-remove data-shut', icon('close'), 'remove mention', '', 'Takes this mention out of your message.');
        const title = hit.model ? `${hit.agentWord}: ${hit.label}` : hit.agentWord;
        const html = menuHead(TOOL_IC[hit.agent] || '', title, hit.color ? `color:${hit.color}` : '') + bands({ pick: [['run as', runRows], ['effort', effortRows]], actions: removeRow });
        popMenu(e.clientX, e.clientY, html, (b) => {
          if ('agRemove' in b.dataset) return deleteChip(view, el, this.len);
          if (b.dataset.agRun == null && b.dataset.agEffort == null) return;
          try {
            const from = view.posAtDOM(el);
            if (view.state.sliceDoc(from, from + this.len) !== '@' + this.rawBody) return;
            const run = b.dataset.agRun != null ? (b.dataset.agRun === 'chat' ? 'chat' : 'subagent') : (hit.run || 'subagent');
            const effort = b.dataset.agEffort != null ? (b.dataset.agEffort || undefined) : hit.effort;
            const insert = '@' + formatMentionBody(this.rawBody, { effort, run });
            view.dispatch({ changes: { from, to: from + this.len, insert }, userEvent: 'input' });
            view.focus();
          } catch {}
        });
      });
      return el;
    }
  }
  const re = new RegExp(AGENT_MENTION_RE.source, AGENT_MENTION_RE.flags);
  const build = (v: EditorView) => {
    const doc = v.state.doc, sel = v.state.selection.main, out: Ranged<Decoration>[] = [];
    let done = 0;
    for (const { from: vf, to: vt } of v.visibleRanges) {
      for (let n = Math.max(doc.lineAt(vf).number, done + 1), end = doc.lineAt(vt).number; n <= end; n++) {
        done = n;
        const line = doc.line(n);
        for (const m of line.text.matchAll(re)) {
          const from = line.from + (m.index ?? 0), to = from + 1 + m[1].length;
          const next = to < doc.length ? doc.sliceString(to, to + 1) : '';
          if (v.hasFocus && sel.empty && sel.head > from && sel.head <= to && (!next || !/\s/.test(next))) continue;
          const hit = knownAgentMention(m[1], acts.known);
          if (!hit) continue;
          out.push(L.Decoration.replace({ widget: new Chip(hit, m[1], 1 + m[1].length) }).range(from, to));
        }
      }
    }
    return L.Decoration.set(out, true);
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
}

export function chatBox(host: HTMLElement & { takes?: ((e: DragEvent) => boolean) | null }, { label, acts }: { label: string; acts: ChipActs }) {
  let view = null as EditorView | null, L = null as Lib | null, comp = null as { ed: Compartment; ph: Compartment } | null, text = '', sel = [0, 0], want = false, off = false, hint = '';
  const doc = () => (view ? view.state.doc.toString() : text);
  const range = () => (view ? view.state.selection.main : { anchor: sel[0], head: sel[1], from: Math.min(...sel), to: Math.max(...sel) });
  const fmt = {
    el: host,
    get: () => ({ text: doc(), from: range().from, to: range().to }),
    put: (from: number, to: number, insert: string, a: number, b: number) => view?.dispatch({ changes: { from, to, insert }, selection: { anchor: a, head: b }, userEvent: 'input' }),
    at() {
      const c = view?.coordsAtPos(view.state.selection.main.head) || host.getBoundingClientRect();
      return { x: c.left, y: c.bottom, top: c.top };
    },
  };
  const editable = () => [L!.EditorView.editable.of(!off), L!.EditorState.readOnly.of(off)];
  const exts = () => [
    L!.keymap.of([
      { key: 'Mod-b', run: () => fmtKey(fmt, { ctrlKey: true, key: 'b' }) },
      { key: 'Shift-Enter', run: (v) => (v.dispatch(v.state.replaceSelection('\n'), { scrollIntoView: true, userEvent: 'input' }), true) },
    ]),
    L!.minimalSetup,
    L!.EditorView.lineWrapping,
    L!.EditorView.contentAttributes.of({ 'aria-label': label }),
    comp!.ed.of(editable()),
    comp!.ph.of(hint ? L!.placeholder(hint) : []),
    L!.EditorView.updateListener.of((u) => u.docChanged && span('box.input', () => host.dispatchEvent(new Event('input')))),
    L!.EditorView.domEventHandlers({
      dragover: (e) => !!host.takes?.(e),
      drop: (e) => !!host.takes?.(e),
      mousedown(e, v) {
        if (v.hasFocus || e.button || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return false;
        e.preventDefault();
        v.focus();
        v.dispatch({ selection: { anchor: v.state.doc.length }, scrollIntoView: true });
        return true;
      },
    }),
    imgChips(L!, acts),
    fileChips(L!, acts),
    agentChips(L!, acts),
    pathChips(L!, acts),
    quoteChips(L!, acts),
  ];
  host.addEventListener('input', (e) => e.isTrusted && e.stopPropagation(), true);
  cm()
    .then((lib) => {
      L = lib;
      comp = { ed: new L.Compartment(), ph: new L.Compartment() };
      view = new L.EditorView({ parent: host, state: L.EditorState.create({ doc: text, selection: { anchor: Math.min(sel[0], text.length), head: Math.min(sel[1], text.length) }, extensions: exts() }) });
      if (want) view.focus();
      host.dispatchEvent(new Event('ready'));
    })
    .catch(showErr);
  const api = {
    fmt,
    takes: null as ((e: DragEvent) => boolean) | null,
    get value() {
      return doc();
    },
    set value(v: string) {
      v = String(v);
      if (!view) {
        text = v;
        sel = [v.length, v.length];
        return;
      }
      view.setState(L!.EditorState.create({ doc: v, selection: { anchor: v.length }, extensions: exts() }));
    },
    get selectionStart() {
      return range().from;
    },
    get selectionEnd() {
      return range().to;
    },
    get selectionDirection() {
      return range().anchor > range().head ? 'backward' : 'forward';
    },
    setSelectionRange(a: number, b: number, dir?: string) {
      if (!view) return void (sel = dir === 'backward' ? [b, a] : [a, b]);
      view.dispatch({ selection: dir === 'backward' ? { anchor: b, head: a } : { anchor: a, head: b }, scrollIntoView: true });
    },
    setRangeText(t: string, a: number, b: number) {
      if (view) view.dispatch({ changes: { from: a, to: b, insert: t }, selection: { anchor: a + t.length }, userEvent: 'input' });
      else (text = text.slice(0, a) + t + text.slice(b)), (sel = [a + t.length, a + t.length]);
    },
    get scrollTop() {
      return view ? view.scrollDOM.scrollTop : 0;
    },
    set scrollTop(v: number) {
      if (view) view.scrollDOM.scrollTop = v;
    },
    posAt: (x: number, y: number) => view?.posAtCoords({ x, y }) ?? null,
    get disabled() {
      return off;
    },
    set disabled(v: boolean) {
      if (off === !!v) return;
      off = !!v;
      host.classList.toggle('off', off);
      view?.dispatch({ effects: comp!.ed.reconfigure(editable()) });
    },
    set placeholder(v: string) {
      hint = v;
      view?.dispatch({ effects: comp!.ph.reconfigure(hint ? L!.placeholder(hint) : []) });
    },
    focus() {
      if (view) view.focus();
      else want = true;
    },
    focused: () => host.contains(document.activeElement),
    findDoc: {
      text: () => doc().replace(IMG_MD, (m) => '\0'.repeat(m.length)),
      range(from: number, to: number) {
        if (!view || from < view.viewport.from || to > view.viewport.to) return null;
        const a = view.domAtPos(from), b = view.domAtPos(to), r = new Range();
        r.setStart(a.node, a.offset);
        r.setEnd(b.node, b.offset);
        return r;
      },
      top: () => (view ? view.lineBlockAtHeight(view.scrollDOM.getBoundingClientRect().top - view.documentTop).from : 0),
    },
    showMatch(at: number) {
      if (view) view.dispatch({ effects: L!.EditorView.scrollIntoView(at, { y: 'center' }) });
    },
    selectMatch(from: number, to: number) {
      if (!view) return;
      view.focus();
      view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
    },
  };
  return Object.defineProperties(host, Object.getOwnPropertyDescriptors(api)) as typeof host & typeof api;
}
