import { api, S } from '../base/model.ts';
import { page } from '../base/page.ts';
import { baseName, quietly } from '../base/util.ts';
import { lex } from './check.ts';
import { bare, receiver } from './members.ts';
import type { Recv } from './members.ts';
import { getChoice } from './uestate.ts';

export const STALE = 4000;
export const norm = (p: string) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
export const keyOf = () => `${S.wid || ''}|${S.pid || ''}`;

export const ue = async (url: string, body: Record<string, unknown>) => {
  const pid = S.pid, wid = S.wid || '';
  const choice = await getChoice(pid, wid);
  return api('POST', url, { uproject: choice.uproject || '', engine: choice.engine || '', ...body }, pid, wid);
};

async function openAt(abs: string, line: number) {
  await page.openFiles([abs]);
  (await import('../app/tabs.ts')).goLineOf(abs, line);
  return true;
}

export async function goToName(word: string, from: string | null) {
  const r = await quietly(ue('/api/ue/where', { name: word }), null);
  const places: { abs: string; line: number }[] = r?.places || [];
  if (!places.length) return false;
  const here = norm(from || '');
  const best = places.find((x) => norm(x.abs) !== here) || places[0];
  return openAt(best.abs, best.line);
}

type Listed = { name: string; kind: string; owner: string; decl: string; abs: string; line: number; static?: boolean };
type MemberAsk = { from: Recv['from']; steps?: Recv['steps']; op: string; name?: string };
const asked = new Map<string, { at: number; r: Promise<{ type: string; list: Listed[]; places: Listed[] } | null> }>();

let indexBusy = false;

function memberAsk(q: MemberAsk) {
  const key = `${keyOf()}|${JSON.stringify(q)}`, now = Date.now(), had = asked.get(key);
  if (had && now - had.at < STALE) return had.r;
  const r: Promise<{ type: string; list: Listed[]; places: Listed[] } | null> = quietly(
    ue('/api/ue/members', q).then((x) => {
      indexBusy = !x?.ready && /^(none|building)$/.test(x?.index?.state || '');
      if (!x?.ready && asked.get(key)?.r === r) asked.delete(key);
      return x?.ready ? x : null;
    }),
    null,
  );
  asked.set(key, { at: now, r });
  if (asked.size > 200) asked.delete(asked.keys().next().value!);
  return r;
}

const lineAt = (text: string, pos: number) => {
  let n = 1;
  for (let i = text.indexOf('\n'); i >= 0 && i < pos; i = text.indexOf('\n', i + 1)) n++;
  return n;
};

export async function goToMember(word: string, abs: string | null, ctx: { text: string; pos: number; jump(at: number): void }) {
  const here = norm(abs || ''), line = lineAt(ctx.text, ctx.pos);
  const away = (x: Listed) => !(norm(x.abs) === here && x.line === line);
  const rc = receiver(ctx.text, ctx.pos);
  if (rc) {
    const r = await memberAsk({ from: rc.from, steps: rc.steps, op: rc.op, name: word });
    const best = r?.places.find(away) || null;
    if (best) return openAt(best.abs, best.line);
    return rc.op === '::' ? goToName(word, abs) : false;
  }
  const b = bare(ctx.text, ctx.pos, ctx.pos + word.length);
  if (b.local) {
    ctx.jump(b.local.at);
    return true;
  }
  if (b.self) {
    const r = await memberAsk({ from: { type: b.self }, op: '.', name: word });
    const best = r?.places.find(away) || null;
    if (best) return openAt(best.abs, best.line);
  }
  return goToName(word, abs);
}

const MEMBER_KIND: Record<string, string> = { fn: 'method', var: 'property', type: 'class', value: 'enum' };
const option = (m: Listed, boost = 0) => ({ label: m.name, type: MEMBER_KIND[m.kind] || 'variable', detail: m.owner, info: m.decl, boost });

