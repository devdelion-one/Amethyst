import { fileSaved } from '../base/checkers.ts';
import { pastedImages } from '../base/chips.ts';
import { codeNav, problemMarks } from '../base/codemarks.ts';
import { barParts, codeParts } from '../base/codeparts.ts';
import { barMenu, fileManager, ICONS, miRow, rowIcons } from '../base/controls.ts';
import { SAFE_OPEN } from '../base/files.ts';
import { openReplace } from '../base/findbar.ts';
import { attach, fmtKey } from '../base/fmt.ts';
import { follow as followLink, here, linkMenu, openDefault, showPath } from '../base/follow.ts';
import { span } from '../base/hitch.ts';
import { icon } from '../base/icon.ts';
import { imgLink, imgsIn } from '../base/links.ts';
import { markdown } from '../base/markdown.ts';
import { S, absOf, api, atWs, imgUrl, levelKey, pathShown, projectOf, sizeOf } from '../base/model.ts';
import { notify } from '../base/notify.ts';
import { page } from '../base/page.ts';
import { isOff, onPref, pref } from '../base/prefs.ts';
import { selHide, selShow } from '../base/quote.ts';
import { reviewMarks } from '../base/reviewmarks.ts';
import { follow } from '../base/stream.ts';
import { esc } from '../base/text.ts';
import { atDeco, atFiles, cm, imgChips, lineNumbers, linkDeco, linkUnder, mdLook, projectRel, saveImages } from '../base/textbox.ts';
import type { Lib } from '../base/textbox.ts';
import { langOf } from '../base/theme.ts';
import type { Tab } from '../base/types.ts';
import { record } from '../base/undo.ts';
import { baseName, now, onSelEnd, parentOf, saved, setSave, unsaved } from '../base/util.ts';
import { lockOf, lockText, on, onLock, send } from '../base/windows.ts';
import type { EditorView } from '@codemirror/view';

type Live = { path: string; take(content: string): unknown; dirty(): boolean; text(): string; lock(): void; flush(): Promise<unknown> };
const live = new Set<Live>();
const twins = (x: Live) => [...live].filter((o) => o !== x && o.path === x.path);
on('text', (m) => {
  if (m.kind !== 'text' || m.lvl !== levelKey()) return;
  for (const x of live) if (x.path === m.path) x.take(m.content);
});
on('want', (m) => {
  if (m.lvl !== levelKey()) return;
  const x = [...live].find((o) => o.path === m.path && o.dirty());
  if (x) send('text', { kind: 'text', lvl: m.lvl, path: m.path, content: x.text() });
});
onLock(() => live.forEach((x) => x.lock()));
export const flushTexts = () => Promise.all([...live].map((x) => x.flush()));
export const whenSaved = () => flushTexts();
export function fileCard(abs: string, { size, pic = '', note = '' }: { size?: number | null; pic?: string; note?: string }) {
  const name = baseName(abs), a = esc(abs);
  const open = SAFE_OPEN.test(abs) ? `<button class="outline" data-card="open" data-abs="${a}">open with default app</button>` : '';
  return `<div class="tx-view fcard">${pic}<p><b>${esc(name)}</b> <span class="dim">${esc([size != null && sizeOf(size), note].filter(Boolean).join(', '))}</span></p><p class="dim" data-tip-mono data-tip-cut title="${a}">${a}</p><div class="fc-btns">${open}<button class="outline" data-card="show" data-abs="${a}">show in Explorer</button></div></div>`;
}
document.addEventListener('click', (e) => {
  const b = (e.target as Element).closest('[data-card]') as HTMLElement;
  if (b) (b.dataset.card === 'open' ? openDefault : showPath)(b.dataset.abs!);
});

