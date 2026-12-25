import { AGENT_IDS, agentOf } from './agents.ts';
import { TOOL_IC } from './tools.ts';
import { esc } from './text.ts';

export type ModelChoice = { value: string; name: string; description?: string };
export type RunKind = 'subagent' | 'chat';
export type AgentMention = { token: string; baseToken: string; agent: string; agentWord: string; model?: string; effort?: string; run?: RunKind; label: string; color: string; desc?: string };
export type MentionHit = AgentMention & { from: number; to: number; raw: string };

export const AGENT_MENTION_RE = /(?<!\S)@([A-Za-z][\w.:+%[\]=-]*?)(?=[.,;:!?)]*(?:\s|$))/g;
export const EFFORT_IDS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;
const SKIP_MODEL = /^(?:default(?:\[\])?|auto|nano-banana.*)$/i;

export const DEFAULT_EFFORTS: Record<string, { value: string; name: string }[]> = {
  claude: [
    { value: 'low', name: 'Low' },
    { value: 'medium', name: 'Medium' },
    { value: 'high', name: 'High' },
    { value: 'max', name: 'Max' },
  ],
  codex: [
    { value: 'low', name: 'Low' },
    { value: 'medium', name: 'Medium' },
    { value: 'high', name: 'High' },
    { value: 'xhigh', name: 'Xhigh' },
    { value: 'max', name: 'Max' },
  ],
  antigravity: [
    { value: 'low', name: 'Low' },
    { value: 'medium', name: 'Medium' },
    { value: 'high', name: 'High' },
  ],
  cursor: [
    { value: 'low', name: 'Low' },
    { value: 'medium', name: 'Medium' },
    { value: 'high', name: 'High' },
  ],
  copilot: [
    { value: 'low', name: 'Low' },
    { value: 'medium', name: 'Medium' },
    { value: 'high', name: 'High' },
    { value: 'xhigh', name: 'Xhigh' },
  ],
  grok: [
    { value: 'low', name: 'Low' },
    { value: 'medium', name: 'Medium' },
    { value: 'high', name: 'High' },
    { value: 'xhigh', name: 'Xhigh' },
  ],
};

export const DEFAULT_MODELS: Record<string, ModelChoice[]> = {
  claude: [
    { value: 'opus', name: 'Opus' },
    { value: 'sonnet', name: 'Sonnet' },
    { value: 'haiku', name: 'Haiku' },
  ],
  codex: [
    { value: 'luna', name: 'Luna' },
    { value: 'terra', name: 'Terra' },
    { value: 'astra', name: 'Astra' },
  ],
  antigravity: [
    { value: 'neon', name: 'Neon' },
    { value: 'carbon', name: 'Carbon' },
    { value: 'helium', name: 'Helium' },
    { value: 'hydrogen', name: 'Hydrogen' },
  ],
  grok: [
    { value: 'grok-4.6', name: 'Grok 4.6' },
    { value: 'grok-4.5', name: 'Grok 4.5' },
  ],
  cursor: [],
  copilot: [],
};

export const BARE_FAMILIES: Record<string, { agent: string; model: string; label: string }> = {
  opus: { agent: 'claude', model: 'opus', label: 'Opus' },
  sonnet: { agent: 'claude', model: 'sonnet', label: 'Sonnet' },
  haiku: { agent: 'claude', model: 'haiku', label: 'Haiku' },
  fable: { agent: 'claude', model: 'fable', label: 'Fable' },
  astra: { agent: 'codex', model: 'astra', label: 'Astra' },
  luna: { agent: 'codex', model: 'luna', label: 'Luna' },
  terra: { agent: 'codex', model: 'terra', label: 'Terra' },
  neon: { agent: 'antigravity', model: 'neon', label: 'Neon' },
  carbon: { agent: 'antigravity', model: 'carbon', label: 'Carbon' },
  helium: { agent: 'antigravity', model: 'helium', label: 'Helium' },
  hydrogen: { agent: 'antigravity', model: 'hydrogen', label: 'Hydrogen' },
};

export const encodeModelToken = (v: string): string =>
  v.replace(/[^A-Za-z0-9_.:[\]=-]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));

export function decodeModelToken(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

export const modelSegments = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean);

