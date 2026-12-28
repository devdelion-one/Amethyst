import { everyName, everyOn } from './every.ts';
import { dragKeys } from './treesel.ts';
import { floorOf } from '../base/links.ts';
import { absOf, levelKey, mode, S } from '../base/model.ts';
import { page } from '../base/page.ts';
import { tell } from '../base/notify.ts';
import { $, isChatTab } from '../base/util.ts';
import { ME, refusedLately, send } from '../base/windows.ts';
import { activate, activeGroup, commit, docTab, fileTab, foreign, giveAway, group, groupById, groupOf, movable, ofFile, openView, orchOn, placeBeside, pull, put, tab, tabById, TYPES, use, W } from './tabs.ts';
import type { Agent } from '../base/stream.ts';
import type { TabGroup } from '../base/types.ts';
import { agentTab, tabIts } from './frames.ts';
import { popOut } from './popout.ts';
import { newFile, newInTab } from './newfile.ts';

type Box = { left: number; top: number; width: number; height: number };
type Drop = { g: TabGroup; at?: number | null; side?: string };
type Spot = Drop & { slot?: boolean; box: Box };

const main = $('#main');
let dragging: string | null = null;
export const draggingTab = () => dragging;

const hint = document.createElement('div');
hint.id = 'drop-hint';
hint.hidden = true;
document.body.append(hint);
function spotAt(e: Pick<DragEvent, 'target' | 'clientX' | 'clientY'>, tabby = !!dragging): Spot | null {
  const el = (e.target as Element).closest?.<HTMLElement>('.grp');
  const g = el && groupById(el.dataset.g!);
  if (!g) return null;
  const bar = (e.target as Element).closest('.tbar');
  if (bar) {
    const tabs = [...bar.querySelectorAll('[data-tab]')];
    const at = tabs.findIndex((x) => {
      const r = x.getBoundingClientRect();
      return e.clientX < r.left + r.width / 2;
    });
    const b = bar.getBoundingClientRect(), i = at < 0 ? tabs.length : at;
    const x = tabs[i] ? tabs[i].getBoundingClientRect().left : tabs.length ? tabs[tabs.length - 1].getBoundingClientRect().right : bar.querySelector('.tabs')!.getBoundingClientRect().left;
    const t = (tabs[i] || tabs.at(-1))?.getBoundingClientRect() || b;
    return { g, at: i, slot: true, box: { left: x - 1.5, top: t.top, width: 3, height: t.height } };
  }
  const b = el!.lastElementChild!.getBoundingClientRect(), r = el!.getBoundingClientRect();
  const x = (e.clientX - b.left) / b.width, y = (e.clientY - b.top) / b.height;
  const edge = Math.min(x, 1 - x, y, 1 - y);
  if (!tabby && edge > 0.4) return { g, at: null, box: r };
  const side = edge === x ? 'left' : edge === 1 - x ? 'right' : edge === y ? 'top' : 'bottom';
  const wide = side === 'left' || side === 'right';
  return { g, side, box: { left: r.left + (side === 'right' ? r.width / 2 : 0), top: r.top + (side === 'bottom' ? r.height / 2 : 0), width: wide ? r.width / 2 : r.width, height: wide ? r.height : r.height / 2 } };
}
const pointAt = (x: number, y: number) => {
  const target = document.elementFromPoint(x, y);
  return target && main.contains(target) ? { target, clientX: x, clientY: y } : null;
};
const panelSpot = (x: number, y: number) => {
  const e = pointAt(x, y);
  return e && spotAt(e, false);
};
export const agentPanel = () =>
  orchOn() && main.offsetParent
    ? {
        over(x: number, y: number) {
          const s = panelSpot(x, y);
          if (!s) return (hint.hidden = true), !!pointAt(x, y);
          Object.assign(hint.style, { left: s.box.left + 'px', top: s.box.top + 'px', width: s.box.width + 'px', height: s.box.height + 'px' });
          hint.classList.toggle('slot', !!s.slot);
          hint.hidden = false;
          return true;
        },
        drop(a: Agent, x: number, y: number) {
          hint.hidden = true;
          const s = panelSpot(x, y);
          if (!s) {
            if (!pointAt(x, y)) return false;
            tell(main, { title: 'Drop it on a tab, a tab bar or a group', ms: 2500 });
            return true;
          }
          const its = tabIts(a), had = s.g.tabs.find(its);
          if (had) return activate(s.g, had), commit(), true;
          const into = s.side ? placeBeside(s.g, group([]), s.side) : groupById(s.g.g) || activeGroup();
          put(into, agentTab(a), s.slot ? s.at : null);
          commit();
          return true;
        },
        hide: () => void (hint.hidden = true),
      }
    : null;
