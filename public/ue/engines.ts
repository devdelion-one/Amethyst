import { ask } from '../base/dialog.ts';
import { api } from '../base/model.ts';
import { page } from '../base/page.ts';
import { showErr, store } from '../base/util.ts';
import { refreshChecks, setUht } from './checks.ts';
import { call, desk, st } from './uestate.ts';
import type { Engine, Where } from './uestate.ts';

let engs: Engine[] | null = null;
export const ueEngines = () => engs;
export async function lookEngines(again = false) {
  try {
    engs = (await api('POST', '/api/ue/engines', { again })).engines;
  } catch (e) {
    engs = [];
    showErr(e);
  }
  if (again) refreshChecks();
  page.renderSettings?.();
}
export async function changeEngines(body: { add?: string; remove?: string; ok?: string; uproject?: string }, at: Where | null = null) {
  let ok = false;
  try {
    engs = (await (at ? api('POST', '/api/ue/engines', body, at.pid, at.wid) : api('POST', '/api/ue/engines', body))).engines;
    ok = true;
    refreshChecks();
    store.set('ue:engines', Date.now());
  } catch (e) {
    showErr(e);
  }
  page.renderSettings?.();
  return ok;
}
export async function addEngine() {
  const dir = desk?.pickFolder ? await desk.pickFolder({ title: 'the Unreal Engine folder (the one with Engine in it)' }) : await ask({ title: 'Unreal Engine folder', text: 'Its full path: the folder with Engine in it.', placeholder: 'E:\\Unreal Engine\\UE_5.7' });
  if (dir) changeEngines({ add: String(dir) });
}

type Index = { state: string; version: string; done: number; total: number; built: number; names: number; error: string | null; engine?: string };
let index: Index | null = null, indexKey = '', indexAsked = '', indexSoon = 0;
export async function runUht() {
  try {
    setUht(await call('POST', '/api/ue/uht', { uproject: st.choice.uproject, engine: st.choice.engine, run: true }));
  } catch (e) {
    showErr(e);
  }
}

export const ueIndex = () => {
  if (st.key && indexAsked !== st.key) lookIndex();
  return indexKey === st.key ? index : null;
};
export async function lookIndex(rebuild = false) {
  const key = (indexAsked = st.key);
  clearTimeout(indexSoon);
  const was = index?.state;
  try {
    const r = await call('POST', '/api/ue/index', { uproject: st.choice.uproject, engine: st.choice.engine, rebuild });
    if (key !== st.key) return;
    index = r.index ? { ...r.index, engine: r.engine } : null;
    indexKey = key;
  } catch (e) {
    if (rebuild) showErr(e);
  }
  if (index?.state === 'building') indexSoon = setTimeout(() => lookIndex(), 1000) as unknown as number;
  if (was === 'building' && index?.state === 'ready') refreshChecks();
  page.renderSettings?.();
}
