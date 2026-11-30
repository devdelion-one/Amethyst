import { copyItems, pasteItems, removeAsked, selectDir, selectInbox, setSolo, togglePin } from './actions.ts';
import { openThought } from '../editor/editor.ts';
import { goUp, moveWsThoughts, newProject, newWorkspace, projectMenu, switchLevel, switchWorkspace, workspaceMenu } from './levels.ts';
import { web } from '../minds/minds.ts';
import { toggleInbox } from './float.ts';
import { mode, S } from '../base/model.ts';
import { attachToChat } from './modes.ts';
import { openAskBox } from './askbox.ts';
import { docTab, keepTab, openInTab, openView, pageTab, shows } from './tabs.ts';
import { renameRow, treeMenu } from './treemenu.ts';
import { hereOf, openFile } from './open.ts';
import { dragKeys, isOpen, mark, pick, setOpen } from './treesel.ts';
import { roving } from '../base/roving.ts';
import { inMenu } from '../base/controls.ts';
import { $, showErr } from '../base/util.ts';
import { render } from './views.ts';
import { renderTree, treeNear, treeRow } from './tree.ts';
import { refreshNewTabs } from './newtab.ts';

const fromIndex = (el: HTMLElement) => !!el.closest('#tree');
document.addEventListener('click', (e) => {
  const pa = (e.target as HTMLElement).closest<HTMLElement>('#projects [data-pjask]');
  if (pa && !e.shiftKey) return openAskBox(pa.closest<HTMLElement>('[data-pjsel]')!.dataset.pjsel!);
  const el = (e.target as HTMLElement).closest('[data-pinfile],[data-open],[data-everything],[data-toggle],[data-gotoinbox],[data-inbox],[data-dir],[data-view],[data-newproject],[data-movews],[data-up],[data-launch],[data-pjsel],[data-wssel],[data-newws]') as HTMLElement;
  if (!el || el.closest('#modal, .nt-tree') || inMenu(el)) return;
  const d = el.dataset;
  if ('gotoinbox' in d) return treeRow('i')?.scrollIntoView({ block: 'start' });
  if ('pinfile' in d) return togglePin({ kind: 'file', path: d.pinfile! });
  if ('wssel' in d && (e.ctrlKey || e.metaKey)) return window.open(`/app?w=${encodeURIComponent(d.wssel!)}`, '_blank');
  if ('wssel' in d) return switchWorkspace(d.wssel!, el);
  if ('newws' in d) return newWorkspace();
  if ('pjsel' in d && (e.ctrlKey || e.metaKey)) return window.open(`/app?w=${encodeURIComponent(S.wid)}&p=${encodeURIComponent(d.pjsel!)}`, '_blank');
  if ('pjsel' in d) return switchLevel(d.pjsel!, el);
  if ('up' in d) return goUp();
  if ('launch' in d) return switchWorkspace('');
  if ('newproject' in d) return newProject();
  if ('movews' in d) return moveWsThoughts();
  const many = fromIndex(el) && (d.open != null || d.dir != null) && (e.ctrlKey || e.metaKey || e.shiftKey);
  if (many) {
    if (e.shiftKey ? d.open != null && mark(d.open, 'range') : mark((d.open ?? d.dir)!, 'toggle')) renderTree();
    return;
  }
  if (fromIndex(el) && ('open' in d || 'dir' in d || 'inbox' in d)) mark((d.open ?? d.dir)!, 'inbox' in d ? 'clear' : 'one');
  if ('open' in d) {
    const tree = fromIndex(el), docked = !!el.closest('#list, #editor.docked'), tabbed = !!el.closest('#tree, #list, #editor.docked');
    if (tree) {
      pick(d.open!);
      renderTree();
    }
    if (tree && hereOf() === 'quick') return e.detail === 1 ? undefined : openFile(d.open!, 'quick');
    if (e.detail === 2 && tree) return keepTab((pageTab(d.open!) || docTab(d.open!))?.t.id as string);
    if (e.detail === 0 && tree) return openInTab(d.open!, { beside: docked });
    if (shows('mind') && tree) web.zoomTo({ path: d.open! });
    return tabbed ? openInTab(d.open!, { beside: docked, preview: tree }) : openThought(d.open!);
  }
  if ('everything' in d) {
    setSolo(null);
    return render();
  }
  if ('toggle' in d) {
    setOpen(d.toggle!, !isOpen(d.toggle!));
    renderTree();
    return refreshNewTabs();
  }
  if ('inbox' in d) return e.detail === 2 ? toggleInbox() : selectInbox(fromIndex(el), fromIndex(el));
  if ('dir' in d) {
    if (fromIndex(el)) setOpen(d.dir!, !isOpen(d.dir!));
    selectDir(d.dir!, fromIndex(el), fromIndex(el));
    return refreshNewTabs();
  }
  if ('view' in d) return openView(d.view!);
});