const endDrag = () => {
  dragging = null;
  hint.hidden = true;
};
main.addEventListener('dragstart', (ev) => {
  const e = ev as DragEvent & { target: HTMLElement; dataTransfer: DataTransfer };
  const el = e.target.closest?.<HTMLElement>('[data-tab]');
  if (!el) return;
  dragging = el.dataset.tab!;
  e.dataTransfer.setData('text/plain', 'tab');
  if (movable(dragging)) {
    e.dataTransfer.setData(TAB, JSON.stringify({ from: ME, lvl: levelKey(), tab: tabById(dragging) }));
    e.dataTransfer.setData(lvlType(), '1');
    if (isChatTab(tabById(dragging)!.type)) e.dataTransfer.setData(CHATTAB, '1');
  }
  e.dataTransfer.effectAllowed = 'move';
  el.addEventListener('dragend', (ev: DragEvent) => el.isConnected || document.dispatchEvent(new DragEvent('dragend', ev)), { once: true });
});
const TAB = 'application/x-pm-tab', FILE = 'application/x-pm-file', CHATTAB = 'application/x-pm-chattab';
const fromOther = (e: DragEvent) => (dragging || S.dragging || !W ? null : e.dataTransfer!.types.includes(TAB) ? 'tab' : e.dataTransfer!.types.includes(FILE) ? 'file' : null);
const LVL = 'application/x-pm-lvl-';
const lvlType = (k = levelKey()) => LVL + [...k].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36);
const elsewhere = (e: DragEvent) => e.dataTransfer!.types.some((t) => t.startsWith(LVL)) && !e.dataTransfer!.types.includes(lvlType());
export const FAR_TAB = { title: 'This tab is from another project', line: 'Open that project in this window first' };
const far = () => (everyOn() ? { title: `This window keeps ${everyName()}'s files`, line: 'Open that file in a window of its own project' } : FAR_TAB);
function refuse(over: Element) {
  hint.hidden = true;
  tell(over, far());
  send('refused');
}
const fromTree = (e: DragEvent) => {
  const src = dragging || (e.defaultPrevented && !(e.target as Element).closest?.('.cm-editor')) ? null : S.dragging;
  if ((e.target as Element).closest?.('[data-drop],[data-th]')) return null;
  if (/^(file|link):.*[^/]$/.test(src as string)) return src!.slice(5);
  return src?.startsWith('dir:') ? treeFiles(src)[0] ?? null : null;
};
const treeFiles = (src: string | null) => (/^(file|dir):/.test(src || '') ? dragKeys(src!.slice(src!.indexOf(':') + 1)).filter((p) => S.thoughts.has(p)) : []);
const newDragged = (e: DragEvent) => {
  const k = dragging ? null : S.dragging?.match(/^new:(board|text|md|txt)$/)?.[1];
  return k && !(e.target as Element).closest?.('[data-drop],[data-th],.web') ? k : null;
};
const imagesIntoText = (e: DragEvent) => !!(e.target as Element).closest?.('.takes-images') && [...e.dataTransfer!.items].every((i) => i.kind === 'file' && i.type.startsWith('image/'));
const osFiles = (e: DragEvent) => !dragging && !S.dragging && !!window.amethyst?.pathOf && !!e.dataTransfer?.types.includes('Files') && !imagesIntoText(e) && !(e.target as Element).closest?.('[data-drop]');
const droppedPaths = (e: DragEvent) => [...e.dataTransfer!.files].map((f) => window.amethyst!.pathOf(f)).filter(Boolean);
main.addEventListener('dragover', (ev) => {
  const e = ev as DragEvent & { target: HTMLElement; dataTransfer: DataTransfer };
  const other = fromOther(e), os = osFiles(e);
  if (!dragging && !other && !os && !fromTree(e) && !newDragged(e)) return void (hint.hidden = true);
  const s = spotAt(e, !!dragging || other === 'tab');
  if (!s) return void (hint.hidden = true);
  if (other === 'tab' && elsewhere(e)) return refuse(e.target.closest?.('.grp') || main);
  e.preventDefault();
  e.dataTransfer.dropEffect = os ? 'copy' : 'move';
  Object.assign(hint.style, { left: s.box.left + 'px', top: s.box.top + 'px', width: s.box.width + 'px', height: s.box.height + 'px' });
  hint.classList.toggle('slot', !!s.slot);
  hint.hidden = false;
  clearTimeout(hintGone);
  hintGone = setTimeout(() => (hint.hidden = true), 1000);
});
let hintGone: ReturnType<typeof setTimeout> | undefined;
main.addEventListener('dragleave', (e: DragEvent) => {
  if (!main.contains(e.relatedTarget as Node | null)) hint.hidden = true;
});
addEventListener('blur', () => (hint.hidden = true));
const inMain = new WeakSet<Event>();
main.addEventListener('drop', (e: DragEvent) => {
  inMain.add(e);
  const other = fromOther(e);
  if (other) {
    const s = spotAt(e, other === 'tab');
    endDrag();
    return s && takeOther(e, s);
  }
  if (osFiles(e)) {
    e.preventDefault();
    const s = spotAt(e), paths = droppedPaths(e);
    endDrag();
    if (!s) return;
    let g: TabGroup | null | undefined = null;
    const into = () => (g ||= s.side ? placeBeside(s.g, group([]), s.side) : groupById(s.g.g) || activeGroup());
    return page.openFiles(paths, { into, at: s.side ? null : s.at }, e.target as Element);
  }
  const path = fromTree(e), kind = !path && newDragged(e), many = path ? treeFiles(S.dragging) : [], link = !!S.dragging?.startsWith('link:');
  if (!dragging && !path && !kind) return;
  e.preventDefault();
  const id = dragging, s = spotAt(e);
  endDrag();
  if (!s) return;
  if (id) return dropTab(id, s);
  const into = () => (s.side ? placeBeside(s.g, group([]), s.side) : groupById(s.g.g) || activeGroup());
  if (kind === 'text' || TYPES[kind as string]?.ext) return newFile(null, into, TYPES[kind as string]?.ext);
  if (kind) return newInTab('board', into);
  const paths = (many.length > 1 ? many : [path]).filter((p): p is string => S.thoughts.has(p as string));
  if (!paths.length) {
    const abs = link && path ? (floorOf(path) ? path : absOf(path)) : null;
    return abs ? page.openFiles([abs], { into, at: s.side ? null : s.at }, e.target as Element) : undefined;
  }
  const target = s.side ? placeBeside(s.g, group([]), s.side) : s.g;
  const g = groupById(target.g) ? target : activeGroup();
  let at = s.side ? null : s.at;
  for (const p of paths) {
    const th = S.thoughts.get(p)!;
    const twin = !th.board && !th.file && docTab(p);
    const hit = !twin && docTab(p);
    const t = hit ? hit.t : twin ? tab('text', p) : fileTab(th);
    if (hit) pull(t);
    delete t.preview;
    put(g, t, at);
    if (at != null) at = g.tabs.indexOf(t) + 1;
  }
  commit();
});
document.addEventListener('dragend', (e) => {
  const id = dragging;
  endDrag();
  if (!id || !tabById(id)) return;
  if (e.dataTransfer?.dropEffect === 'move') return giveAway(id);
  const out = e.screenX < window.screenX || e.screenY < window.screenY || e.screenX > window.screenX + window.outerWidth || e.screenY > window.screenY + window.outerHeight;
  if (out && !refusedLately()) popOut(id, e.screenX, e.screenY);
});
function takeOther(e: DragEvent, s: Drop) {
  const into = () => (s.side ? placeBeside(s.g, group([]), s.side) : groupById(s.g.g) || activeGroup());
  let d;
  try {
    d = JSON.parse(e.dataTransfer!.getData(TAB) || e.dataTransfer!.getData(FILE));
  } catch {
    return;
  }
  if (d?.lvl !== levelKey()) return void tell((e.target as Element).closest?.('.grp') || main, { ...far(), ms: 2500 });
  if (d.path) {
    const paths: string[] = (d.paths?.length > 1 ? d.paths : [d.path]).filter((p: string) => S.thoughts.has(p));
    if (!paths.length) return;
    e.preventDefault();
    let g: TabGroup | null | undefined = null, at = s.side ? null : s.at;
    for (const p of paths) {
      const th = S.thoughts.get(p)!, hit = docTab(p);
      if (hit && (th.board || th.file)) {
        if (paths.length === 1) return activate(hit.g, hit.t);
        continue;
      }
      const t = hit ? tab('text', p) : fileTab(th);
      put((g ||= into())!, t, at);
      if (at != null) at = g!.tabs.indexOf(t) + 1;
    }
    return commit();
  }
  const t = foreign(d.tab);
  if (!t) return;
  e.preventDefault();
  if (TYPES[t.type].one) return openView(t.type, into());
  const hit = t.path && ofFile(t) && docTab(t.path);
  if (hit) return activate(hit.g, hit.t);
  put(into(), t, s.side ? null : s.at);
  commit();
}
const ownOut = (e: DragEvent) => dragging && movable(dragging) && S.pid && !main.contains(e.target as Element);
const awayTab = (e: DragEvent) => fromOther(e) === 'tab' && mode() !== 'editor' && !main.contains(e.target as Element);
document.addEventListener('dragover', (e) => {
  if (osFiles(e) && !main.contains(e.target as Element)) {
    e.preventDefault();
    return void (e.dataTransfer!.dropEffect = 'copy');
  }
  const own = ownOut(e);
  if (!own && fromOther(e) === 'tab' && !main.contains(e.target as Element) && elsewhere(e)) return refuse(mode() === 'editor' ? main : $('#decks'));
  if (!own && awayTab(e)) return tell($('#decks'), { title: 'You cannot drop a tab here', line: 'Open the Editor tab first' });
  if (!own && (fromOther(e) !== 'tab' || main.contains(e.target as Element))) return;
  e.preventDefault();
  e.dataTransfer!.dropEffect = 'move';
});
document.addEventListener('dragover', (e) => {
  if (!dragging || e.defaultPrevented) return;
  e.preventDefault();
  e.dataTransfer!.dropEffect = 'move';
});
document.addEventListener('drop', (e) => {
  if (inMain.has(e)) return;
  if (osFiles(e) && !main.contains(e.target as Element)) {
    e.preventDefault();
    return page.openFiles(droppedPaths(e), undefined, e.target as Element);
  }
  if (ownOut(e)) {
    e.preventDefault();
    const id = dragging;
    endDrag();
    return popOut(id!, e.screenX, e.screenY);
  }
  if (dragging) {
    e.preventDefault();
    return endDrag();
  }
  if (fromOther(e) !== 'tab' || main.contains(e.target as Element)) return;
  takeOther(e, { g: activeGroup(), at: null });
});
function dropTab(id: string, s: Spot) {
  const t = tabById(id), from = groupOf(id)!;
  if (!t) return;
  delete t.preview;
  if (s.side) {
    if (from === s.g && from.tabs.length === 1) return;
    const ng = placeBeside(s.g, group([]), s.side);
    pull(t);
    put(ng, t);
  } else if (from === s.g) {
    const i = from.tabs.indexOf(t);
    let at = s.at ?? from.tabs.length;
    if (at > i) at--;
    from.tabs.splice(i, 1);
    from.tabs.splice(at, 0, t);
    from.on = t.id;
    use(from);
  } else {
    pull(t);
    put(s.g, t, s.at);
  }
  commit();
}
