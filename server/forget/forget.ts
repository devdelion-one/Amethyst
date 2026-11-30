import type { Routes } from '../../public/base/types.ts';
import { HOUR, noteOf } from '../../public/forget/line.ts';
import { HttpError, ID, newId } from '../base/http.ts';
import { cleanForget, cleanForgetList } from '../base/meta.ts';
import type { Root } from '../base/workspaces.ts';

async function change(R: Root, edit: (items: ReturnType<typeof cleanForget>) => unknown[]) {
  R.meta.forget = cleanForget(edit(cleanForget(R.meta.forget)));
  await R.saveMeta();
  return { items: R.meta.forget };
}

export const ROUTES: Routes = {
  'GET /api/forget': async (_b, _q, _r, _p, R: Root) => ({ items: cleanForget(R.meta.forget), list: cleanForgetList(R.meta.forgetList) }),

  'PUT /api/forget-list': async (list, _q, _r, _p, R: Root) => {
    if (!list || typeof list !== 'object') throw new HttpError(400, 'list must be an object');
    R.meta.forgetList = cleanForgetList(list);
    await R.saveMeta();
    return { ok: true };
  },

  'PUT /api/forget': async ({ items }, _q, _r, _p, R: Root) => {
    if (!Array.isArray(items)) throw new HttpError(400, 'items must be a list');
    R.meta.forget = cleanForget(items);
    await R.saveMeta();
    return { ok: true };
  },

  'POST /api/forget/add': async ({ line, id }, _q, _r, _p, R: Root) => {
    const n = noteOf(String(line ?? ''), ID.test(String(id ?? '')) ? String(id) : newId(), '');
    if (!n) throw new HttpError(400, 'line: write what not to forget');
    const [item] = cleanForget([n]);
    return { item, ...(await change(R, (all) => (all.some((x) => x.id === item.id) ? all : [...all, item]))) };
  },

  'POST /api/forget/done': async ({ ids }, _q, _r, _p, R: Root) => {
    if (!Array.isArray(ids)) throw new HttpError(400, 'ids must be a list');
    const gone = new Set(ids.map(String));
    return change(R, (all) => all.filter((x) => !gone.has(x.id)));
  },

  'POST /api/forget/snooze': async ({ id, due }, _q, _r, _p, R: Root) => {
    const at = Number(due);
    return change(R, (all) => all.map((x) => (x.id === String(id ?? '') ? { ...x, due: due != null && Number.isFinite(at) ? at : Date.now() + (x.span || HOUR) } : x)));
  },
};
