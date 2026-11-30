import { addChecker, checksChanged } from '../base/checkers.ts';
import { api, projectOf, S } from '../base/model.ts';
import { page } from '../base/page.ts';
import { onPref, pref } from '../base/prefs.ts';
import { quietly, setSave } from '../base/util.ts';
import { checkUnreal, rpcDefs, rpcs } from './check.ts';
import type { Known as Names, Parent, Rpc } from './check.ts';
import { codeName, goToMember, goToName, keyOf, memberOptions, nameCard, norm, selfOptions, STALE, ue } from './nav.ts';
import { specAt, specCard, specOptions } from './specifiers.ts';
import type { Docs } from './specifiers.ts';
import { getChoice, hooks, invalidateChoice, isUnreal, rememberUnreal, st } from './uestate.ts';
import type { Uht } from './uestate.ts';

export type { Uht };

type BuildProblem = { sev: string; file: string; line: number; col: number; code: string; text: string };
let build: { run: number; list: BuildProblem[] } = { run: 0, list: [] };
const anchors = new Map<string, string>();
let soon = 0;

export function setBuildProblems(run: number, list: BuildProblem[]) {
  if (run !== build.run) anchors.clear();
  const was = build;
  build = { run, list: list.filter((p) => p.file && p.line > 0) };
  if (was.run === run && was.list.length === build.list.length) return;
  clearTimeout(soon);
  soon = setTimeout(checksChanged, 150) as unknown as number;
}

function nearest(lines: string[], i0: number, want: string): number {
  if (lines[i0] === want) return i0;
  if (!want.trim()) return -1;
  for (let d = 1; d <= 400; d++) {
    if (lines[i0 - d] === want) return i0 - d;
    if (lines[i0 + d] === want) return i0 + d;
  }
  return -1;
}

let uhtNow: Uht | null = null;
const uhtAnchors = new Map<string, string>();

export function setUht(v: Uht | null) {
  if (v?.last?.at !== uhtNow?.last?.at) uhtAnchors.clear();
  const redraw = v?.last?.at !== uhtNow?.last?.at;
  uhtNow = v;
  if (redraw) checksChanged();
  page.renderSettings?.();
}
export const ueUht = () => uhtNow;

function placeBuild(text: string, abs: string | null, list = build.list, marks = anchors, source = 'build') {
  if (!abs || !list.length) return [];
  const me = norm(abs), mine = list.filter((p) => norm(p.file) === me);
  if (!mine.length) return [];
  const lines = text.split('\n'), starts: number[] = [];
  for (let i = 0, at = 0; i < lines.length; at += lines[i].length + 1, i++) starts.push(at);
  const out = [];
  for (const p of mine) {
    const key = `${me}|${p.line}`;
    let want = marks.get(key);
    if (want == null) {
      if (p.line > lines.length) continue;
      want = lines[p.line - 1];
      marks.set(key, want);
    }
    const i = nearest(lines, Math.min(p.line - 1, lines.length - 1), want);
    if (i < 0) continue;
    const ls = starts[i], le = ls + lines[i].length, indent = lines[i].length - lines[i].trimStart().length;
    const from = Math.min(le, ls + (p.col > 0 ? p.col - 1 : indent));
    out.push({
      from,
      to: le,
      severity: p.sev === 'error' ? 'error' : 'warning',
      source,
      message: `${p.code ? p.code + ': ' : ''}${p.text}`,
      actions: pref('ue:ask') ? [{ name: 'Ask the agent', run: () => askAgent(p) }] : [],
    });
  }
  return out;
}

export async function askAgent(p: BuildProblem) {
  const root = norm(projectOf(S.pid)?.path || ''), file = p.file.replace(/\\/g, '/');
  const rel = root && norm(file).startsWith(root + '/') ? file.slice(root.length + 1) : file;
  const what = p.sev === 'error' ? 'error' : 'warning';
  const who = await page.toChat?.({ text: `Fix this build ${what}${p.code ? ' ' + p.code : ''}: ${p.text}`, from: p.line ? `${rel}:${p.line}` : rel });
  if (who) setSave(`build ${what} added to ${who}: write what you want, then send`);
}

type Known = { busy?: boolean; unreal?: boolean; tables?: Record<string, string[]> | null; docs?: Docs };
const known = new Map<string, Known>();