const cleanModelName = (name: string, fallback: string): string =>
  (name || fallback).replace(/\s*\((?:recommended|default)\)\s*/gi, '').trim() || fallback;

const aliasAgent = (raw: string): string => {
  const low = raw.toLowerCase();
  return low === 'agy' ? 'antigravity' : low;
};

const formatFallbackLabel = (raw: string): string =>
  /^[a-z]+$/.test(raw) ? raw.charAt(0).toUpperCase() + raw.slice(1) : raw;

function matchModel(list: ModelChoice[], query: string): ModelChoice | undefined {
  const low = query.trim().toLowerCase();
  if (!low) return undefined;
  const usable = list.filter((m) => m.value && !SKIP_MODEL.test(m.value));
  return (
    usable.find((m) => m.value.toLowerCase() === low) ||
    usable.find((m) => cleanModelName(m.name, m.value).toLowerCase() === low) ||
    usable.find((m) => modelSegments(m.value).includes(low)) ||
    usable.find((m) => modelSegments(m.name).includes(low))
  );
}

export function stripMentionMods(body: string): { core: string; effort?: string; run: RunKind } {
  let core = body;
  let effort: string | undefined;
  let run: RunKind | undefined;
  for (;;) {
    const idx = core.lastIndexOf('+');
    if (idx <= 0) break;
    const part = core.slice(idx + 1).toLowerCase();
    if (part === 'chat' || part === 'subagent') {
      run ??= part;
      core = core.slice(0, idx);
    } else if ((EFFORT_IDS as readonly string[]).includes(part)) {
      effort ??= part;
      core = core.slice(0, idx);
    } else break;
  }
  if (!core) return { core: body, run: 'subagent' };
  return { core, ...(effort ? { effort } : {}), run: run || 'subagent' };
}

export function formatMentionBody(coreBody: string, mods: { effort?: string; run?: RunKind }): string {
  const { core } = stripMentionMods(coreBody);
  return `${core}${mods.effort ? '+' + mods.effort.toLowerCase() : ''}${mods.run === 'chat' ? '+chat' : ''}`;
}

export function catalogFor(enabledAgents: string[], seen?: Record<string, ModelChoice[]>): AgentMention[] {
  const out: AgentMention[] = [];
  for (const agentId of enabledAgents) {
    const def = agentOf(agentId);
    if (!def) continue;
    out.push({ token: agentId, baseToken: agentId, agent: agentId, agentWord: def.word, label: def.word, color: def.mark[1], desc: `${def.word} subagent` });
    const rawModels = (seen?.[agentId]?.length ? seen[agentId] : DEFAULT_MODELS[agentId] || []).filter((m) => m.value && !SKIP_MODEL.test(m.value));
    const used = new Set<string>();
    for (const m of rawModels) {
      const k = m.value.toLowerCase();
      if (used.has(k)) continue;
      used.add(k);
      const token = `${agentId}:${encodeModelToken(m.value)}`;
      out.push({
        token,
        baseToken: token,
        agent: agentId,
        agentWord: def.word,
        model: m.value,
        label: cleanModelName(m.name, m.value),
        color: def.mark[1],
        desc: m.description ? `${def.word}, ${m.description}` : def.word,
      });
    }
  }
  return out;
}

