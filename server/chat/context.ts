import { HttpError } from '../base/http.ts';
import { memoryFile } from './memoryfiles.ts';
import { accountNow, accountsOf } from './auth.ts';
import { napMarked } from './shrink.ts';
import type { Chat, Core } from './chat.ts';

let k: Core;
const wire = (kit: Core) => void (k = kit);
const byTokens = (a: { tokens: number }, b: { tokens: number }) => b.tokens - a.tokens;
function contextShape(u: any, c: Chat) {
  const acc = accountsOf().find((x) => x.id === c.acct) || accountNow();
  const servers = new Map<string, number>();
  for (const t of u.mcp_tools || []) servers.set(String(t.server_name), (servers.get(String(t.server_name)) || 0) + (Number(t.tokens) || 0));
  return {
    model: String(u.model || ''),
    used: Number(u.total_tokens) || 0,
    size: Number(u.raw_max_tokens) || 0,
    parts: (u.categories || []).filter((x: any) => Number(x.tokens) > 0).map((x: any) => ({ name: String(x.name), tokens: Number(x.tokens), kind: String(x.kind || 'used') })),
    memory: (u.memory_files || []).map((x: any) => memoryFile(String(x.path), Number(x.tokens) || 0, k.home(c) || null, acc)).sort(byTokens),
    mcp: [...servers].map(([name, tokens]) => ({ name, tokens })).sort(byTokens),
  };
}
async function peekContext(c: Chat) {
  c.busy = true;
  const peek = (c.peek = { got: null, said: '' });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise((_, no) => (timer = setTimeout(() => no(new HttpError(504, 'Claude took too long to count its context. Try again.')), 30000)));
    await Promise.race([k.rpc(c, 'session/prompt', { sessionId: c.sessionId, prompt: [{ type: 'text', text: '/context' }] }), late]);
  } catch (e) {
    if (!peek.got) {
      k.send(c, { method: 'session/cancel', params: { sessionId: c.sessionId } });
      throw e instanceof HttpError ? e : new HttpError(502, k.whyOf(e));
    }
  } finally {
    clearTimeout(timer);
    c.peek = null;
    c.busy = false;
    const next = !c.ended && c.queue.shift();
    if (next) k.prompt(c, next).catch(() => {});
    else napMarked(c, k.nap);
  }
  if (!peek.got) throw new HttpError(502, peek.said.trim() ? 'This Claude Code is too old to split its context into parts. Update Claude Code, or type /context in the chat to see it as a table.' : 'Claude did not answer with its context.');
  return (c.ctxSeen = { context: contextShape(peek.got, c), at: Date.now() });
}

export { wire, peekContext };
export type ContextShape = ReturnType<typeof contextShape>;