async function load(key: string, pid: string, wid: string) {
  known.set(key, { busy: true });
  try {
    if (st.info && st.key === key && !isUnreal(pid, wid)) {
      known.set(key, { unreal: false, tables: null });
    } else {
      const choice = await getChoice(pid, wid);
      const r = await api('POST', '/api/ue/specs', { uproject: choice.uproject || '', engine: choice.engine || '' }, pid, wid);
      const ok = !['none', 'bad-json', 'os'].includes(r.why);
      rememberUnreal(key, !['none', 'os'].includes(r.why));
      known.set(key, { unreal: ok, tables: r.tables || null, docs: r.docs || {} });
    }
  } catch {
    known.set(key, { unreal: false, tables: null });
  }
  checksChanged();
  page.renderSettings?.();
}

function project() {
  if (!S.pid) return null;
  const key = keyOf();
  const k = known.get(key);
  if (!k) loading.set(key, load(key, S.pid, S.wid || ''));
  return k && !k.busy ? k : null;
}

const loading = new Map<string, Promise<void>>();
async function projectNow() {
  const p = project();
  if (p || !S.pid) return p;
  await loading.get(keyOf());
  return project();
}

type Answers = { types: Map<string, { ok: boolean; near?: string; at: number }>; macros: Map<string, { ok: boolean; at: number }>; parents: Map<string, { r: Parent; at: number }>; api: Map<string, string | null>; busy: boolean; again: number };
const PARENTS = 10000;
const answers = new Map<string, Answers>();
const RETRY = 3000;

function answersFor(key: string) {
  let a = answers.get(key);
  if (!a) answers.set(key, (a = { types: new Map(), macros: new Map(), parents: new Map(), api: new Map(), busy: false, again: 0 }));
  return a;
}

function names(abs: string | null): Names {
  const a = answersFor(keyOf()), now = Date.now();
  const fresh = (r: { ok: boolean; at: number } | undefined) => (r && (r.ok || now - r.at < STALE) ? r : undefined);
  const file = abs || '';
  return {
    type: (n) => fresh(a.types.get(n)),
    macro: (n) => fresh(a.macros.get(n))?.ok,
    api: a.api.has(file) ? a.api.get(file) : undefined,
    parent(n) {
      const r = a.parents.get(n);
      if (r && now - r.at > PARENTS) this.ask.parents!.add(n);
      return r?.r;
    },
    ask: { types: new Set(), macros: new Set(), parents: new Set() },
  };
}

async function ask(n: Names, abs: string | null) {
  const key = keyOf(), a = answersFor(key), pid = S.pid, wid = S.wid || '';
  const file = abs || '';
  if (a.busy || Date.now() < a.again || !pid) return;
  const parents = n.ask.parents || new Set<string>();
  if (!n.ask.types.size && !n.ask.macros.size && !parents.size && (n.api !== undefined || !file)) return;
  a.busy = true;
  try {
    const choice = await getChoice(pid, wid);
    const r = await api('POST', '/api/ue/known', { uproject: choice.uproject || '', engine: choice.engine || '', file, types: [...n.ask.types], macros: [...n.ask.macros], parents: [...parents] }, pid, wid);
    if (!r?.ready) {
      a.again = Date.now() + RETRY;
      setTimeout(checksChanged, RETRY + 50);
      return;
    }
    const at = Date.now();
    for (const [k, v] of Object.entries(r.types || {}) as [string, { ok: boolean; near?: string }][]) a.types.set(k, { ...v, at });
    for (const [k, v] of Object.entries(r.macros || {})) a.macros.set(k, { ok: !!v, at });
    const changed = Object.entries(r.parents || {}).some(([k, v]) => JSON.stringify(a.parents.get(k)?.r) !== JSON.stringify(v));
    for (const [k, v] of Object.entries(r.parents || {}) as [string, Parent][]) a.parents.set(k, { r: v, at });
    if (!changed && !n.ask.types.size && !n.ask.macros.size && (n.api !== undefined || !file)) return;
    if (file) a.api.set(file, r.api || null);
    checksChanged();
  } catch {
    a.again = Date.now() + RETRY * 5;
  } finally {
    a.busy = false;
  }
}

export const ueChecksFor = () => project();

export function refreshChecks() {
  invalidateChoice();
  known.clear();
  answers.clear();
  owners.clear();
  heads.clear();
  checksChanged();
}

Object.assign(hooks, { buildProblems: setBuildProblems, uht: setUht });