export function resolveAgentMention(body: string, opts?: { isFile?: (rel: string) => boolean; seen?: Record<string, ModelChoice[]> }): AgentMention | null {
  if (!body || opts?.isFile?.(body)) return null;
  const { core, effort, run } = stripMentionMods(body);
  const finish = (base: Omit<AgentMention, 'baseToken'>): AgentMention => ({
    ...base,
    baseToken: base.token,
    token: formatMentionBody(base.token, { effort, run }),
    ...(effort ? { effort } : {}),
    ...(run === 'chat' ? { run: 'chat' as const } : {}),
  });
  const colon = core.indexOf(':');
  if (colon > 0 && colon < core.length - 1) {
    const ag = aliasAgent(core.slice(0, colon));
    const right = core.slice(colon + 1);
    if (AGENT_IDS.includes(ag) && right) {
      const def = agentOf(ag)!;
      const rawModel = decodeModelToken(right);
      const pool = [...(opts?.seen?.[ag] || []), ...(DEFAULT_MODELS[ag] || [])];
      const hit = matchModel(pool, rawModel);
      const model = hit?.value || rawModel;
      const label = hit ? cleanModelName(hit.name, hit.value) : formatFallbackLabel(rawModel);
      return finish({ token: `${ag}:${encodeModelToken(model)}`, agent: ag, agentWord: def.word, model, label, color: def.mark[1] });
    }
  }
  const ag = aliasAgent(core);
  if (AGENT_IDS.includes(ag)) {
    const def = agentOf(ag)!;
    return finish({ token: ag, agent: ag, agentWord: def.word, label: def.word, color: def.mark[1] });
  }
  const w = core.toLowerCase();
  const fam = BARE_FAMILIES[w];
  if (fam) {
    const def = agentOf(fam.agent)!;
    const hit = matchModel(opts?.seen?.[fam.agent] || [], w);
    const model = hit?.value || fam.model;
    return finish({ token: `${fam.agent}:${encodeModelToken(model)}`, agent: fam.agent, agentWord: def.word, model, label: fam.label, color: def.mark[1] });
  }
  if (w.length >= 3 && !SKIP_MODEL.test(w) && opts?.seen) {
    const hits: Omit<AgentMention, 'baseToken'>[] = [];
    for (const id of AGENT_IDS) {
      const def = agentOf(id);
      if (!def) continue;
      const list = (opts.seen[id] || []).filter((m) => m.value && !SKIP_MODEL.test(m.value));
      const m = list.find((x) => x.value.toLowerCase() === w || cleanModelName(x.name, x.value).toLowerCase() === w);
      if (m) hits.push({ token: `${id}:${encodeModelToken(m.value)}`, agent: id, agentWord: def.word, model: m.value, label: cleanModelName(m.name, m.value), color: def.mark[1] });
    }
    if (hits.length === 1) return finish(hits[0]);
  }
  return null;
}

export function agentMentionsIn(text: string, opts?: { isFile?: (rel: string) => boolean; seen?: Record<string, ModelChoice[]> }): MentionHit[] {
  const out: MentionHit[] = [];
  for (const m of String(text || '').matchAll(AGENT_MENTION_RE)) {
    const hit = resolveAgentMention(m[1], opts);
    if (!hit) continue;
    const from = m.index ?? 0;
    out.push({ ...hit, from, to: from + 1 + m[1].length, raw: '@' + m[1] });
  }
  return out;
}

export function agentChipHtml(m: AgentMention, xHtml = ''): string {
  const meta = [m.effort, m.run === 'chat' ? 'chat' : ''].filter(Boolean).join(', ');
  const head = `${m.model ? `${m.agentWord}: ${m.label}` : m.agentWord}${m.effort ? ` (${m.effort} effort)` : ''}`;
  const who = m.model ? `${m.label} on ${m.agentWord}` : m.agentWord;
  const eff = m.effort ? ` at ${m.effort} effort` : '';
  const body = m.run === 'chat'
    ? `Asks this chat to start a full chat in Orchestration with ${who}${eff}.`
    : `Asks this chat to run ${who} as a subagent${eff}.`;
  const hint = xHtml ? '\n\nRight-click to set effort or switch between subagent and full chat.' : '';
  const tip = `${head}\n${body}${hint}`;
  const style = m.color ? ` style="--ag-c:${esc(m.color)}"` : '';
  const modelAttr = m.model ? ` data-modelchip="${esc(m.model)}"` : '';
  const effortAttr = m.effort ? ` data-effortchip="${esc(m.effort)}"` : '';
  const runAttr = m.run === 'chat' ? ' data-runchip="chat"' : '';
  const metaHtml = meta ? `<span class="ag-meta">${esc(meta)}</span>` : '';
  return `<span class="img-chip agent-chip" data-agentchip="${esc(m.agent)}"${modelAttr}${effortAttr}${runAttr}${style} title="${esc(tip)}"><span class="in">${xHtml}<i class="ag-ic">${TOOL_IC[m.agent] || ''}</i><span class="ag-nm">${esc(m.label)}</span>${metaHtml}</span></span>`;
}