const barInfo = new WeakMap<HTMLElement, () => { abs: string | null; rel: string | null }>();
const nativePath = (p: string) => (p.includes('\\') ? p.replace(/\//g, '\\') : p);

barMenu('.tx-bar', 'txbar', {
  make: (el) => {
    const info = barInfo.get(el)?.();
    const abs = info?.abs ? nativePath(info.abs) : null;
    const rel = info?.rel && S.thoughts.has(info.rel) ? info.rel : null;
    if (!abs && !rel) return {};
    const fm = fileManager();
    const acts =
      (abs ? miRow('data-txa="show"', ICONS.reveal, `show in ${fm}`, '', 'Opens the folder that holds this file, with the file selected.') : '') +
      (abs && SAFE_OPEN.test(abs) ? miRow('data-txa="open"', icon('subWin'), 'open with default app', '', 'Opens the file in the app your system uses for it.') : '') +
      (rel ? miRow('data-txa="reveal"', ICONS.explorer, 'show in the explorer', '', 'Shows the file in the explorer.') : '') +
      (abs ? miRow('data-txa="copy"', ICONS.copy, 'copy path', '', "Copies the file's full path.") : '');
    return {
      acts,
      onPick: (b) => {
        const k = b.dataset.txa;
        if (k === 'show' && abs) showPath(abs);
        else if (k === 'open' && abs) openDefault(abs);
        else if (k === 'reveal' && rel) page.reveal(rel);
        else if (k === 'copy' && abs) navigator.clipboard?.writeText(abs).then(() => setSave('copied ' + abs), () => setSave('could not copy', true));
      },
    };
  },
});

const hists = new Map<string, { text: string; json: unknown }>();
function histKeep(k: string, text: string, json: unknown) {
  hists.delete(k);
  hists.set(k, { text, json });
  while (hists.size > 30) hists.delete(hists.keys().next().value!);
}
function histTake(k: string, text: string) {
  const h = hists.get(k);
  hists.delete(k);
  return h && h.text === text ? h.json : null;
}

export const txBar = (ext: boolean, md: boolean, path = '') => `<div class="tx-bar"><span class="tx-path">${esc(path)}</span><span class="tx-state dim"></span><span class="tx-rev" hidden></span><span class="grow"></span><span class="tx-disk" hidden></span>${ext ? '<button class="outline tx-move" data-tx="move" hidden>move to project</button>' : ''}${md ? '<button class="outline tx-pv" data-tx="preview" title="Preview\nShows the text as it reads, read only.">preview</button>' : ''}<span class="tx-extra"></span></div>`;
export function createText(tab: Tab, { openFile = (p: string) => page.openInTab(p, { beside: true }) }: { openFile?: (p: string) => unknown } = {}) {
  const el = document.createElement('div');
  el.className = 'textfile';
  const ext = tab.type === 'ext', file = (ext ? tab.abs : tab.path) as string;
  const md = /\.(md|markdown)$/i.test(file);
  el.innerHTML = `${txBar(ext, md)}<div class="tx-wrap"></div>${md ? '<div class="tx-preview ch-ai" hidden><div class="md"></div></div>' : ''}`;
  const $ = (s: string) => el.querySelector(s) as HTMLElement;
  const disk = $('.tx-disk');
  let view = null as EditorView | null, mtime = null as number | null, dirty = false, timer = 0, loading = null as Promise<any> | null, saving = Promise.resolve();
  let writing = 0;
  let quiet = false;
  let wantFocus = false, wantLine = 0;
  let locked = 0, sendTimer = 0;
  let viewed = false, unfollow = null as (() => void) | null;
  let unpref = null as (() => void) | null, stopped = false;
  let keepHist = null as (() => void) | null;
  let marks = null as ReturnType<typeof reviewMarks> | null;
  const absNow = () => (ext ? tab.abs! : absOf(tab.path!));

  const state = (t: string) => ($('.tx-state').textContent = t);
  const text = () => view?.state.doc.toString() ?? '';
  let edits = 0;
  function edited() {
    edits++;
    for (const x of twins(me)) x.take(text());
    clearTimeout(sendTimer);
    if (!ext) sendTimer = setTimeout(() => send('text', { kind: 'text', lvl: levelKey(), path: tab.path, content: text() }), 40);
    dirty = true;
    mark();
    unsaved(el, name());
    page.keepTab(tab.id);
    const line = view!.state.doc.lineAt(view!.state.selection.main.head).number;
    if (!ext) record('typing', `typed in “${name()}” at line ${line}`, { path: tab.path, line });
    state('…');
    clearTimeout(timer);
    timer = setTimeout(save, 800);
  }
  const dropped = (e: DragEvent) => {
    const f = [...(e.dataTransfer?.files || [])];
    return !ext && f.length && f.every((x) => x.type.startsWith('image/')) ? f : null;
  };
  async function addImages(v: EditorView, files: File[], from: number, to: number) {
    if (locked) return;
    const insert = (await saveImages(files, v.dom)).map(imgLink).join('\n'), n = v.state.doc.length;
    if (insert) v.dispatch({ changes: { from: Math.min(from, n), to: Math.min(to, n), insert }, selection: { anchor: Math.min(from, n) + insert.length }, userEvent: 'input.paste' });
  }
  function make(L: Lib, content: string) {
    const fbx = {
      get: () => ({ text: { slice: (a: number, b: number) => view!.state.sliceDoc(Math.max(0, a), Math.min(b, view!.state.doc.length)) }, from: view!.state.selection.main.from, to: view!.state.selection.main.to }),
      put: (from: number, to: number, insert: string, a: number, b: number) => view!.dispatch({ changes: { from, to, insert }, selection: { anchor: a, head: b }, userEvent: 'input' }),
      at() {
        const c = view!.coordsAtPos(view!.state.selection.main.head) || view!.dom.getBoundingClientRect();
        return { x: c.left, y: c.bottom, top: c.top };
      },
    };
    const keys = L.keymap.of([
      { key: 'Mod-b', run: () => fmtKey(fbx, { ctrlKey: true, key: 'b' }) },
      { key: 'Tab', run: L.insertTab, shift: L.indentLess },
      { key: 'Mod-s', preventDefault: true, run: () => ((dirty = true), save(), true) },
      { key: 'Mod-g', preventDefault: true, run: (v) => (L.gotoLine(v), v.dom.querySelector<HTMLInputElement>('.cm-goto-line input')?.select(), true) },
      { key: 'Mod-h', preventDefault: true, run: (v) => openReplace(L, v) },
    ]);
    const mentions = !ext && /\.(md|markdown|txt)$/i.test(name());
    const linkTo = (v: EditorView, e: MouseEvent) => {
      const hit = linkUnder(v, e, mentions);
      return hit && (hit.kind === 'at' ? here(hit.href) : here(hit.href, parentOf(ext ? tab.abs!.replace(/\\/g, '/') : tab.path!)));
    };
    marks = reviewMarks(L, absNow, (t: string) => Object.assign($('.tx-rev'), { hidden: !t, textContent: t }));
    const extensions = [
      keys,
      L.codeSetup,
      lineNumbers(L, true),
      marks.ext,
      L.languageFor(name()),
      problemMarks(L, name(), absNow),
      codeParts(L, name(), absNow),
      L.look,
      L.EditorView.lineWrapping,
      L.EditorView.updateListener.of((u) => {
        if (u.docChanged && !quiet) edited();
        if (u.focusChanged && !u.view.hasFocus) save();
      }),
      L.EditorState.transactionFilter.of((tr) => (locked && tr.docChanged && !quiet ? [] : tr)),
      L.EditorView.domEventHandlers({
        paste(e, v) {
          const files = ext ? [] : pastedImages(e);
          if (!files.length || imgsIn(e.clipboardData!.getData('text/plain')).length) return false;
          e.preventDefault();
          const { from, to } = v.state.selection.main;
          addImages(v, files, from, to);
          return true;
        },
        dragover(e) {
          if (!ext && [...(e.dataTransfer?.items || [])].some((i) => i.kind === 'file' && i.type.startsWith('image/'))) e.preventDefault();
          return false;
        },
        drop(e, v) {
          const files = dropped(e);
          if (files) {
            e.preventDefault();
            const at = v.posAtCoords({ x: e.clientX, y: e.clientY }) ?? v.state.doc.length;
            addImages(v, files, at, at);
            return true;
          }
          return ['application/x-pm-tab', 'application/x-pm-file', 'Files'].some((k) => e.dataTransfer?.types.includes(k));
        },
        mousedown(e, v) {
          if (e.button !== 0 || !(e.ctrlKey || e.metaKey)) return false;
          const to = linkTo(v, e);
          if (!to) return false;
          e.preventDefault();
          return followLink(to, { out: e.shiftKey, openFile });
        },
        contextmenu(e, v) {
          const to = linkTo(v, e);
          return !!to && linkMenu(e, to, { openFile });
        },
      }),
      linkDeco(L),
      codeNav(L, name(), absNow),
      mentions ? [atDeco(L), atFiles(L)] : [],
      ext ? [] : imgChips(L),
      /\.(md|markdown)$/i.test(name()) ? mdLook(L) : [],
    ];
    const mod = (e: MouseEvent | KeyboardEvent) => view?.contentDOM.classList.toggle('pm-mod', e.ctrlKey || e.metaKey);
    $('.tx-wrap').dataset.lang = langOf(name());
    $('.tx-wrap').classList.toggle('prose', /\.(md|markdown|txt)$/i.test(name()));
    const hk = ext ? 'ext:' + tab.abs : levelKey() + ':' + tab.path, was = histTake(hk, content);
    keepHist = () => view && histKeep(hk, view.state.doc.toString(), view.state.toJSON({ history: L.historyField }));
    const start = () => {
      try {
        if (was) return L.EditorState.fromJSON(was, { extensions }, { history: L.historyField });
      } catch {}
      return L.EditorState.create({ doc: content, extensions });
    };
    view = span('editor.file built', () => new L.EditorView({ parent: $('.tx-wrap'), state: start() }));
    marks.attach(view);
    view.dom.classList.toggle('takes-images', !ext);
    (fbx as typeof fbx & { el?: HTMLElement }).el = view.dom;
    attach(fbx, { keys: false });
    const sel = {
      el: view.dom,
      joins: true,
      get() {
        const { from, to } = view!.state.selection.main, text = view!.state.sliceDoc(from, to);
        if (!view!.hasFocus || !text.trim()) return null;
        const doc = view!.state.doc, a = doc.lineAt(from).number, e = doc.lineAt(to), b = e.from === to && e.number > a ? e.number - 1 : e.number;
        return { text: text.replace(/\n+$/, ''), from: `${ext ? tab.abs!.replace(/\\/g, '/') : tab.path}:${a === b ? a : `${a}-${b}`}` };
      },
      at: fbx.at,
      clear: () => view!.dispatch({ selection: { anchor: view!.state.selection.main.head } }),
    };
    const later = () => setTimeout(() => selShow(sel), 0);
    view.dom.addEventListener('keyup', later);
    onSelEnd(view.dom, later);
    view!.dom.addEventListener('focusout', () => setTimeout(() => !view!.dom.contains(document.activeElement) && selHide(sel), 0));
    for (const ev of ['mousemove', 'keydown', 'keyup'] as const) view.dom.addEventListener(ev, mod);
    view!.dom.addEventListener('mouseleave', () => view!.contentDOM.classList.remove('pm-mod'));
    if (wantFocus) view.focus();
    if (wantLine) goLine(wantLine);
    const twin = twins(me).find((x) => x.text());
    if (twin) put(twin.text());
    else if (!ext) send('want', { lvl: levelKey(), path: tab.path });
    if (pv) paint();
  }
  function put(content: string) {
    const old = text();
    let a = 0, b = 0;
    while (a < old.length && a < content.length && old[a] === content[a]) a++;
    while (b < old.length - a && b < content.length - a && old[old.length - 1 - b] === content[content.length - 1 - b]) b++;
    if (a === old.length && a === content.length) return false;
    quiet = true;
    view!.dispatch({ changes: { from: a, to: old.length - b, insert: content.slice(a, content.length - b) } });
    quiet = false;
    if (pv) paint();
    return true;
  }
  function viewer(r: { mtime: number; kind: string; size: number; why?: string }) {
    viewed = true;
    mtime = r.mtime;
    state('');
    const img = r.kind === 'image' ? `<img class="pboard" src="/api/ext/raw?path=${encodeURIComponent(file)}&v=${r.mtime}" alt="" draggable="false">` : '';
    $('.tx-wrap').innerHTML = fileCard(file, { size: r.size, pic: img, note: r.why });
  }
  async function load(discard = false) {
    loading = api('GET', (ext ? '/api/ext' : '/api/file') + '?path=' + encodeURIComponent(file));
    const was = edits;
    try {
      const [L, r] = await Promise.all([cm(), loading]);
      if (stopped) return (loading = null), false;
      if (ext && r.kind !== 'text') {
        loading = null;
        return void viewer(r);
      }
      if (dirty && !discard) {
        if (mtime == null && r.mtime != null) mtime = r.mtime;
        loading = null;
        return ask();
      }
      if (edits !== was && !discard) {
        if (mtime == null && r.mtime != null) mtime = r.mtime;
        loading = null;
        return false;
      }
      const changed = view ? put(r.content) : (make(L, r.content), false);
      mtime = r.mtime ?? null;
      dirty = false;
      mark();
      saved(el);
      disk.hidden = true;
      state('');
      loading = null;
      return changed;
    } catch (e: any) {
      view?.destroy();
      view = null;
      state(e.message);
    }
    loading = null;
    return false;
  }
  function save(force = false) {
    clearTimeout(timer);
    if (!dirty || !view) return saving;
    const content = text();
    dirty = false;
    writing++;
    saving = saving.then(async () => {
      try {
        const pid = S.pid;
        const r = await api('PUT', ext ? '/api/ext' : '/api/file', { path: file, content, mtime: force ? undefined : mtime ?? undefined }, pid);
        if (!ext) fileSaved(pid, file);
        mtime = r.mtime ?? mtime;
        disk.hidden = true;
        state('saved ' + now());
        saved(el);
        mark();
        if (dirty) unsaved(el, name());
      } catch (e: any) {
        dirty = true;
        state('not saved');
        if (e.status === 409) {
          ask();
          unsaved(el, name(), e);
        } else unsaved(el, name(), e, stopped ? null : () => save());
        if (stopped) {
          notify(
            e.status === 409
              ? `<b>${esc(name())}</b> changed on disk — your edits were not saved.`
              : `<b>${esc(name())}</b> could not be saved: ${esc(e?.message || 'write error')}`,
            { ms: 10000 },
          );
        }
      } finally {
        writing--;
      }
    });
    return saving;
  }
  const name = () => baseName(file);
  const barOffs = barParts($('.tx-extra'), name(), absNow);
  const mark = () => document.querySelector(`.tab[data-tab="${tab.id}"]`)?.toggleAttribute('data-dirty', dirty && pref('tabdirty:on'));
  function goLine(n: number) {
    if (!view) return (wantLine = n);
    const l = view.state.doc.line(Math.max(1, Math.min(n, view.state.doc.lines)));
    const box = view.scrollDOM.getBoundingClientRect(), at = view.coordsAtPos(l.from);
    const seen = !!at && at.top >= box.top && at.bottom <= box.bottom;
    const EV = view.constructor as typeof EditorView;
    view.dispatch({ selection: { anchor: l.from }, effects: seen ? [] : EV.scrollIntoView(l.from, { y: 'center' }) });
    view.focus();
  }
  function ask() {
    disk.innerHTML = `${esc(name())} changed on disk <button class="outline" data-tx="reload">reload it</button><button class="quiet" data-tx="keep">keep mine</button>`;
    disk.hidden = false;
    state('not saved');
  }

  let pv = false, pvTop = 0;
  const base = () => parentOf(ext ? file.replace(/\\/g, '/') : tab.path!);
  const pvImg = (src: string, alt = '') => {
    const t = ext || /^[a-z][a-z\d+.-]*:/i.test(src) ? null : here(src, base());
    const rel = /^\.amethyst\//.test(src) ? src : t?.rel;
    return rel ? `<img src="${esc(imgUrl(rel))}" alt="${esc(alt)}">` : null;
  };
  function paint() {
    $('.tx-preview .md').innerHTML = markdown(text(), {
      front: true,
      link: (href, html) => `<a href="#" data-lk="${esc(href)}">${html}</a>`,
      image: (src, alt) => pvImg(src, alt),
      imgPath: (rel) => pvImg(rel) as string,
    });
  }
  function showPreview(on: boolean) {
    on = md && on && !isOff('txbar:off', 'preview');
    if (on === pv) return;
    const wrap = $('.tx-wrap'), box = $('.tx-preview');
    if (on) pvTop = view?.scrollDOM.scrollTop ?? 0;
    pv = on;
    if (on) paint();
    wrap.hidden = on;
    box.hidden = !on;
    $('.tx-pv').classList.toggle('on', on);
    $('.tx-pv').setAttribute('aria-pressed', String(on));
    if (!on && view) view.scrollDOM.scrollTop = pvTop;
  }
  unpref = onPref('txbar:off', () => {
    if (ext) moveBtn();
    if (!md) return;
    $('.tx-pv').hidden = isOff('txbar:off', 'preview');
    if (isOff('txbar:off', 'preview')) showPreview(false);
  });
  if (md) {
    $('.tx-pv').hidden = isOff('txbar:off', 'preview');
    $('.tx-preview').addEventListener('click', (e) => {
      const a = (e.target as Element).closest<HTMLElement>('[data-lk]');
      if (!a) return;
      e.preventDefault();
      const href = a.dataset.lk!;
      if (href.startsWith('#')) return void [...$('.tx-preview').querySelectorAll<HTMLElement>('[data-anchor]')].find((h) => h.dataset.anchor === decodeURIComponent(href.slice(1)))?.scrollIntoView();
      const to = here(href, base());
      if (to) followLink(to, { out: e.shiftKey, openFile });
    });
  }

  function moveBtn() {
    const b = $('.tx-move'), none = !S.projects.some((p) => !p.missing);
    b.hidden = !atWs() || isOff('txbar:off', 'move') || S.projects.some((p) => projectRel(file, p.path) != null);
    b.classList.toggle('off', none);
    if (none) b.title = 'Move into a project\nThis workspace has no project yet to move the file into.'; else b.removeAttribute('title');
  }

  el.addEventListener('click', async (e) => {
    if ((e.target as Element).closest('.tx-path')) {
      const abs = absNow();
      if (abs) showPath(abs);
      return;
    }
    const b = (e.target as Element).closest('[data-tx]') as HTMLElement;
    if (b?.dataset.tx === 'preview') {
      showPreview(!pv);
      if (!pv) view?.focus();
    }
    if (b?.dataset.tx === 'move') {
      await save();
      if (!dirty) page.moveExt(tab);
    }
    if (b?.dataset.tx === 'reload') {
      clearTimeout(timer);
      load(true);
    }
    if (b?.dataset.tx === 'keep') {
      dirty = true;
      save(true);
    }
  });

  barInfo.set($('.tx-bar'), () => {
    const abs = absNow();
    const rel = !ext ? tab.path! : projectRel(file, projectOf(S.pid)?.path);
    return { abs, rel };
  });
  const pathEl = $('.tx-path');
  pathEl.textContent = ext ? file : pathShown(file);
  pathEl.setAttribute('data-tip-mono', '');
  pathEl.title = `${ext ? file : pathShown(file)}\nClick to show in ${fileManager()}.\n\nRight-click for more actions.`;
  if (ext) {
    unfollow = follow({ path: file }, (e) => {
      if (e.mtime == null) state('not on the disk');
      else if (view || viewed) seen({ mtime: e.mtime });
      else load();
    });
  }
  load();

  const me = {
    path: file,
    text,
    dirty: () => dirty,
    flush: () => save(),
    take: (content: string) => view && put(content),
    lock() {
      locked = lockOf(levelKey(), tab.path as string);
      $('.tx-wrap').classList.toggle('locked', !!locked);
      $('.tx-wrap').dataset.lock = locked ? lockText(locked) : '';
    },
  };
  live.add(me);
  me.lock();

  function seen(th: { mtime?: number | null } | null | undefined) {
    if (!th || loading || writing || mtime == null || !th.mtime || Math.abs(th.mtime - mtime) < 2) return;
    if (!dirty) return load();
    ask();
  }

  return {
    el,
    seen,
    moveBtn,
    focus: () => (view ? view.focus() : (wantFocus = true)),
    goLine,
    text,
    dirty: () => dirty,
    flush: () => save(),
    topLine: () => (view ? view.state.doc.lineAt(view.lineBlockAtHeight(view.scrollDOM.scrollTop).from).number - 1 : 0),
    stop: () => {
      for (const off of barOffs) off();
      marks?.stop();
      live.delete(me);
      unfollow?.();
      unpref?.();
      stopped = true;
      const s = save();
      keepHist?.();
      view?.destroy();
      return s;
    },
  };
}

rowIcons({
  'txbar:off:preview': () => '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8s-2.5 4.5-6.5 4.5S1.5 8 1.5 8zM8 6a2 2 0 1 0 0 4a2 2 0 1 0 0-4z"/></svg>',
  'txbar:off:move': () => '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 4h4.5l1.5 1.5h7v8h-13zM5 9.5h5M8 7.5l2 2-2 2"/></svg>',
});
