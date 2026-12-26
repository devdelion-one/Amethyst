export type TurnRef = { at?: number; aiBefore?: string | null; raw?: string };
export type TurnSlice = { turn: number; before: number | null; messageId: string | null; raw: string };
export type ForkCall = (method: string, url: string, body?: unknown, pid?: string) => Promise<any>;
export type ForkOpts = {
  id: string;
  from: string;
  to: string;
  pid?: string;
  turn: number;
  before: number | null;
  messageId: string | null;
  canFork?: boolean;
  worktree?: boolean;
  go?: boolean;
  note?: string;
  mode?: string;
  call: ForkCall;
};
export type ForkResult = {
  id: string;
  agent: string;
  mode: 'native' | 'handoff';
  worktree: boolean;
  turn: number;
};

const SEED_MAX = 90000;

export function handoffSnapshotUrl(id: string, from: string, to: string, before?: number | null): string {
  const qs = `id=${encodeURIComponent(id)}&to=${encodeURIComponent(to)}&from=${encodeURIComponent(from)}&since=0&all=1${before ? `&before=${before}` : ''}`;
  return `/api/agent/handoff?${qs}`;
}

export function turnSliceOf(turns: TurnRef[], target: TurnRef, lastAi: string | null): TurnSlice {
  const index = turns.indexOf(target);
  const next = index >= 0 && index + 1 < turns.length ? turns[index + 1] : null;
  const before = next?.at && next.at > 0 ? next.at : null;
  const messageId = next ? (next.aiBefore || null) : (lastAi || null);
  return { turn: index >= 0 ? index + 1 : 1, before, messageId, raw: target.raw || '' };
}

export function canNativeFork(from: string, to: string, canFork: boolean, worktree: boolean, messageId: string | null): boolean {
  return from === to && canFork && !worktree && !!messageId;
}

export function buildForkSeed(handoffText: string, turn: number, note?: string): string {
  const base = handoffText.length > SEED_MAX ? handoffText.slice(0, SEED_MAX) + '\n\n[Truncated to fit prompt limit.]' : handoffText;
  const tail = note || `Forked from turn ${turn} of the original chat. Keep this context in mind and briefly confirm you are ready for the next instruction.`;
  return base ? `${base}\n\n${tail}` : tail;
}

export async function runForkTurn(opts: ForkOpts): Promise<ForkResult> {
  const req = opts.call;
  const go = opts.go !== false;
  if (canNativeFork(opts.from, opts.to, !!opts.canFork, !!opts.worktree, opts.messageId)) {
    let forked: any = null;
    try {
      forked = await req('POST', '/api/agent/fork', { id: opts.id, messageId: opts.messageId }, opts.pid);
    } catch {
      forked = null;
    }
    if (forked?.sessionId || forked?.copy) {
      const created = await req('POST', '/api/agent', { agent: opts.to, ...(forked.sessionId ? { resume: forked.sessionId } : {}), ...(opts.mode ? { mode: opts.mode } : {}), from: opts.id }, opts.pid);
      await req('PUT', '/api/agent/owner', { id: created.id, place: { orch: true }, go }, opts.pid);
      return { id: created.id, agent: opts.to, mode: 'native', worktree: false, turn: opts.turn };
    }
  }
  const snap = await req('GET', handoffSnapshotUrl(opts.id, opts.from, opts.to, opts.before), undefined, opts.pid);
  const created = await req('POST', '/api/agent', { agent: opts.to, ...(opts.mode ? { mode: opts.mode } : {}) }, opts.pid);
  await req('PUT', '/api/agent/owner', { id: created.id, place: { orch: true }, go }, opts.pid);
  const prompt = buildForkSeed(String(snap?.text || ''), opts.turn, opts.note);
  await req('POST', '/api/agent/prompt', { id: created.id, prompt, ...(opts.worktree ? { worktree: true } : {}) }, opts.pid);
  return { id: created.id, agent: opts.to, mode: 'handoff', worktree: !!opts.worktree, turn: opts.turn };
}
