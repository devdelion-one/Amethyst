import path from 'path';
import * as chatlog from './chatlog.ts';
import * as submodel from './submodel.ts';
import * as subend from './subend.ts';
import * as workflows from './workflows.ts';
import * as subs from './subs.ts';
import * as behind from './behind.ts';
import { auth } from './auth.ts';
import { keyOf } from './spares.ts';
import { claudeOwn, limitHeld } from './holds.ts';
import { transcriptsDir, subagentsDir, firstAsked, search } from './transcripts.ts';
import { sessionUsage } from './subfile.ts';
import { dataDir } from '../base/datadir.ts';
import type { AgentDef, Chat, Kit } from './chat.ts';

export const ADAPTER = '@agentclientprotocol/claude-agent-acp@0.97.0';
const CC_BG = /^Command running in background with ID:/;
const CC_ENTERED = /worktree at [“"']([^”"']+)[”"']/i;
const ccWorktrees = new WeakMap<Chat, Map<string, { entered: boolean; path: string }>>();
const ccText = (u: any) => (Array.isArray(u.content) ? u.content : []).map((x: any) => (x?.content?.type === 'text' ? x.content.text : '')).join('\n');
function claudeMarks(c: Chat, u: any) {
  if (!u?.toolCallId || !/^tool_call/.test(u.sessionUpdate || '')) return u;
  const m = u._meta || {}, name = m.claudeCode?.toolName;
  let out = u;
  if (typeof m.terminal_output?.data === 'string' && CC_BG.test(m.terminal_output.data)) out = { ...out, _meta: { ...out._meta, liveOutput: { ...m.liveOutput, bg: true } } };
  if (!ccWorktrees.has(c)) ccWorktrees.set(c, new Map());
  const calls = ccWorktrees.get(c)!;
  if ((name === 'EnterWorktree' || name === 'ExitWorktree') && !calls.has(u.toolCallId)) calls.set(u.toolCallId, { entered: name === 'EnterWorktree', path: '' });
  const w = calls.get(u.toolCallId);
  if (!w) return out;
  if (w.entered && typeof u.rawInput?.path === 'string' && u.rawInput.path) w.path = u.rawInput.path;
  const where = w.entered ? (u.status === 'completed' && CC_ENTERED.exec(ccText(u))?.[1]) || w.path : '';
  return { ...out, _meta: { ...out._meta, worktree: { entered: w.entered, path: where } } };
}
export const claudeFix = (c: Chat, u: any) => claudeMarks(c, subs.claudeSub(u));

export function claudeAgent(k: Kit): AgentDef {
  function meta(c: Chat) {
    const options = { thinking: { type: 'adaptive', display: 'summarized' }, ...(c.wt && !c.wt.gone ? { projectConfigRoot: c.wt.root } : {}), ...c.meta?.claudeCode?.options, additionalDirectories: [dataDir(k.home(c))], ...(c.memory ? { settings: c.memory } : {}) };
    return { ...c.meta, claudeCode: { ...c.meta?.claudeCode, options, emitRawSDKMessages: [{ type: 'assistant' }, ...behind.RAW] } };
  }
  function opened(c: Chat, _s: any, first: boolean) {
    if (!first || !c.sessionId || !c.cwd) return;
    if (c.rousing) {
      for (let i = c.events.length - 1; i >= 0; i--) {
        const u = chatlog.updateOf(c.events[i]);
        if (u?.sessionUpdate === 'usage_update' && typeof u.cost?.amount === 'number') {
          c.claudeBaseCost = u.cost.amount;
          return;
        }
      }
      return;
    }
    const u = sessionUsage(path.join(transcriptsDir(c.cwd), c.sessionId + '.jsonl'), subagentsDir(c.cwd, c.sessionId));
    if (!u) return;
    if (u.cost) c.claudeBaseCost = u.cost.amount;
    k.emit(c, { type: 'update', update: { sessionUpdate: 'usage_update', used: u.used, size: u.size, ...(u.cost ? { cost: u.cost } : {}) } });
  }
  function see(c: Chat, raw: any) {
    behind.saw(c, raw);
    let u = claudeFix(c, chatlog.slim(raw));
    if (u?.sessionUpdate === 'usage_update' && u.cost && typeof u.cost.amount === 'number' && c.claudeBaseCost) {
      u = { ...u, cost: { ...u.cost, amount: u.cost.amount + c.claudeBaseCost } };
    }
    return limitHeld(c, u) ? [] : [u];
  }
  function watch(c: Chat, u: any, id: string) {
    const m = u._meta;
    const emitAll = (us: any[]) => !c.ended && us.forEach((update) => k.emit(c, { type: 'update', update }));
    if (m.claudeCode?.toolName === 'Agent') {
      const done = u.status === 'completed' || u.status === 'failed';
      if (u.status === 'completed' && subs.claudeSub(u)._meta?.sub?.bg) subend.watch(c, id, emitAll);
      else if (done) subend.finishUsage(c, id, emitAll);
      else {
        submodel.watch(c, id, (ranOn: string) => !c.ended && k.emit(c, { type: 'update', update: subs.claudeRan(id, ranOn) }));
        subend.watch(c, id, emitAll, { usageOnly: true });
      }
    }
    if (m.claudeCode?.toolName === 'Workflow') workflows.see(c, u, (us) => us.forEach((update) => k.emit(c, { type: 'update', update })));
  }
  return {
    name: 'Claude Agent', word: 'Claude', program: 'claude', cmd: 'npx', args: ['-y', ADAPTER], adapter: ADAPTER,
    probe: 'npx --version', hint: 'Claude Agent needs Node.js (with npx) on this PC: nodejs.org.',
    protocol: 'acp', rewind: 'cut', compact: true, asking: ['default'], bypass: ['bypassPermissions'], plans: ['exit-plan-default'],
    store: { search: (root, words) => search(transcriptsDir(root), words), title: (root, id) => firstAsked(path.join(transcriptsDir(root), id + '.jsonl')), root: true, dir: transcriptsDir },
    how: (am) => auth(am),
    meta,
    spareKey: (how) => (how?.method ? keyOf(how) : null),
    opened,
    see,
    own: (c, u) => claudeOwn(c, u),
    raw: (c, m) => behind.raw(c, m, (update) => !c.ended && k.emit(c, { type: 'update', update })),
    watch,
  };
}
