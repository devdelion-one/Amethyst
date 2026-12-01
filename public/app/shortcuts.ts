import { bands, colorRow, flyFocus, focusInMenu, ICONS, keepMenu, menuHead, popMenu, subLabel, trayName } from '../base/controls.ts';
import { sortOf } from '../base/files.ts';
import { modeGem, SHORTCUT_ICONS } from '../base/kinds.ts';
import { atWs, levelKey, mode, pageUrl, S, toEditor } from '../base/model.ts';
import { page } from '../base/page.ts';
import { pref, setPref } from '../base/prefs.ts';
import { esc } from '../base/text.ts';
import { col } from '../base/theme.ts';
import { $, store } from '../base/util.ts';
import { setMode } from './modes.ts';
import { openFile } from './open.ts';
import { aim, dashCellAt, dropSlot, railChanged, useShortcuts } from './slots.ts';
import { draggingTab } from './tabdrop.ts';
import { openInTab, tabById } from './tabs.ts';

export type ShortcutHow = 'file' | 'preview' | 'browser';
export type ShortcutWhere = 'closest' | 'quick' | 'window' | 'editor' | 'orch';
export type ShortcutStyle = 'icon' | 'tag' | 'pill';
export type ShortcutIcon = (typeof SHORTCUT_ICONS)[number];

export interface FileShortcut {
  id: string;
  path: string;
  kind: 'file' | 'dir';
  how: ShortcutHow;
  where: ShortcutWhere;
  style: ShortcutStyle;
  icon: ShortcutIcon;
  color?: string | null;
}

