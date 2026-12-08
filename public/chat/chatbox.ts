import { fmtKey } from '../base/fmt.ts';
import { span } from '../base/hitch.ts';
import { IMG_MD } from '../base/links.ts';
import { cm, fileChips, imgChips, pathChips, quoteChips } from '../base/textbox.ts';
import type { ChipActs, Lib } from '../base/textbox.ts';
import { showErr } from '../base/util.ts';
import type { Compartment } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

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
