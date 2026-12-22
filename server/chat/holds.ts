import * as live from '../base/live.ts';
import * as quota from './quota.ts';
import * as agysubs from './agysubs.ts';
import * as behind from './behind.ts';
import type { Chat, Core } from './chat.ts';

const AGY_QUIET = Math.max(20, Number(process.env.MIND_AGY_QUIET_MS) || 1500), AGY_WAKE = 45000;
const AGY_QUOTA = /^\s*⚠\s*([^\n]*quota[^\n]*?)\s*$/i;
const CLAUDE_LIMIT = /^You['’]ve hit your (?:.{1,40} )?limit · .{1,80}$/;
const OWN_OUTPUT = /^(agent_message_chunk|agent_thought_chunk|tool_call|tool_call_update|plan)$/;
let k: Core;
const wire = (kit: Core) => {
  k = kit;
  agysubs.onIdle((c) => agyIdle(c as Chat));
};
const loading = (c: Chat) => [...c.waiting.values()].some((w) => w.method === 'session/load');

function agyQuotaHeld(c: Chat, u: any) {
  const t = u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text' ? String(u.content.text || '') : '';
  const m = t.match(AGY_QUOTA);
  if (!m) return false;
  const h = m[1].match(/Resets in (?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/), ms = h ? ((+h[1] || 0) * 3600 + (+h[2] || 0) * 60 + (+h[3] || 0)) * 1000 : 0;
  c.quotaAt = ms ? Date.now() + ms : 0;
  const when = ms ? new Date(Date.now() + ms).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  c.agyQuota = `${when ? `Out of quota until ${when}.` : 'Out of quota.'} Antigravity said: ${m[1].replace(/\s*Resets in [\dhms]+\.?$/, '').trim()}`;
  if (!c.busy && !c.ended && !c.replaying) {
    ownStart(c);
    agySettle(c);
  }
  return true;
}
function limitHeld(c: Chat, u: any) {
  if (u?.sessionUpdate !== 'agent_message_chunk' || u.content?.type !== 'text' || u._meta?.claudeCode?.parentToolUseId || u._meta?.sub) return false;
  const text = String(u.content.text || '').trim();
  if (!CLAUDE_LIMIT.test(text) || c.quiet || c.peek || c.shrinking || c.ended) return false;
  if (loading(c)) {
    k.emit(c, { type: 'update', update: { sessionUpdate: 'notice', severity: 'error', title: text } });
    return true;
  }
  c.limitHit = text;
  if (!c.busy) {
    ownStart(c);
    ownEnd(c);
  }
  return true;
}
function heldTurn(c: Chat, ev: any) {
  const text = c.agyQuota || c.limitHit;
  if (!text) return behind.mark(c, ev);
  c.agyQuota = c.limitHit = '';
  quota.hit(c);
  return { ...ev, stopReason: 'error', text };
}
function ownSeen(c: Chat, u: any) {
  if (c.busy || c.replaying || c.ended || c.quiet || !c.sessionId || loading(c)) return false;
  return k.agentOf(c.agent).own?.(c, u) || false;
}
function agyOwn(c: Chat, u: any) {
  const kind = u?.sessionUpdate || '';
  if (kind === 'usage_update') return void (c.own && agyLater(c, AGY_QUIET));
  if (!OWN_OUTPUT.test(kind)) return false;
  ownStart(c);
  agyLater(c, kind === 'tool_call_update' && /^(completed|failed)$/.test(u.status || '') ? AGY_WAKE : null);
  return false;
}
function claudeOwn(c: Chat, u: any) {
  const kind = u?.sessionUpdate || '';
  if (kind === 'usage_update') return !!(c.own && u.cost);
  if (!OWN_OUTPUT.test(kind) || u._meta?.claudeCode?.parentToolUseId || u._meta?.sub) return false;
  ownStart(c);
  return false;
}
function ownEnd(c: Chat) {
  const o = c.own;
  if (!o) return;
  ownQuiet(c);
  k.emit(c, heldTurn(c, { type: 'turn', stopReason: 'end_turn', own: true, since: o.at }));
}
function ownStart(c: Chat, line = '') {
  if (c.own) return;
  c.own = { at: Date.now(), timer: null };
  k.emit(c, { type: 'own', line: line || 'working on its own' });
}
function agyLater(c: Chat, ms: number | null) {
  const o = c.own;
  if (!o) return;
  clearTimeout(o.timer!);
  o.timer = ms == null ? null : setTimeout(() => agySettle(c), ms);
}
function agySettle(c: Chat) {
  const o = c.own;
  if (!o || c.busy || c.ended) return;
  if (c.agy) agysubs.poll(c);
  const wait = c.agyQuota ? '' : agysubs.waiting(c);
  if (wait) {
    clearTimeout(o.timer!);
    o.timer = null;
    return void live.set(c.id, { status: 'working', line: wait });
  }
  ownQuiet(c);
  k.emit(c, heldTurn(c, { type: 'turn', stopReason: 'end_turn', own: true, since: o.at }));
}
function agyIdle(c: Chat) {
  if (!c.own || c.busy || c.ended || c.own.timer) return;
  agyLater(c, AGY_QUIET);
}
function ownQuiet(c: Chat) {
  if (c.own) clearTimeout(c.own.timer!);
  c.own = null;
}
function afterTurn(c: Chat) {
  if (c.ended) return;
  if (c.agy) agysubs.poll(c);
  const wait = k.agentOf(c.agent).waiting?.(c);
  if (wait) ownStart(c, wait);
}

export { wire, CLAUDE_LIMIT, agyQuotaHeld, limitHeld, heldTurn, ownSeen, agyOwn, claudeOwn, ownEnd, ownStart, ownQuiet, afterTurn };