const KEY = () => `shortcuts:${levelKey()}`;
const CODE_EXT = new Set(['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'css', 'scss', 'json', 'py', 'rs', 'go', 'c', 'cc', 'cpp', 'h', 'hpp', 'cs', 'java', 'kt', 'rb', 'php', 'sh', 'ps1', 'yaml', 'yml', 'toml', 'xml', 'sql']);
const IMG_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif']);
const ICON_LABEL: Record<ShortcutIcon, string> = { file: 'File', browser: 'Browser', preview: 'Preview', code: 'Code', image: 'Image', folder: 'Folder' };
const HOW_LABEL: Record<ShortcutHow, string> = { file: 'Editor file', preview: 'HTML preview', browser: 'Browser' };
const WHERE_LABEL: Record<ShortcutWhere, string> = { closest: 'Closest window', quick: 'Quick window', window: 'New window', editor: 'Editor', orch: 'Orchestration' };
const STYLE_LABEL: Record<ShortcutStyle, string> = { icon: 'Icon', tag: 'Tag', pill: 'Pill' };

const baseName = (p: string) => p.replace(/\\/g, '/').split('/').filter(Boolean).pop() || p;
const extOf = (p: string) => {
  const n = baseName(p), i = n.lastIndexOf('.');
  return i > 0 ? n.slice(i + 1).toLowerCase() : '';
};
const tagOf = (sc: FileShortcut) => {
  if (sc.kind === 'dir') return 'dir';
  const e = extOf(sc.path);
  if (!e) return 'txt';
  if (e === 'html') return 'htm';
  return e.slice(0, 3);
};
const isPageFile = (p: string) => sortOf(p) === 'page';
const defaultIcon = (p: string, kind: 'file' | 'dir'): ShortcutIcon => {
  if (kind === 'dir') return 'folder';
  const e = extOf(p);
  if (e === 'html' || e === 'htm') return 'browser';
  if (IMG_EXT.has(e)) return 'image';
  if (CODE_EXT.has(e)) return 'code';
  return 'file';
};
const defaultHow = (p: string, kind: 'file' | 'dir'): ShortcutHow => (kind === 'file' && isPageFile(p) ? 'preview' : 'file');
const defaultStyle = (): ShortcutStyle => {
  const v = pref('shortcut:style');
  return v === 'icon' || v === 'tag' || v === 'pill' ? v : 'tag';
};
const defaultWhere = (): ShortcutWhere => {
  const v = pref('shortcut:where');
  return v === 'closest' || v === 'quick' || v === 'window' || v === 'editor' || v === 'orch' ? v : 'closest';
};

export function shortcutsOf(): FileShortcut[] {
  if (atWs()) return [];
  const raw = store.get(KEY(), []);
  return Array.isArray(raw) ? raw : [];
}
function saveShortcuts(list: FileShortcut[]) {
  store.set(KEY(), list);
  railChanged();
}
export function findShortcut(path: string, kind: 'file' | 'dir' = 'file'): FileShortcut | undefined {
  return shortcutsOf().find((s) => s.path === path && s.kind === kind);
}
export const hasShortcut = (path: string, kind: 'file' | 'dir' = 'file') => !!findShortcut(path, kind);
export const shortcutById = (id: string) => shortcutsOf().find((s) => s.id === id);

export function pinShortcut(path: string, { kind = 'file', slot }: { kind?: 'file' | 'dir'; slot?: number | null } = {}): FileShortcut {
  const list = shortcutsOf(), had = list.find((s) => s.path === path && s.kind === kind);
  if (had) return had;
  if (!pref('dash:on')) setPref('dash:on', true);
  const id = Math.random().toString(36).slice(2, 8);
  const sc: FileShortcut = { id, path, kind, how: defaultHow(path, kind), where: defaultWhere(), style: defaultStyle(), icon: defaultIcon(path, kind), color: null };
  aim('sc', slot ?? 0, 'dash');
  saveShortcuts([...list, sc]);
  return sc;
}
export function unpinShortcut(id: string) {
  const list = shortcutsOf(), next = list.filter((s) => s.id !== id);
  if (next.length === list.length) return;
  dropSlot(`sc:${id}`);
  saveShortcuts(next);
}
export function toggleShortcut(path: string, kind: 'file' | 'dir' = 'file') {
  const had = findShortcut(path, kind);
  if (had) unpinShortcut(had.id);
  else pinShortcut(path, { kind });
}
function updateShortcut(id: string, patch: Partial<FileShortcut>) {
  const list = shortcutsOf().map((s) => (s.id === id ? { ...s, ...patch } : s));
  saveShortcuts(list);
}

export function openShortcut(sc: FileShortcut) {
  if (sc.kind === 'dir') {
    page.showSide('explorer', true);
    page.reveal(sc.path);
    return;
  }
  if (sc.how === 'browser') {
    if (pageUrl(sc.path)) return openFile(sc.path, 'browser');
    return openFile(sc.path, 'window', { text: false });
  }
  const text = sc.how === 'file';
  if (sc.where === 'quick') return openFile(sc.path, 'quick', { text });
  if (sc.where === 'window') return openFile(sc.path, 'window', { text });
  if (sc.where === 'editor') {
    toEditor();
    openInTab(sc.path, { text });
    return page.render();
  }
  if (sc.where === 'orch') {
    setMode('orch');
    if (!pref('orch:files')) setPref('orch:files', true);
    openInTab(sc.path, { text });
    return page.render();
  }
  const m = mode();
  if (m === 'orch') {
    if (!pref('orch:files')) setPref('orch:files', true);
    openInTab(sc.path, { text });
    return page.render();
  }
  if (m === 'editor') {
    openInTab(sc.path, { text });
    return page.render();
  }
  openFile(sc.path, 'quick', { text });
}

function btnHtml(sc: FileShortcut): string {
  const name = baseName(sc.path);
  const cStyle = sc.color ? ` style="--ly-c:${esc(col(sc.color))}"` : '';
  const how = sc.kind === 'dir' ? 'Folder' : HOW_LABEL[sc.how];
  const tip = `${name}\n${how} — ${WHERE_LABEL[sc.where]}\n${sc.path}\n\nRight-click to change how it opens, its style, icon or color.`;
  const ic = modeGem(sc.icon);
  if (sc.style === 'pill') {
    return `<button class="sc-btn sc-pill" data-sc="${esc(sc.id)}"${cStyle} title="${esc(tip)}" aria-label="${esc(name)}">${ic}<span class="sc-lbl">${esc(name)}</span></button>`;
  }
  const tag = sc.style === 'tag' ? `<b class="qk-tag sc-tag">${esc(tagOf(sc))}</b>` : '';
  return `<button class="sc-btn" data-sc="${esc(sc.id)}"${cStyle} title="${esc(tip)}" aria-label="${esc(name)}">${ic}${tag}</button>`;
}

function spanFor(ref: string): number {
  const id = ref.slice(3), sc = shortcutById(id);
  if (!sc || sc.style !== 'pill') return 1;
  const len = baseName(sc.path).length;
  return Math.max(3, Math.min(4, Math.ceil((len * 6.5 + 34) / 32)));
}

useShortcuts({
  views: () => (atWs() ? [] : shortcutsOf().map((sc) => ({ kind: 'sc', ref: `sc:${sc.id}`, html: btnHtml(sc), shown: true, g: 'sc', name: baseName(sc.path) }))),
  span: spanFor,
});

let scFly = '';
function shortcutMenu(x: number, y: number, id: string, again = false) {
  const sc = shortcutById(id);
  if (!sc) return;
  if (!again) scFly = '';
  const name = baseName(sc.path);
  const cStyle = sc.color ? ` style="--ly-c:${esc(col(sc.color))}"` : '';
  const glyph = modeGem(sc.icon);
  const head = menuHead(`<i class="sc-mh-ic"${cStyle}>${glyph}</i>`, name);

  const styleSeg = (cur: ShortcutStyle, attr: string) =>
    (['icon', 'tag', 'pill'] as ShortcutStyle[])
      .map((v) => `<button class="as-v${cur === v ? ' on' : ''}" data-${attr}="${v}">${STYLE_LABEL[v]}</button>`)
      .join('');
  const displayHtml =
    subLabel('display') +
    `<div class="as"><span>style</span><span class="as-seg">${styleSeg(sc.style, 'sc-st')}</span></div>` +
    `<div class="as" title="Default style for newly pinned shortcuts"><span>default</span><span class="as-seg">${styleSeg(defaultStyle(), 'sc-defst')}</span></div>`;

  const pageCapable = sc.kind === 'file' && isPageFile(sc.path);
  const howItems: [ShortcutHow, string, string][] = pageCapable
    ? [['file', 'Editor file', 'source'], ['preview', 'HTML preview', 'in-app'], ['browser', 'Browser', 'external']]
    : [['file', 'Editor file', '']];
  const howHtml = sc.kind === 'file'
    ? subLabel('open as') + howItems.map(([k, lbl, d]) => `<button class="mi pick${sc.how === k ? ' on' : ''}" data-sc-how="${k}"><span class="mi-n">${esc(lbl)}</span>${d ? `<span class="d">${esc(d)}</span>` : ''}</button>`).join('')
    : '';

  const whereItems: [ShortcutWhere, string, string][] = [
    ['closest', 'Closest window', 'Editor / Orch'],
    ['quick', 'Quick window', 'floating'],
    ['window', 'New window', ''],
    ['editor', 'Editor', ''],
    ['orch', 'Orchestration', ''],
  ];
  const whereHtml = sc.kind === 'file'
    ? subLabel('open in') + whereItems.map(([k, lbl, d]) => `<button class="mi pick${sc.where === k ? ' on' : ''}" data-sc-where="${k}"><span class="mi-n">${esc(lbl)}</span>${d ? `<span class="d">${esc(d)}</span>` : ''}</button>`).join('')
    : '';

  const colorHtml = colorRow(
    {
      k: 'scc',
      label: 'color',
      tip: "the shortcut's color",
      chip: `<i class="pk-ic sw-ic"${cStyle}>${glyph}</i>`,
      now: sc.color ? trayName(sc.color) : 'default',
      attr: 'sc-color',
      cls: 'sw-ic',
      dfltCls: 'sw-ic',
      dfltTip: "The theme's color. The default.",
      dfltStyle: '',
      style: (h) => `--ly-c:${col(h)}`,
      icon: glyph,
    },
    sc.color || null,
    scFly,
  );
  const iconGrid = SHORTCUT_ICONS.map((k) => `<button class="sw-ic${sc.icon === k ? ' on' : ''}" data-sc-icon="${k}" aria-label="${esc(ICON_LABEL[k])}"${cStyle}>${modeGem(k)}</button>`).join('');
  const iconHtml = colorRow(
    {
      k: 'sci',
      label: 'icon',
      tip: "the shortcut's icon",
      ic: ICONS.modes,
      chip: `<i class="pk-ic sw-ic"${cStyle}>${glyph}</i>`,
      now: ICON_LABEL[sc.icon],
      attr: 'sc-icon',
      cls: '',
      dfltCls: '',
      dfltTip: '',
      dfltStyle: '',
      style: () => '',
      icon: '',
      grid: iconGrid,
    },
    sc.icon,
    scFly,
  );

  const removeHtml = `<button class="mi danger" data-sc-rm="1"><span class="mi-n">Remove shortcut from dashboard</span></button>`;

  const html = head + bands({
    actions: displayHtml + (howHtml ? `<div class="sep"></div>${howHtml}` : '') + (whereHtml ? `<div class="sep"></div>${whereHtml}` : ''),
    options: colorHtml + iconHtml,
    other: removeHtml,
  });

  popMenu(x, y, html, (b) => {
    const d = b.dataset;
    if (d.fly) {
      scFly = scFly === d.fly ? '' : d.fly;
      shortcutMenu(x, y, id, true);
      return scFly ? flyFocus()?.focus() : focusInMenu(`[data-fly="${d.fly}"]`);
    }
    if (d.scSt) {
      updateShortcut(id, { style: d.scSt as ShortcutStyle });
      return shortcutMenu(x, y, id, true);
    }
    if (d.scDefst) {
      setPref('shortcut:style', d.scDefst);
      return shortcutMenu(x, y, id, true);
    }
    if (d.scHow) {
      updateShortcut(id, { how: d.scHow as ShortcutHow });
      return shortcutMenu(x, y, id, true);
    }
    if (d.scWhere) {
      updateShortcut(id, { where: d.scWhere as ShortcutWhere });
      return shortcutMenu(x, y, id, true);
    }
    if (d.scColor != null) {
      updateShortcut(id, { color: d.scColor || null });
      shortcutMenu(x, y, id, true);
      return flyFocus()?.focus();
    }
    if (d.scIcon) {
      updateShortcut(id, { icon: d.scIcon as ShortcutIcon });
      shortcutMenu(x, y, id, true);
      return flyFocus()?.focus();
    }
    if (d.scRm) unpinShortcut(id);
  });
  keepMenu(() => shortcutMenu(x, y, id, true));
}

for (const sel of ['#dash', '#switch']) {
  const el = $<HTMLElement>(sel);
  el.addEventListener('click', (e: MouseEvent) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-sc]');
    if (!b || b.closest('.sl-ghost')) return;
    const sc = shortcutById(b.dataset.sc!);
    if (sc) openShortcut(sc);
  });
  el.addEventListener('contextmenu', (e: MouseEvent) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-sc]');
    if (!b || b.closest('.sl-ghost')) return;
    e.preventDefault();
    e.stopPropagation();
    shortcutMenu(e.clientX, e.clientY, b.dataset.sc!);
  });
}