addChecker({
  id: 'unreal',
  wants: (name) => pref('ue:on') && /\.(h|hpp)$/i.test(name),
  run(text: string, name: string, abs: string | null) {
    if (!pref('ue:on')) return [];
    const p = project();
    if (!p?.unreal) return [];
    let marks: ReturnType<typeof checkUnreal> = [];
    if (pref('ue:checks')) {
      const n = names(abs);
      marks = checkUnreal(text, name, p.tables as Record<string, string[]> | null, n);
      ask(n, abs);
    }
    if (!pref('ue:uht') || !uhtNow?.last?.messages.length) return marks;
    const lineOf = (at: number) => text.slice(0, at).split('\n').length;
    const ours = new Set(marks.filter((m) => m.severity !== 'hint').map((m) => lineOf(m.from)));
    const uht = placeBuild(text, abs, uhtNow.last.messages, uhtAnchors, 'Unreal Header Tool').filter((m) => !ours.has(lineOf(m.from)));
    return [...marks, ...uht];
  },
});

addChecker({
  id: 'unreal-build',
  wants: (name) => pref('ue:on') && /\.(h|hh|hpp|hxx|inl|c|cc|cpp|cxx|cs)$/i.test(name),
  run(text: string, _name: string, abs: string | null) {
    if (!pref('ue:on') || !pref('ue:buildmarks')) return [];
    return placeBuild(text, abs);
  },
});

const RPC = { server: ['Server', 'Called on the owning client, it runs on the server.'], client: ['Client', 'Called on the server, it runs on the owning client.'], multicast: ['Multicast', 'Called on the server, it runs on the server and every client.'] };
const HEADER = /\.(h|hh|hpp|hxx|inl)$/i;
const owners = new Map<string, { header: string | null; busy: boolean; again: number }>();
const heads = new Map<string, { names: Map<string, Rpc>; sig: string; at: number; busy: boolean }>();
const label = (r: Rpc, at: number) => ({ at, text: RPC[r.kind][0], tip: `${RPC[r.kind][0]} RPC\n${RPC[r.kind][1]} ${r.reliable ? 'Reliable: it always arrives.' : 'Unreliable: it can be dropped when the network is busy.'}` });

function remember(abs: string, list: Rpc[]) {
  const key = norm(abs), sig = list.map((r) => `${r.cls}::${r.name}:${r.kind}:${r.reliable}`).join('|');
  const was = heads.get(key);
  heads.set(key, { names: new Map(list.map((r) => [`${r.cls}::${r.name}`, r])), sig, at: Date.now(), busy: false });
  if (was && was.sig !== sig) setTimeout(checksChanged);
}

async function readHead(abs: string) {
  const key = norm(abs), root = projectOf(S.pid)?.path || '', file = abs.replace(/\\/g, '/');
  const h = heads.get(key);
  if (h?.busy) return;
  heads.set(key, { names: h?.names || new Map(), sig: h?.sig || '', at: Date.now(), busy: true });
  const inside = root && key.startsWith(norm(root) + '/');
  const text = inside ? ((await quietly(api('GET', '/api/file?path=' + encodeURIComponent(file.slice(norm(root).length + 1))), null)) as { content?: string } | null)?.content || '' : '';
  remember(abs, rpcs(text));
}

async function findOwner(key: string, cls: string) {
  owners.set(key, { header: null, busy: true, again: 0 });
  const r = await quietly(ue('/api/ue/where', { name: cls }), null);
  if (!r?.ready) {
    owners.set(key, { header: null, busy: false, again: Date.now() + RETRY });
    if (r) setTimeout(checksChanged, RETRY + 50);
    return;
  }
  const header = (r.places as { abs: string; kind: string }[]).find((x) => x.kind === 'type' && HEADER.test(x.abs))?.abs || null;
  owners.set(key, { header, busy: false, again: Infinity });
  if (!header) return;
  await readHead(header);
  checksChanged();
}

function rpcOf(cls: string, fn: string) {
  const key = `${keyOf()}|${cls}`, o = owners.get(key);
  if (!o || (!o.busy && !o.header && Date.now() > o.again)) {
    findOwner(key, cls);
    return null;
  }
  if (!o.header) return null;
  const h = heads.get(norm(o.header));
  if (!h || Date.now() - h.at > STALE) readHead(o.header);
  return h?.names.get(`${cls}::${fn}`) || null;
}

function rpcLabels(text: string, name: string, abs: string | null) {
  if (!pref('ue:on') || !pref('ue:rpc') || !project()?.unreal) return [];
  if (HEADER.test(name)) {
    const list = rpcs(text);
    if (abs) remember(abs, list);
    return list.map((r) => label(r, r.at));
  }
  return rpcDefs(text).flatMap((d) => {
    const r = rpcOf(d.cls, d.name);
    return r ? [label(r, d.at)] : [];
  });
}