const middleOn = (e: MouseEvent) => (e.button === 1 ? ((e.target as HTMLElement).closest?.('#tree [data-open], .nt-tree [data-open]') as HTMLElement | null) : null);
document.addEventListener('mousedown', (e) => middleOn(e) && e.preventDefault());
document.addEventListener('auxclick', (e) => {
  const el = middleOn(e);
  if (!el) return;
  e.preventDefault();
  openFile(el.dataset.open!, 'window');
});

document.addEventListener('contextmenu', (e) => {
  const el = (e.target as HTMLElement).closest?.('[data-open],[data-inbox],[data-dir],[data-pjsel],[data-wssel]') as HTMLElement;
  if (e.ctrlKey && mode() === 'chat' && el?.dataset.open && (e.target as HTMLElement).closest('#tree')) {
    e.preventDefault();
    return attachToChat(el.dataset.open, el);
  }
  if ((e.target as HTMLElement).closest?.('#tree')) return treeMenu(e, el);
  if (!el || !el.closest('#tree, #list, #start, #launch, #projects')) return;
  e.preventDefault();
  const d = el.dataset;
  if (d.wssel) return workspaceMenu(d.wssel, e.clientX, e.clientY);
  if (d.pjsel) return projectMenu(d.pjsel, e.clientX, e.clientY);
  if (d.open) return openThought(d.open);
  if ('inbox' in d) return selectInbox(false, false, true);
  selectDir(d.dir!, false, false, true);
});

const depthOf = (r: HTMLElement) => +r.style.getPropertyValue('--d') || 0;
const foldOf = (r: HTMLElement) => r.querySelector<HTMLElement>('[data-toggle]');
roving($('#tree'), '.ti:not(.note-ti)', {
  idOf: (r) => r.dataset.open ?? r.dataset.dir ?? ('inbox' in r.dataset ? '#inbox' : r.querySelector<HTMLElement>('[data-toggle]')?.dataset.toggle),
  mark: (r: HTMLElement) => {
    const t = foldOf(r);
    r.setAttribute('role', 'treeitem');
    r.setAttribute('aria-level', (depthOf(r) + 1) as unknown as string);
    r.setAttribute('aria-selected', r.classList.contains('on') as unknown as string);
    if (t) r.setAttribute('aria-expanded', t.classList.contains('open') as unknown as string);
  },
  on: {
    Enter: (r) => (r.matches('[data-open],[data-dir],[data-inbox]') ? r.click() : foldOf(r)?.click()),
    ArrowUp: (r, go) => go(treeNear(r, 'up')),
    ArrowDown: (r, go) => go(treeNear(r, 'down')),
    Home: (r, go) => go(treeNear(r, 'home')),
    End: (r, go) => go(treeNear(r, 'end')),
    ArrowRight: (r, go) => {
      const t = foldOf(r);
      if (t && !t.classList.contains('open')) t.click();
      else go(treeNear(r, 'child'));
    },
    ArrowLeft: (r, go) => {
      const t = foldOf(r);
      if (t?.classList.contains('open')) return t.click();
      go(treeNear(r, 'parent'));
    },
    Delete: (r) => removeAsked((r.dataset.open ?? r.dataset.dir)!),
    F2: (r) => renameRow(r),
  },
});
$<HTMLElement>('#tree').addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase(), r = e.target as HTMLElement;
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || !'cxv'.includes(k) || !r.matches?.('.ti:not(.note-ti)')) return;
  const key = (r.dataset.open ?? r.dataset.dir)!;
  e.preventDefault();
  if (k === 'v') return pasteItems(S.thoughts.get(key)?.dir ?? (S.dirs.has(key) ? key : S.ctx)).catch(showErr);
  if (key) copyItems(dragKeys(key).filter(Boolean), k === 'x');
});
roving($('#list'), '.th', {
  idOf: (r) => r.dataset.open,
  mark: (r: HTMLElement) => r.setAttribute('role', 'button'),
  on: { Enter: (r) => r.click(), Delete: (r) => removeAsked(r.dataset.open!) },
});