function draggedTarget(): { path: string; kind: 'file' | 'dir' } | null {
  if (atWs()) return null;
  const tid = draggingTab();
  if (tid) {
    const t = tabById(tid);
    if (t?.path && !t.abs) return { path: t.path, kind: 'file' };
    return null;
  }
  const src = S.dragging;
  if (!src) return null;
  if (src.startsWith('file:')) return { path: src.slice(5), kind: 'file' };
  if (src.startsWith('dir:')) return { path: src.slice(4), kind: 'dir' };
  return null;
}

const dashEl = $<HTMLElement>('#dash');
const dashSlots = $<HTMLElement>('#dash > .slots');
const clearDrop = () => {
  dashSlots.classList.remove('dragging');
  dashSlots.querySelectorAll('.sl-box.hot').forEach((x) => x.classList.remove('hot'));
};
dashEl.addEventListener('dragover', (e: DragEvent) => {
  if (!draggedTarget()) return;
  const hit = dashCellAt(e.clientX);
  if (!hit) return;
  e.preventDefault();
  e.dataTransfer!.dropEffect = 'copy';
  dashSlots.classList.add('dragging');
  dashSlots.querySelectorAll('.sl-box.hot').forEach((x) => x.classList.remove('hot'));
  dashSlots.querySelector(`:scope > .sl-box[data-i="${hit.cell}"]`)?.classList.add('hot');
});
dashEl.addEventListener('dragleave', (e: DragEvent) => {
  if (!dashEl.contains(e.relatedTarget as Node | null)) clearDrop();
});
dashEl.addEventListener('drop', (e: DragEvent) => {
  const drag = draggedTarget();
  const hit = drag ? dashCellAt(e.clientX) : null;
  clearDrop();
  if (!drag || !hit) return;
  e.preventDefault();
  e.stopPropagation();
  pinShortcut(drag.path, { kind: drag.kind, slot: hit.slot });
});
document.addEventListener('dragend', clearDrop);