export async function memberOptions(text: string, from: number, alive: () => boolean) {
  if (!/(->|\.|::)\s*$/.test(text.slice(Math.max(0, from - 8), from))) return null;
  const rc = receiver(text, from);
  if (!rc) return null;
  const q = { from: rc.from, steps: rc.steps, op: rc.op };
  let r = await memberAsk(q);
  for (let i = 0; !r && indexBusy && alive() && i < 120; i++) {
    await new Promise((ok) => setTimeout(ok, 1000));
    if (alive()) r = await memberAsk(q);
  }
  if (!r?.list.length) return null;
  const owners = [...new Set(r.list.map((m) => m.owner))];
  return r.list.map((m) => option(m, -Math.min(30, owners.indexOf(m.owner))));
}

export async function selfOptions(text: string, from: number, to: number): Promise<ReturnType<typeof option>[]> {
  const b = bare(text, from, to);
  if (!b.inFn || !b.self) return [];
  const r = await memberAsk({ from: { type: b.self }, op: '.' });
  const low = text.slice(from, to).toLowerCase();
  return (r?.list || []).filter((m) => m.kind !== 'value' && m.name.toLowerCase().startsWith(low)).map((m) => option(m, 10));
}

const KEYWORDS = new Set(('alignas alignof and asm auto bool break case catch char class const constexpr const_cast continue decltype default delete do double dynamic_cast else enum explicit export extern false final float for friend goto if inline int long mutable namespace new noexcept not nullptr operator or override private protected public register reinterpret_cast return short signed sizeof static static_assert static_cast struct switch template this throw true try typedef typeid typename union unsigned using virtual void volatile while').split(' '));

export function codeName(text: string, at: number, name: string) {
  if (KEYWORDS.has(name)) return false;
  const toks = lex(text.slice(0, at + 1));
  const last = toks[toks.length - 1];
  return !!last && last.t === 'id' && last.from === at;
}

type Card = { kind: string; name: string; owner?: string; decl: string; abs: string; line: number; comment: string };
const cards = new Map<string, { at: number; r: Promise<Card | null> }>();

function aboutAsk(q: Record<string, unknown>) {
  const key = `${keyOf()}|${JSON.stringify(q)}`, now = Date.now(), had = cards.get(key);
  if (had && now - had.at < STALE) return had.r;
  const r: Promise<Card | null> = quietly(ue('/api/ue/about', q).then((x) => (x?.ready ? x.card || null : null)), null);
  cards.set(key, { at: now, r });
  if (cards.size > 200) cards.delete(cards.keys().next().value!);
  return r;
}

const KIND: Record<string, string> = { fn: 'function', var: 'property', value: 'value', type: 'type', class: 'class', struct: 'struct', enum: 'enum', union: 'union', macro: 'macro' };

function shownCard(c: Card) {
  const who = c.owner ? `${c.owner}::${c.name}` : c.name;
  return { title: `${who}, ${KIND[c.kind] || c.kind} in ${baseName(c.abs) || c.abs}:${c.line}`, code: c.decl, text: c.comment };
}

export async function nameCard(doc: string, from: number, name: string) {
  const rc = receiver(doc, from);
  if (rc) {
    const c = await aboutAsk({ from: rc.from, steps: rc.steps, op: rc.op, name });
    return c ? shownCard(c) : null;
  }
  const b = bare(doc, from, from + name.length);
  if (b.local) {
    const ls = doc.lastIndexOf('\n', b.local.at) + 1, le = doc.indexOf('\n', b.local.at);
    return { title: `${name}, a local variable`, code: doc.slice(ls, le < 0 ? doc.length : le).trim(), text: '' };
  }
  if (b.self) {
    const c = await aboutAsk({ from: { type: b.self }, op: '.', name });
    if (c) return shownCard(c);
  }
  const c = await aboutAsk({ name });
  return c ? shownCard(c) : null;
}
