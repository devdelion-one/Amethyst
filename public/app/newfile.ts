import { closeEditor, openScratch } from '../editor/editor.ts';
import { emptyBoard } from '../editor/board.ts';
import { api, atWs, levelKey, mode as modeNow, S } from '../base/model.ts';
import { page } from '../base/page.ts';
import { pickFolder } from './folderpick.ts';
import { pref } from '../base/prefs.ts';
import { record } from '../base/undo.ts';
import { baseName, isChatTab, showErr } from '../base/util.ts';
import { popWith, reach } from '../base/windows.ts';
import { activate, activeGroup, browsers, chats, closeTab, commit, findTab, groupById, openInTab, openView, pickFiles, put, tab, terms, TYPES, W } from './tabs.ts';
import type { Where } from './tabs.ts';
import type { TabGroup } from '../base/types.ts';
export async function newInTab(type = 'board', into: TabGroup | Where | null = null, dir = '') {
  if (!W || atWs()) return;
  const name = await page.nameInTree({ dir, kind: type });
  if (!name) return;
  const path = await fileNamed(dir, /\.svg$/i.test(name) ? name : name + '.svg', emptyBoard());
  return path && openInTab(path, { into: (typeof into === 'function' ? into() : into && groupById(into.g)) || null });
}
export async function makeFile(dir: string | null = null, ext = '') {
  if (dir === null) {
    const to = pref('newfile:to');
    dir = to === 'project' ? '' : await pickFolder(ext);
    if (dir === null) return null;
  }
  const name = await page.nameInTree({ dir, kind: 'file', ext });
  return name && name !== ext ? fileNamed(dir, name) : null;
}
export async function fileNamed(dir: string, name: string, content = '') {
  try {
    const r = await api('POST', '/api/file', { dir, name, content });
    record('files', `made “${baseName(r.path)}”`, { ops: [{ op: 'made', path: r.path }] });
    await page.reload();
    return r.path;
  } catch (e) {
    showErr(e);
    return null;
  }
}
export async function newFile(dir: string | null = null, where: Where | null = null, ext = '') {
  if (!W || atWs()) return;
  const path = await makeFile(dir, ext);
  return path && openInTab(path, where ? { into: where() } : {});
}
async function draft(type: string) {
  if (!W) return;
  const hit = findTab((t) => t.type === type);
  if (hit) return hit.g.on === hit.t.id && hit.g === activeGroup() && modeNow() === 'editor' ? closeTab(hit.t.id) : activate(hit.g, hit.t);
  if (await raise(type)) return;
  const mode = type === 'sketch' ? 'board' : 'text';
  return S.open?.scratch && S.open.mode === mode ? closeEditor() : openScratch(null, mode);
}
export const scratch = () => draft('scratch');
export const sketch = () => draft('sketch');
export async function raise(type: string) {
  const n = popWith(levelKey(), type);
  return !!n && (await reach(n, [['raise', {}]]));
}
export function newOfType(type: string, g: TabGroup) {
  if (type === 'open') return pickFiles();
  if (type === 'board') return newInTab(type, g);
  if (type === 'text' || TYPES[type].ext) return newFile(null, () => groupById(g.g), TYPES[type].ext);
  if (type === 'new' || isChatTab(type) || type === 'term' || type === 'browser') {
    const t = tab(type);
    put(g, t);
    const c = commit();
    if (type !== 'new') c.then(() => new Promise(requestAnimationFrame)).then(() => (chats.get(t.id) || terms.get(t.id) || browsers.get(t.id))?.focus());
    return c;
  }
  return openView(type, g);
}
