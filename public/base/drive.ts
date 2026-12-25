import { AGENTS, perAgent } from './agents.ts';
import { agentChipHtml, agentMentionsIn, catalogFor, DEFAULT_EFFORTS, DEFAULT_MODELS, encodeModelToken, modelSegments, resolveAgentMention } from './agentmentions.ts';
import type { ModelChoice } from './agentmentions.ts';
import { S } from './model.ts';
import { appSettings } from './appsettings.ts';
import { chatOn } from './prefs.ts';
import { agents } from './stream.ts';
import { crystalOf } from './codes.ts';
import { TOOL_IC } from './tools.ts';
import { esc } from './text.ts';
import { store } from './util.ts';

export type Tools = { chats: boolean; asks: boolean; path: boolean; debug: boolean };
export const TOOL_DEF: Tools = { chats: true, asks: false, path: true, debug: true };
const toolsNow = (): Tools => appSettings()?.tools || TOOL_DEF;

function seenModelsMap(): Record<string, ModelChoice[]> {
  const out: Record<string, ModelChoice[]> = {};
  for (const a of AGENTS) {
    const kept = store.get(perAgent('models', a.id), { model: [] }) as { model?: ModelChoice[] };
    if (Array.isArray(kept?.model) && kept.model.length) out[a.id] = kept.model;
  }
  return out;
}

export function effortsForAgent(agent: string): { value: string; name: string }[] {
  const kept = store.get(perAgent('models', agent), { effort: [] }) as { effort?: { value: string; name: string }[] };
  const list = Array.isArray(kept?.effort) ? kept.effort.filter((o) => o.value && o.value !== 'default') : [];
  return list.length ? list : DEFAULT_EFFORTS[agent] || DEFAULT_EFFORTS.claude;
}

export function agentsHere(word: string) {
  if (!toolsNow().chats) return [];
  const enabled = AGENTS.filter((a) => chatOn(a.id)).map((a) => a.id);
  const base = catalogFor(enabled, seenModelsMap());
  const used = new Set(base.map((e) => e.token.toLowerCase()));
  const entries = [...base];
  for (const agentId of enabled) {
    const def = AGENTS.find((a) => a.id === agentId);
    if (!def) continue;
    const mine = base.filter((e) => e.agent === agentId && e.model);
    for (const m of DEFAULT_MODELS[agentId] || []) {
      const fam = m.value.toLowerCase();
      const has = mine.some((e) => e.model!.toLowerCase() === fam || modelSegments(e.model!).includes(fam) || modelSegments(e.label).includes(fam));
      if (has) continue;
      const token = `${agentId}:${encodeModelToken(m.value)}`;
      if (used.has(token.toLowerCase())) continue;
      used.add(token.toLowerCase());
      entries.push({ token, baseToken: token, agent: agentId, agentWord: def.word, model: m.value, label: m.name, color: def.mark[1], desc: def.word });
    }
  }
  const q = word.toLowerCase();
  const colon = q.indexOf(':');
  const rows: { insert: string; path: string; agent: string; label: string; desc: string; icon: string; prefix: boolean }[] = [];
  if (colon >= 0) {
    const agQ = q.slice(0, colon), mQ = q.slice(colon + 1);
    for (const e of entries) {
      if (!e.model) continue;
      const agHit = e.agent.startsWith(agQ) || (agQ.length > 0 && 'agy'.startsWith(agQ) && e.agent === 'antigravity');
      if (!agHit) continue;
      if (mQ && !e.label.toLowerCase().includes(mQ) && !e.model.toLowerCase().includes(mQ)) continue;
      rows.push({ insert: '@' + e.token + ' ', path: e.token, agent: e.agent, label: e.label, desc: e.desc || e.agentWord, icon: `<i class="ch-sic ch-saic"${e.color ? ` style="color:${esc(e.color)}"` : ''}>${TOOL_IC[e.agent] || ''}</i>`, prefix: true });
    }
    return rows;
  }
  const pre: typeof rows = [], sub: typeof rows = [];
  for (const e of entries) {
    const lab = e.label.toLowerCase(), mod = (e.model || '').toLowerCase(), tok = e.token.toLowerCase(), agW = e.agentWord.toLowerCase();
    const isPrefix = q.length > 0 && (lab.startsWith(q) || mod.startsWith(q) || tok.startsWith(q) || modelSegments(lab).some((s) => s.startsWith(q)));
    const isMatch = !q || isPrefix || lab.includes(q) || mod.includes(q) || agW.includes(q);
    if (!isMatch) continue;
    const item = { insert: '@' + e.token + ' ', path: e.token, agent: e.agent, label: e.label, desc: e.desc || e.agentWord, icon: `<i class="ch-sic ch-saic"${e.color ? ` style="color:${esc(e.color)}"` : ''}>${TOOL_IC[e.agent] || ''}</i>`, prefix: isPrefix };
    (isPrefix || !q ? pre : sub).push(item);
  }
  return [...pre, ...sub];
}

export const knownAgentMention = (body: string, isFile?: (rel: string) => boolean) =>
  toolsNow().chats ? resolveAgentMention(body, { isFile, seen: seenModelsMap() }) : null;

export const youAgentMentions = (text: string, isFile?: (rel: string) => boolean) =>
  toolsNow().chats ? agentMentionsIn(text, { isFile, seen: seenModelsMap() }).map((h) => ({ from: h.from, to: h.to, html: agentChipHtml(h) })) : [];

export function chatsHere(self: string | null, word: string) {
  if (!toolsNow().chats) return [];
  const q = word.toLowerCase();
  return [...agents.all.values()]
    .filter((a) => a.kind === 'chat' && a.id !== self && (a.pid || '') === S.pid && a.status !== 'ended')
    .map((a) => ({ id: a.id, title: a.title || '', status: a.status, ...crystalOf(a.id) }))
    .map((c) => ({ c, at: !q ? 1 : c.code.toLowerCase().startsWith(q) ? 0 : c.title.toLowerCase().includes(q) ? 1 : -1 }))
    .filter((x) => x.at >= 0)
    .sort((x, y) => x.at - y.at)
    .map((x) => x.c);
}
export const looksLikeCode = (word: string) => /^[a-hj-np-z]\d{0,2}$/i.test(word);

export function fromTag(from: string) {
  if (from === 'cli' || from === 'amethyst') return `<span class="ch-from" title="${from === 'cli' ? 'From the terminal&#10;Sent with the amethyst command in a terminal.' : 'From Amethyst&#10;Sent by Amethyst itself: a chat this one drives finished or asks something.'}">from ${from === 'cli' ? 'the terminal' : 'Amethyst'}</span>`;
  const c = crystalOf(from), a = agents.all.get(from);
  return `<button type="button" class="ch-from" data-from-chat="${esc(from)}" style="--gem-c:${c.color}" title="${esc(`From ${c.code}\nSent by chat ${c.code}${a?.title ? `, “${a.title}”` : ''}. Click to go to it.`)}">from <b>${c.code}</b></button>`;
}
