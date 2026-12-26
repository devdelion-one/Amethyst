import { AGENT_IDS } from '../base/agents.ts';
import { preferredModeOf } from '../base/defaultmode.ts';
import { closeMenu, holdFocus, menuEl, menuQuery, onMenuClose, popMenu } from '../base/controls.ts';
import { icon } from '../base/icon.ts';
import { api } from '../base/model.ts';
import { refuse, tell } from '../base/notify.ts';
import { chatOn } from '../base/prefs.ts';
import { agentPrograms } from '../base/stream.ts';
import { esc } from '../base/text.ts';
import type { AgentCan } from '../base/types.ts';
import { agentName, chatProgram, setSave, showErr } from '../base/util.ts';
import { buildForkSeed, canNativeFork, handoffSnapshotUrl, runForkTurn, turnSliceOf } from './forkplan.ts';
import type { ForkCall, ForkOpts, ForkResult, TurnRef, TurnSlice } from './forkplan.ts';
import type { Line } from './steps.ts';

export type { ForkCall, ForkOpts, ForkResult, TurnRef, TurnSlice };
export { buildForkSeed, canNativeFork, handoffSnapshotUrl, turnSliceOf };

export type ForkMenuCtx = {
  tab: () => { type: string; chat?: string | null };
  can: () => AgentCan;
  pid: () => string;
  turns: () => Line[];
  lastAi: () => string | null;
};

export function forkFromTurn(opts: Omit<ForkOpts, 'call'> & { call?: ForkCall }): Promise<ForkResult> {
  return runForkTurn({ ...opts, call: opts.call || api });
}

function providerState(list: any, id: string) {
  const a = list?.agents?.find((x: { id: string }) => x.id === id);
  if (!a?.version) return { note: 'not installed', hint: a?.hint || '' };
  if (id === 'claude' && !list.auth?.method) return { note: 'not signed in', hint: 'Start a Claude Agent chat once to sign in.' };
  if (id === 'codex' && !list.codex?.signedIn) return { note: 'not signed in', hint: 'Sign in to Codex first: start a Codex Agent chat once.' };
  if (id === 'cursor' && !list.cursor?.signedIn) return { note: 'not signed in', hint: 'Sign in to Cursor first: start a Cursor Agent chat once.' };
  return { note: '', hint: '' };
}

let forkOn: HTMLElement | null = null;

export async function forkTurnMenu(ctx: ForkMenuCtx, box: Line, anchor: HTMLElement = box) {
  if (forkOn === anchor) return closeMenu();
  const id = ctx.tab().chat;
  if (!id) return refuse(anchor, { title: 'This chat has not started yet' });
  const from = chatProgram(ctx.tab().type);
  const slice = turnSliceOf(ctx.turns(), box, ctx.lastAi());
  const got = agentPrograms();
  let list: any = got.v;
  if (!list) {
    try {
      list = await got.p;
    } catch (e) {
      return showErr(e);
    }
  }
  let worktree = false;
  const native = canNativeFork(from, from, !!ctx.can().fork, false, slice.messageId);
  const sameRow = `<button class="mi" data-fork-agent="${esc(from)}" title="${esc(`Fork with ${agentName(from)}\nStarts a sibling chat in Orchestration up to turn ${slice.turn} without altering this chat.`)}">${icon('branch')}Fork with ${esc(agentName(from))}<span class="d">${native ? 'same agent' : 'snapshot'}</span></button>`;
  const others = AGENT_IDS.filter((a) => a !== from && chatOn(a)).map((a) => {
    const s = providerState(list, a);
    return `<button class="mi" data-fork-agent="${esc(a)}"${s.note ? ` aria-disabled="true" data-why="${esc(s.hint)}"` : ''} title="${esc(`Fork with ${agentName(a)}\n${s.note ? s.hint || `${agentName(a)} is not installed.` : `Starts a sibling ${agentName(a)} chat in Orchestration with context up to turn ${slice.turn}.`}`)}">${icon('agent')}Fork with ${esc(agentName(a))}<span class="d">${esc(s.note)}</span></button>`;
  }).join('');
  const wtRow = `<div class="sep"></div><button class="mi chk" data-fork-wt role="menuitemcheckbox" aria-checked="false" title="In new git worktree&#10;Creates a fresh git worktree on a new branch for the forked chat.">${icon('branch')}In new git worktree</button>`;
  const rows = `<div class="mh"><i class="mh-ic">${icon('branch')}</i><span class="mh-n">Fork from turn ${slice.turn}</span></div>${sameRow}${others ? `<div class="sep"></div>${others}` : ''}${wtRow}`;
  const r = anchor.getBoundingClientRect();
  popMenu(r.left, r.bottom + 4, rows, (m) => {
    if (m.dataset.forkWt != null) {
      worktree = !worktree;
      m.setAttribute('aria-checked', String(worktree));
      return;
    }
    const to = m.dataset.forkAgent;
    if (!to) return;
    if (m.getAttribute('aria-disabled')) return tell(anchor, { title: `Can't fork with ${agentName(to)}`, line: m.dataset.why || '', ms: 4000 });
    const mode = preferredModeOf(to, ctx.pid());
    void forkFromTurn({ id, from, to, pid: ctx.pid(), turn: slice.turn, before: slice.before, messageId: slice.messageId, canFork: ctx.can().fork, worktree, ...(mode ? { mode } : {}) })
      .then((res) => setSave(`forked turn ${res.turn} to ${agentName(res.agent)}${res.worktree ? ' in a new worktree' : ''}`))
      .catch(showErr);
  }, false, undefined, { keep: anchor });
  if (!menuEl()) return;
  forkOn = anchor;
  onMenuClose(() => (forkOn = null), { once: true });
  holdFocus(() => menuQuery<HTMLElement>('button.mi'));
}

export function createFork(ctx: ForkMenuCtx) {
  return (box: Line, over: HTMLElement = box) => forkTurnMenu(ctx, box, over);
}