const REFLECT = ['UPROPERTY', 'UFUNCTION', 'UCLASS', 'USTRUCT', 'UENUM', 'UINTERFACE', 'UMETA', 'UPARAM', 'GENERATED_BODY'];
const LOOK = 2000;

addChecker({
  id: 'unreal-nav',
  wants: (name) => pref('ue:on') && /\.(h|hh|hpp|hxx|inl|c|cc|cpp|cxx)$/i.test(name),
  run: () => [],
  labels: rpcLabels,
  async goto(word: string, _name: string, abs: string | null, ctx?: { text: string; pos: number; jump(at: number): void }) {
    if (!(await projectNow())?.unreal) return false;
    return ctx ? goToMember(word, abs, ctx) : goToName(word, abs);
  },
  async complete(ctx: { pos: number; explicit: boolean; aborted: boolean; matchBefore(re: RegExp): { from: number; to: number; text: string } | null; state: { sliceDoc(a: number, b: number): string } }) {
    const p = await projectNow();
    if (!p?.unreal) return null;
    const start = Math.max(0, ctx.pos - LOOK);
    const word = ctx.matchBefore(/[A-Za-z_]\w*/);
    const from = word ? word.from : ctx.pos;
    const text = ctx.state.sliceDoc(start, ctx.pos);
    const at = specAt(text, from - start);
    if (at) {
      if (!at.name) return null;
      const options = specOptions(p, at, ctx.state.sliceDoc(0, ctx.pos), ctx.state.sliceDoc(ctx.pos, ctx.pos + 1000));
      return options.length ? { from, options, validFor: /^\w*$/ } : null;
    }
    const upto = ctx.state.sliceDoc(0, ctx.pos);
    const mem = await memberOptions(upto, from, () => !ctx.aborted);
    if (mem) return { from, options: mem, validFor: /^\w*$/ };
    if (word && !ctx.explicit && /^[a-z]/.test(word.text)) {
      const low = word.text.toLowerCase();
      const hits = word.text.length >= 3 ? REFLECT.filter((m) => m.toLowerCase().startsWith(low)) : [];
      const own = word.text.length >= 2 ? await selfOptions(upto, word.from, ctx.pos) : [];
      const options = [...own, ...hits.map((m) => ({ label: m, type: 'constant', detail: 'Unreal' }))];
      return options.length ? { from: word.from, options } : null;
    }
    if (!word || word.text.length < 2 || (!ctx.explicit && !/^[A-Z]/.test(word.text))) return null;
    const [r, own] = await Promise.all([ue('/api/ue/complete', { prefix: word.text }).catch(() => null), selfOptions(upto, word.from, ctx.pos)]);
    const seen = new Set(own.map((o) => o.label));
    const names = (r?.names || []).filter((n: { name: string }) => !seen.has(n.name)).map((n: { name: string; from: string; kind: string }) => ({ label: n.name, type: n.kind === 'type' ? 'class' : 'constant', detail: n.from }));
    const options = [...own, ...names];
    return options.length ? { from: word.from, options } : null;
  },
  async hover(text: string, pos: number, _name: string, _abs: string | null, ctx?: { text(): string; pos: number }) {
    const p = project();
    if (!p?.unreal) return null;
    let a = pos, b = pos;
    while (a > 0 && /\w/.test(text[a - 1])) a--;
    while (b < text.length && /\w/.test(text[b])) b++;
    if (a === b || !/^[A-Za-z_]/.test(text[a])) return null;
    const at = specAt(text, a);
    const name = text.slice(a, b);
    if (at?.name) {
      if (!pref('ue:spechelp')) return null;
      const card = specCard(p, at, name);
      return card ? { from: a, to: b, ...card } : null;
    }
    if (!pref('ue:namehelp') || !ctx || !codeName(text, a, name)) return null;
    const card = await nameCard(ctx.text(), ctx.pos - (pos - a), name);
    return card ? { from: a, to: b, ...card } : null;
  },
});

onPref('ue:on', () => refreshChecks());
onPref('ue:checks', () => checksChanged());
onPref('ue:buildmarks', () => checksChanged());
onPref('ue:ask', () => checksChanged());
onPref('ue:rpc', () => checksChanged());
onPref('ue:uht', () => checksChanged());
