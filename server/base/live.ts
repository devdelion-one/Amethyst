import fs from 'fs';
import path from 'path';
import { dataDir } from './datadir.ts';
import type { AgentInfo, AskCard, ChatDraft, ChatPlace, ChatReview, Routes, SubSummary } from '../../public/base/types.ts';
import { HttpError, raw } from './http.ts';
import { CALM } from './util.ts';
import { samePath } from './paths.ts';
import { CHAT_IMAGES, isImage } from './mime.ts';
import { channel } from './stream.ts';

type Timer = ReturnType<typeof setTimeout>;
interface Live {
  id: string;
  step?: string;
  kind: string;
  program: string;
  cwd: string;
  title: string;
  status: string;
  line: string;
  at: number;
  started: number;
  due: Timer | null;
  gone: Timer | null;
  pid?: string;
  model?: string;
  session?: string | null;
  am?: number;
  wt?: string | null;
  wtBranch?: string | null;
  subs?: SubSummary[];
  ask?: AskCard | null;
  place?: ChatPlace | null;
  draft?: ChatDraft | null;
  review?: ChatReview | null;
  report?: boolean;
  cacheOff?: boolean;
  note?: string;
  rang?: { at: number; why: string } | null;
  under?: string;
}
type Ev = Record<string, unknown>;
type Out = (ev: Ev) => void;
type Scope = (a: Live) => object | null | undefined | false;
interface Sub {
  out: Out;
  scope: Scope;
}

const list = new Map<string, Live>();
const subs = new Set<Sub>();
const KEEP = 2 * 60e3;

const pub = ({ id, kind, program, title, status, line, model, at, started, session, am, wt, wtBranch, subs, ask, place, draft, review, report, cacheOff, note, rang, step }: Live): Omit<AgentInfo, 'pid' | 'project'> => ({ id, kind, program, title, status, line, model, at, started, session, am, ...(step ? { step } : {}), ...(wt ? { wt } : {}), ...(wtBranch ? { wtBranch } : {}), ...(subs?.length ? { subs } : {}), ...(ask ? { ask } : {}), ...(place ? { place } : {}), ...(draft ? { draft } : {}), ...(review ? { review } : {}), ...(report ? { report } : {}), ...(cacheOff ? { cacheOff } : {}), ...(note ? { note } : {}), ...(rang ? { rang } : {}) });
const lastLine = (s: unknown, n = 140) => String(s || '').split('\n').map((l) => l.trim()).filter(Boolean).pop()?.slice(0, n) || '';

function tell(a: Live) {
  a.due = null;
  if (a.under) return;
  for (const s of subs) {
    const extra = s.scope(a);
    if (extra) s.out({ type: 'agent', agent: { ...pub(a), ...extra } });
  }
}

function set(id: string, patch: Partial<Live>) {
  let a = list.get(id)!;
  const fresh = !a;
  if (fresh) list.set(id, (a = { id, kind: 'chat', program: '', cwd: '', title: '', status: 'starting', line: '', at: Date.now(), started: Date.now(), due: null, gone: null }));
  const was = a.status, asked = a.ask?.id;
  Object.assign(a, patch);
  const moved = a.status !== was;
  if (moved && !(was === 'done' && a.status === 'idle')) a.at = Date.now();
  if (moved && a.status === 'ended') a.gone = setTimeout(() => drop(id), KEEP);
  if (fresh || moved || a.ask?.id !== asked || 'place' in patch || 'draft' in patch || 'review' in patch || 'report' in patch || 'cacheOff' in patch || 'note' in patch || 'step' in patch) {
    clearTimeout(a.due!);
    tell(a);
  } else if (!a.due) a.due = setTimeout(() => tell(a), CALM);
}

function drop(id: string) {
  const a = list.get(id);
  if (!a) return;
  clearTimeout(a.due!);
  clearTimeout(a.gone!);
  list.delete(id);
  for (const s of subs) s.out({ type: 'gone', id });
}

const get = (id: string): any => list.get(id);
const all = () => [...list.values()];

function watch(scope: Scope, out: Out) {
  const agents: object[] = [];
  for (const a of list.values()) {
    if (a.under) continue;
    const extra = scope(a);
    if (extra) agents.push({ ...pub(a), ...extra });
  }
  out({ type: 'all', agents });
  const s = { out, scope };
  subs.add(s);
  return () => subs.delete(s);
}

channel('agents', (_, out, here) => watch(here.scope(), out));

let onSeen: (id?: string) => void = () => {};

const ROUTES: Routes = {
  'GET /api/img': async (_, q, root: string) => {
    const name = String(q!.get('name') || '');
    if (!/^[\w\- ]+\.\w+$/.test(name) || !isImage(name, CHAT_IMAGES)) throw new HttpError(400, 'bad image name');
    const dir = path.join(dataDir(root), 'images');
    let p = path.join(dir, name);
    if (!fs.existsSync(p)) p = path.join(dir, 'unused', name);
    return raw(await fs.promises.readFile(p), p, "default-src 'none'; img-src data:");
  },
  'POST /api/agents/seen': async ({ id, ids, all }, _q, root: string, pid?: string) => {
    const these = all ? [...list.values()].filter((a) => !a.under && (a.pid ? a.pid === pid : !!root && samePath(a.cwd || '', root))) : (Array.isArray(ids) ? ids : [id]).map((x: unknown) => list.get(String(x || '')));
    let cleared = 0;
    for (const a of these) if (a?.status === 'done') (set(a.id, { status: 'idle' }), onSeen(a.id), cleared++);
    return { ok: true, cleared };
  },
};

const setSeen = (fn: (id?: string) => void) => {
  onSeen = fn;
};
export type { Live, Scope };
export { set, drop, get, all, ROUTES, lastLine, setSeen };
