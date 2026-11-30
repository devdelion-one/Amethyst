import { CHATS, store } from './util.ts';

export const SCHEMA = 1;

const QUICK_PJ = ['folder', 'file', 'md', 'txt'];
const QUICKABLE_PJ = ['folder', 'file', 'md', 'txt', 'board', 'term', 'browser'];
const localSpot = (s: number) => (s < 0 ? -1 - s : s);

function shownQuickPj(): string[] {
  const pinned: string[] = (store.get('quick', {})?.pj ?? QUICK_PJ).filter((k: string) => QUICKABLE_PJ.includes(k));
  const saved: string[] = (store.get('quick:order', {})?.pj ?? pinned).filter((k: string) => QUICKABLE_PJ.includes(k));
  const order = [...saved, ...QUICKABLE_PJ.filter((k) => !saved.includes(k))];
  return order.filter((k) => pinned.includes(k));
}

export function migrateStore(): boolean {
  if ((Number(store.get('schema', 0)) || 0) >= SCHEMA) return false;
  if (store.keys().length === 0) {
    store.set('schema', SCHEMA);
    return false;
  }

  if (store.get('wk:split', null) === null) {
    if (store.get('switch:wkOn', null) === false && store.get('edWork', null) === null) store.set('edWork', false);
    store.set('wk:split', true);
  }

  const ws = store.get('wspage:off', null), gone = ['branch', 'changed', 'agents', 'opened'];
  if (Array.isArray(ws) && ws.some((x) => gone.includes(x))) store.set('wspage:off', ws.filter((x) => !gone.includes(x)));

  if (store.get('work:mark', null) === 'still') {
    store.set('work:mark', 'star');
    store.set('work:moves', false);
  }

  const wasAgent = store.get('quickAgent:type', null);
  if (typeof wasAgent === 'string' && store.get('agent:pin', null) === null) {
    if (CHATS.some(([k]) => k === wasAgent)) store.set('agent:pin', { same: false, all: '', at: { quick: wasAgent } });
    store.del('quickAgent:type');
  }

  if (store.get('orch:folderBtn', null) == null && typeof store.get('orch:parkBtn', null) === 'boolean') store.set('orch:folderBtn', store.get('orch:parkBtn', true));

  const bt = store.get('browserTools', null);
  if (bt?.hidden) {
    if (store.get('br:off', null) === null) store.set('br:off', ['inspect', 'paint', 'to']);
    store.set('browserTools', { ...bt, hidden: false });
  }

  const savedTheme = store.text('theme3');
  if (savedTheme === 'ink-blue' || savedTheme === 'paper-blue') {
    store.setText('theme3', savedTheme === 'ink-blue' ? 'ink' : 'paper');
    const savedLook = store.get('look', null);
    if (!savedLook?.accent) store.set('look', { size: 13, chat: 100, bright: 100, strength: 100, winbar: '', ...(savedLook && typeof savedLook === 'object' ? savedLook : {}), accent: '#3b82f6' });
  }

  const dockOrder1 = store.get('dock:order', null);
  if (!store.get('dock:update816', false) && Array.isArray(dockOrder1)) {
    store.set('dock:update816', true);
    const order = dockOrder1.filter((k: string) => k !== 'update'), at = order.indexOf('settings');
    order.splice(at < 0 ? order.length : at, 0, 'update');
    store.set('dock:order', order);
  }

  const dockOrder2 = store.get('dock:order', null);
  if (!store.get('dock:keys1072', false) && Array.isArray(dockOrder2)) {
    store.set('dock:keys1072', true);
    const order = dockOrder2.filter((k: string) => k !== 'keys'), at = order.indexOf('settings');
    order.splice(at < 0 ? order.length : at, 0, 'keys');
    store.set('dock:order', order);
  }

  if (!Number(store.get('orch:cw', 0)) && store.get('orch:w', 0)) {
    store.set('orch:cw', Math.max(320, Number(store.get('orch:w', 0)) - 276));
    store.del('orch:w');
  }

  if (store.get('orch:order', null) === null && store.get('orch:side', null) != null) {
    const left = store.get('orch:side', null) === 'left';
    store.del('orch:side');
    if (left) store.set('orch:order', ['files', 'chat', 'list']);
  }

  for (const key of store.keys()) {
    if (!/^switch:rail(?:@\d+)?$/.test(key)) continue;
    const at = store.get(key, null);
    if (!at || typeof at !== 'object' || !('btn:quick' in at)) continue;
    const next = { ...at };
    const s = next['btn:quick'];
    delete next['btn:quick'];
    if (Number.isInteger(s) && !Object.keys(next).some((k) => k.startsWith('pin:'))) {
      const g = shownQuickPj();
      g.forEach((k, i) => (next[`pin:${k}`] = s < 0 ? -(localSpot(s) + g.length - 1 - i) - 1 : s + i));
    }
    store.set(key, next);
  }

  store.set('schema', SCHEMA);
  return true;
}

migrateStore();
