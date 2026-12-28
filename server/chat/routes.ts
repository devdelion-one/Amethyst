import fs from 'fs';
import path from 'path';
import * as behind from './behind.ts';
import * as chatlog from './chatlog.ts';
import * as live from '../base/live.ts';
import * as points from './checkpoints.ts';
import * as quota from './quota.ts';
import * as review from './review.ts';
import * as accts from '../base/accounts.ts';
import * as auth from './auth.ts';
import * as spares from './spares.ts';
import { lastSpoke } from './handoff.ts';
import { configDir, memoryFiles, globalFiles, hasProjectClaude, textIndex, firstAsked, snippet } from './transcripts.ts';
import { storeImage, readImage, saveImages, handoffOf } from './images.ts';
import { canCompactNow, isModel, shrinkOn, shrinks, shrinkThen, summarize } from './shrink.ts';
import { peekContext } from './context.ts';
import { forgetModels, helperDef, helperModels } from './helpers.ts';
import { HttpError } from '../base/http.ts';
import { overlaps, WIN } from '../base/paths.ts';
import { quoteCommand } from '../base/proc.ts';
import { ADAPTER } from './claude.ts';
import { AGENTS, agentInstallInfo, agentOf, agyAuth, codexAuth, answer, approvePendingAsks, codexFork, canStart, cancel, chats, cliVersionOf, closeChat, contextOf, emit, hydrate, installAgentCli, installed, latestCliVersion, mcpFor, nap, newerVersion, openChat, prompt, recheck, rewindInPlace, rewindSwap, rpc, sendNow, setOption, unqueue, updateAgentCli, wake, whyOf } from './agents.ts';
import type { ChatPlace } from '../../public/base/types.ts';
import type { Routes } from '../base/http.ts';
import type { Chat, Ev, Shrunk } from './chat.ts';

const chatOf = (id: unknown) => {
  const c = chats.get(String(id || ''));
  if (!c) throw new HttpError(404, 'that chat has ended');
  if (c.ended) throw new HttpError(410, 'that chat has ended');
  return c;
};
const busyNear = (c: Chat) => [...chats.values()].filter((x) => x !== c && behind.atWork(x) && !x.ended && overlaps(x.cwd, c.cwd));
function otherBusy(c: Chat, what: string) {
  const other = busyNear(c)[0];
  if (other) throw new HttpError(409, `${live.get(other.id)?.title || 'Another chat'} is working in this folder. ${what === 'keep' ? 'Keep' : 'Reject'} waits until it's done.`);
}
function placeIn(p: any, go: boolean, from: number): ChatPlace {
  const name = (v: unknown) => (typeof v === 'string' && v.length <= 60 && /^[\w+-]*$/.test(v) ? v : null);
  const o = p && typeof p === 'object' ? p : {}, set = 'set' in o ? name(o.set) : null, ed = 'ed' in o ? name(o.ed) : null, near = 'near' in o ? name(o.near) : null;
  if (o.orch === true) return { orch: true, go, from, at: Date.now() };
  if (set == null && ed == null && near == null) throw new HttpError(400, 'place: { set }, { ed } or { orch: true }, an id or + for a new one');
  return { ...(set != null ? { set } : ed != null ? { ed } : {}), ...(near ? { near } : {}), go, from, at: Date.now() };
}
function openLogin(method: string | null, agent = 'claude') {
  const cmd = AGENTS[agent].login?.cmd() || `npx -y ${ADAPTER} --cli auth login ${auth.METHODS[method!]?.login}`;
  const env = agent === 'codex' ? codexAuth.activeEnv() : {};
  return auth.openWindow(`Sign in to ${AGENTS[agent].name}`, cmd, env);
}

const saidCache = new Map<string, { size: number; n: number; last: Ev | undefined; text: string }>();
function saidText(evs: Ev[]) {
  let text = '';
  for (const e of evs) {
    if (e.type === 'you' && e.text) text += (text ? '\n\n' : '') + e.text + '\n\n';
    else if (e.type === 'update' && e.update?.sessionUpdate === 'agent_message_chunk' && e.update.content?.type === 'text' && !e.update._meta?.sub?.parent) text += e.update.content.text;
  }
  return text.trim();
}
async function saidIn(id: string) {
  const c = chats.get(id);
  if (!c) return '';
  const disk = c.kept && !c.hydrated && !c.events.length;
  const size = disk ? await chatlog.sizeOf(id) : -1, n = c.events.length, last = c.events.at(-1);
  const had = saidCache.get(id);
  if (had && had.size === size && had.n === n && had.last === last) return had.text;
  const text = saidText(disk ? await chatlog.readSlowly(id) : c.events);
  saidCache.set(id, { size, n, last, text });
  return text;
}

async function promptJob({ id, prompt: text, images, ctx, worktree, points: keep, from, qid: asQid }: any) {
  const c = wake(chatOf(id));
  if (!((typeof text === 'string' && text.trim()) || images?.length)) throw new HttpError(400, 'nothing to send');
  if (!c.sessionId && c.woken) await c.woken.catch(() => {});
  if (!c.sessionId) throw new HttpError(409, 'the agent is not ready yet');
  c.pointsOff = keep === false;
  if ((worktree === true || (worktree && typeof worktree === 'object')) && !c.spoke && !c.wt && !c.busy && !c.homing) c.wantWt = worktree === true ? {} : { from: typeof worktree.from === 'string' ? worktree.from : undefined, carry: worktree.carry === true };
  const msg = { qid: typeof asQid === 'string' && /^[a-z0-9]{1,12}$/.test(asQid) ? asQid : Math.random().toString(36).slice(2, 10), text: String(text || '').trim().slice(0, 100000), images: saveImages(c, images), ctx: contextOf(c, ctx), ...(typeof from === 'string' && /^[\w-]{1,40}$/.test(from) ? { from } : {}) };
  const waits = !c.busy && !!c.quota?.on && !c.quota.sending && !!msg.from, first = !c.busy && !waits && !!c.held && c.queue.length > 0;
  if (!c.busy && !waits && !first) prompt(c, msg).catch(() => {});
  else {
    c.queue.push(msg);
    emit(c, { type: 'queued', qid: msg.qid, text: msg.text, images: msg.images.map((i) => ({ path: i.path })), ...(msg.from ? { from: msg.from } : {}) });
    if (first) prompt(c, c.queue.shift()!).catch(() => {});
  }
  return { ok: true, images: msg.images.map((i) => i.path), qid: msg.qid, queued: c.queue.includes(msg) };
}
async function postAfterQuota(id: string, message: { text: string; images: { path: string }[] } | null) {
  if (message) return promptJob({ id, prompt: message.text, images: message.images, points: !chatOf(id).pointsOff });
  const c = wake(chatOf(id)), next = c.queue.shift();
  if (next) prompt(c, next).catch(() => {});
}
async function cancelJob(id: unknown) {
  cancel(chatOf(id));
  return { ok: true };
}
async function unqueueJob(id: unknown, qid: unknown, back = false) {
  if (qid == null) throw new HttpError(400, 'qid: the queued message to take back');
  unqueue(chatOf(id), String(qid), back);
  return { ok: true };
}
async function nowJob(id: unknown, qid: unknown) {
  if (qid == null) throw new HttpError(400, 'qid: the queued message to send now');
  await sendNow(wake(chatOf(id)), String(qid));
  return { ok: true };
}
async function answerJob(id: unknown, ask: unknown, optionId: string | null, content?: unknown) {
  answer(chatOf(id), ask, optionId, content);
  return { ok: true };
}
async function modeJob(id: unknown, mode: unknown, config?: any) {
  if (typeof mode !== 'string') throw new HttpError(400, 'mode: the id of a mode');
  const c = wake(chatOf(id));
  await c.woken;
  const own = AGENTS[c.agent].setMode?.(c, mode, config);
  if (own) await own;
  else {
    await rpc(c, 'session/set_mode', { sessionId: c.sessionId, modeId: mode });
    emit(c, { type: 'update', update: { sessionUpdate: 'current_mode_update', currentModeId: mode } });
  }
  approvePendingAsks(c);
  return { ok: true };
}
async function configJob(id: unknown, config: any) {
  if (!config) throw new HttpError(400, 'config: { id, value }');
  const c1 = chatOf(id), a1 = AGENTS[c1.agent];
  if (a1.ownEffort && config.id === a1.effortId) {
    if (c1.asleep) hydrate(c1);
    else if (c1.woken) await c1.woken;
    if (a1.ownEffort(c1, config.value)) return { ok: true };
  }
  const c = wake(c1);
  await c.woken;
  if (isModel(c, config)) {
    if (c.shrinking) {
      c.shrinking.to = config;
      return { ok: true, shrink: 'after' };
    }
    if (shrinks(c, config)) return { ok: true, ...(await shrinkThen(c, config)) };
  }
  const own = AGENTS[c.agent].setMode?.(c, undefined, config);
  if (own) await own;
  else if (typeof config.id === 'string') await setOption(c, config);
  else throw new HttpError(400, 'nothing to send');
  approvePendingAsks(c);
  return { ok: true };
}
function sendJob(b: any) {
  if (b.cancel) return cancelJob(b.id);
  if (b.unqueue != null) return unqueueJob(b.id, b.unqueue);
  if (b.now != null) return nowJob(b.id, b.now);
  if (b.ask != null) return answerJob(b.id, b.ask, b.optionId, b.content);
  if (typeof b.mode === 'string') return modeJob(b.id, b.mode, b.config);
  if (b.config) return configJob(b.id, b.config);
  return promptJob(b);
}

async function setOwner({ id, to, place, go, done }: { id: unknown; to?: unknown; place?: any; go?: unknown; done?: unknown }, am = 1) {
  const c = chats.get(String(id || ''));
  if (!c || !live.get(c.id)) throw new HttpError(404, 'no such chat');
  if (done != null) {
    if (live.get(c.id)?.place?.at === Number(done)) live.set(c.id, { place: null });
    return { ok: true, am: auth.amOf(c) };
  }
  const n = to == null ? am : Number(to);
  if (!Number.isInteger(n) || n < 1 || n > 999) throw new HttpError(400, 'to: the number of an Amethyst');
  const where = place ? placeIn(place, go !== false, am) : null;
  auth.pinAm(n);
  if (auth.amOf(c) !== n) auth.giveTo(c, n);
  live.set(c.id, { place: where });
  return { ok: true, am: n };
}
async function deleteChat(id: unknown) {
  const key = String(id || '');
  saidCache.delete(key);
  closeChat(key);
  return { ok: true };
}
const reviewList = async (id: unknown) => review.list(chatOf(id));
const reviewTurns = async (id: unknown) => review.turns(chatOf(id));

const forUsage = {
  pin: (am: number) => auth.pinAm(am),
  codex: async (id?: string) => {
    if (!(await installed(AGENTS.codex))) return null;
    const who = codexAuth.accountEnvFor(id);
    return who ? { cmd: AGENTS.codex.cmd, args: AGENTS.codex.args, acc: who.acc, env: who.env } : null;
  },
  claude: (id: string | null | undefined, am: number) => auth.claudeFor(id, am),
  rest: async (am: number, bg: number, agyToo: boolean) => {
    const [codexOk, agy, cursor, copilot, grok] = await Promise.all([installed(AGENTS.codex).catch(() => false), installed(AGENTS.antigravity).catch(() => false), installed(AGENTS.cursor).then((v) => (v ? AGENTS.cursor.info!() : null), () => null), installed(AGENTS.copilot).then((v) => (v ? AGENTS.copilot.info!() : null), () => null), installed(AGENTS.grok).then((v) => (v ? AGENTS.grok.info!() : null), () => null), (!bg || Date.now() - auth.claudeCode.at > bg) && auth.readClaudeCode()]);
    const agyLims = agy && agyToo ? await agyAuth.limits(bg || 60e3) : [];
    const { accounts, account } = auth.authInfo(am), a = auth.readAuth();
    const deduped = auth.takeClaudeDedup();
    const ams = Object.fromEntries([1, ...Object.keys(a.ams || {}).map(Number)].map((n) => [n, auth.accountNow(a, n).id]));
    return { claude: { accounts: auth.claudeCode.path ? accounts : null, account, ams, ...(deduped ? { deduped } : {}) }, codex: codexOk ? codexAuth.accountsInfo() : null, antigravity: agy ? { ...agyAuth.info(), limits: agyLims } : null, cursor, copilot, grok };
  },
};

const ROUTES: Routes = {
  'POST /api/image': async (im, _q, cwd) => ({ path: storeImage(cwd, im).path }),
  'GET /api/img': async (_, q, root: string) => readImage(root, String(q!.get('name') || '')),
  'GET /api/agents': async (_b, q, _r, _p, _R, am = 1) => {
    auth.pinAm(am);
    const again = !!q?.get('again'), wantLatest = !!q?.get('latest');
    if (again) {
      recheck();
      auth.forgetSignIn();
      forgetModels();
    }
    const [, codexOk, infos, agents] = await Promise.all([
      auth.claudeCodeNow(again),
      AGENTS.codex.signedIn!(),
      Promise.all(Object.entries(AGENTS).flatMap(([id, a]) => (a.info ? [Promise.resolve(a.info()).then((v) => [id, v])] : []))),
      Promise.all(
        Object.entries(AGENTS).map(async ([id, a]) => {
          const [version, cliVersion, latest] = await Promise.all([installed(a), cliVersionOf(id, a, again), wantLatest ? latestCliVersion(id, again) : Promise.resolve(null)]);
          return { id, name: a.name, version, cliVersion, ...(wantLatest ? { latest, updateAvailable: newerVersion(cliVersion, latest) } : {}), ...agentInstallInfo(id), hint: a.hint };
        }),
      ),
    ]);
    return {
      available: true,
      auth: auth.authInfo(am),
      codex: { signedIn: codexOk, line: 'your Codex CLI sign-in' },
      ...Object.fromEntries(infos),
      agents,
    };
  },
  'POST /api/agent/cli-update': async (body) => updateAgentCli(String(body.agent || '')),
  'POST /api/agent/cli-install': async (body) => installAgentCli(String(body.agent || '')),
  'GET /api/agent/models': async (_b, q) => {
    const agent = String(q?.get('agent') || '');
    helperDef(agent);
    return helperModels(agent);
  },
  'PUT /api/agent/auth': async (body, _q, _r, _p, _R, am = 1) => {
    const method = body.method == null ? null : String(body.method);
    const own = typeof body.agent === 'string' ? agentOf(body.agent)?.saveKey : undefined;
    if (own) return own(body);
    if (method && !auth.METHODS[method]) throw new HttpError(400, 'no such way to sign in');
    const { codex, antigravity, cursor, copilot, grok, accounts, account, ams } = auth.readAuth();
    auth.saveAuth({ ...(method ? { method, ...auth.settingsFor(method, body) } : { off: true }), codex, antigravity, cursor, copilot, grok, accounts, account, ams });
    spares.clearSpares();
    spares.fill();
    return auth.authInfo(am);
  },
  'POST /api/agent/account': async ({ id, agent, relogin }, _q, _r, _p, _R, am = 1) => {
    if (agent === 'codex') {
      if (!(await installed(AGENTS.codex))) throw new HttpError(424, AGENTS.codex.hint);
      const { acc, env, cmd, shown } = await codexAuth.prepareLogin(id, relogin === true);
      auth.forgetCodexLimits(acc.id);
      const r = auth.openWindow('Sign in to Codex', cmd, env);
      return { opened: r.opened, cmd: shown, id: acc.id, auth: codexAuth.accountsInfo() };
    }
    await auth.readClaudeCode(true);
    if (!auth.claudeCode.path) throw new HttpError(424, 'Install Claude Code first, then add an account.');
    const a = auth.readAuth();
    let acc = id == null ? null : auth.accountsOf(a).find((x) => x.id === id);
    if (id != null && !acc) throw new HttpError(404, 'no such account');
    if (!acc) {
      const empty = (a.accounts || []).find((x) => x.dir && !auth.claudeCode.accounts[x.id]?.signedIn);
      if (empty) {
        acc = empty;
      } else {
        let n = 2;
        while ((a.accounts || []).some((x) => x.id === 'a' + n)) n++;
        acc = { id: 'a' + n, dir: `${path.resolve(configDir())}-${n}` };
        auth.writeAuth({ accounts: [...(a.accounts || []), acc] });
      }
      if (acc.dir) fs.rmSync(path.join(acc.dir, '.credentials.json'), { force: true });
    } else if (relogin) {
      await auth.ccRun(auth.claudeCode.path, ['auth', 'logout'], { ...auth.envFor({ method: null, cfg: {} }), ...auth.accountEnv(acc) }).catch(() => {});
      if (acc.dir) fs.rmSync(path.join(acc.dir, '.credentials.json'), { force: true });
    }
    auth.forgetLimits(acc.id);
    auth.tidy(acc);
    const exe = auth.claudeCode.path, run = /\.js$/i.test(exe) ? `node ${quoteCommand(exe)}` : quoteCommand(exe);
    const env = auth.accountEnv(acc), shown = acc.dir ? (WIN ? `$env:CLAUDE_CONFIG_DIR="${acc.dir}"; claude auth login` : `CLAUDE_CONFIG_DIR='${acc.dir}' claude auth login`) : 'claude auth login';
    const r = auth.FAKE_CC !== undefined ? { opened: false } : auth.openWindow('Sign in to Claude', `${run} auth login`, env);
    return { opened: r.opened, cmd: shown, id: acc.id, auth: auth.authInfo(am) };
  },
  'GET /api/agent/account': async (_b, q, _r, _p, _R, am = 1) => {
    const id = String(q?.get('id') ?? '');
    if (q?.get('agent') === 'codex') {
      const who = codexAuth.accountEnvFor(id);
      if (!who) throw new HttpError(404, 'no such account');
      if (!who.signedIn) throw new HttpError(409, 'That account is not signed in yet.');
      const limits = await auth.codexLimitsOf(id, 60e3);
      if (limits == null) throw new HttpError(502, "Couldn't read Codex limits.");
      return { limits, busy: codexAuth.busyCount() };
    }
    await auth.claudeRead();
    const a = auth.readAuth();
    if (!auth.accountsOf(a).some((x) => x.id === id)) throw new HttpError(404, 'no such account');
    if (!auth.claudeCode.accounts[id]?.signedIn) throw new HttpError(409, 'That account is not signed in yet.');
    const limits = await auth.limitsOf(id, undefined, am);
    const busy = auth.auth(am).method === 'claude' ? [...chats.values()].filter((c) => auth.amOf(c) === am && auth.answering(c)).length : 0;
    return { limits, busy, terms: id === auth.accountNow(a, am).id ? 0 : auth.termsOff(id, am) };
  },
  'POST /api/agent/account/wake': async ({ id }, _q, _r, _p, _R, am = 1) => auth.wakeAccount(id, am),
  'GET /api/agent/accounts/setup': async (_b, _q, _r, _p, _R, am = 1) => {
    await auth.claudeRead();
    const a = auth.readAuth();
    return { inUse: auth.accountNow(a, am).id, accounts: auth.accountsOf(a).map((x) => ({ ...auth.accountSetup(x), ...auth.claudeCode.accounts[x.id] })) };
  },
  'PUT /api/agent/account': async ({ agent, use, forget, dropAm, id: which, share, repair }, _q, _r, _p, _R, am = 1) => {
    if (agent === 'antigravity') {
      const busy = use != null ? agyAuth.use(String(use)) : agyAuth.forget(String(forget ?? ''));
      return { ...agyAuth.info(), busy };
    }
    if (agent === 'codex') {
      auth.forgetCodexLimits();
      return use != null ? codexAuth.useAccount(String(use)) : await codexAuth.forgetAccount(String(forget ?? ''));
    }
    await auth.claudeRead();
    if (share != null || repair) return auth.setShare(String(which ?? ''), share == null ? null : String(share), am);
    if (dropAm != null) {
      const n = Number(dropAm), { [n]: gone, ...rest } = auth.readAuth().ams || {};
      if (n > 1) auth.writeAuth({ ams: rest });
      for (const c of chats.values()) if (n > 1 && auth.amOf(c) === n) auth.giveTo(c);
      return auth.authInfo(am);
    }
    const a = auth.readAuth(), id = String(use ?? forget ?? ''), was = auth.accountNow(a, am).id;
    const acc = auth.accountsOf(a).find((x) => x.id === id);
    if (!acc) throw new HttpError(404, 'no such account');
    const cc = auth.claudeCode;
    if (forget != null && !acc.dir) {
      if (cc.path) await auth.ccRun(cc.path, ['auth', 'logout'], auth.envFor({ method: null, cfg: {} }));
      auth.forgetLimits(id);
    } else if (forget != null) {
      const ams = Object.fromEntries(Object.entries(a.ams || {}).filter(([, x]) => x !== id));
      auth.writeAuth({ accounts: a.accounts!.filter((x) => x.id !== id), account: a.account === id ? undefined : a.account, ams });
      if (cc.path) await auth.ccRun(cc.path, ['auth', 'logout'], { ...auth.envFor({ method: null, cfg: {} }), ...auth.accountEnv(acc) }).catch(() => {});
      if (acc.dir) fs.rmSync(path.join(acc.dir, '.credentials.json'), { force: true });
      auth.forgetLimits(id);
    } else {
      await auth.readClaudeCode(true);
      if (!auth.claudeCode.accounts[id]?.signedIn) throw new HttpError(409, 'That account is not signed in yet.');
      auth.writeAuth(am > 1 ? { ams: { ...a.ams, [am]: id } } : { account: id });
    }
    const now = auth.accountNow(auth.readAuth(), am).id, moved = now !== was;
    const busy = moved ? auth.switched(am) : 0;
    await auth.readClaudeCode(true);
    return { ...auth.authInfo(am), busy, terms: moved ? auth.termsOff(now, am) : 0 };
  },
  'PUT /api/agent/owner': (b, _q, _r, _p, _R, am = 1) => setOwner(b, am),
  'POST /api/agent/login': async ({ method, agent = 'claude' }) => {
    const a = typeof agent === 'string' ? agentOf(agent) : undefined;
    if (a?.login) {
      if (!(await installed(a))) throw new HttpError(424, a.hint);
      if (a.signedIn) auth.forgetSignIn(agent);
      if (a.login.fresh) spares.clearSpares();
      return openLogin(null, agent);
    }
    if (!auth.METHODS[method]?.login) throw new HttpError(400, 'that way signs in without a terminal');
    spares.clearSpares();
    return openLogin(method);
  },
  'POST /api/agent/warm': async (b, _q, root) => {
    if (!root) return { ok: false };
    const agent = typeof b?.agent === 'string' && AGENTS[b.agent] ? b.agent : undefined;
    const mode = typeof b?.mode === 'string' ? b.mode : undefined;
    spares.want(agent, mode);
    return { ok: true };
  },
  'POST /api/agent': (b, _q, root, pid, _R, am = 1) => openChat(b, root, pid, am),
  'POST /api/agent/send': (b) => sendJob(b),
  'POST /api/agent/prompt': (b) => promptJob(b),
  'GET /api/agent/quota/all': (_b, _q, _r, _p, _R, am = 1) => ({ on: quota.isArmedAll(am) }),
  'POST /api/agent/quota': (b, _q, _r, _p, _R, am = 1) => (b.all === true ? quota.armAll(!!b.on, am) : quota.set(chatOf(b.id), b)),
  'POST /api/agent/cancel': ({ id }) => cancelJob(id),
  'POST /api/agent/mode': ({ id, mode }) => modeJob(id, mode),
  'POST /api/agent/config': ({ id, config }) => configJob(id, config),
  'POST /api/agent/unqueue': ({ id, qid, back }) => unqueueJob(id, qid, back === true),
  'POST /api/agent/now': ({ id, qid }) => nowJob(id, qid),
  'POST /api/agent/answer': ({ id, ask, optionId, content }) => answerJob(id, ask, optionId, content),
  'GET /api/agent/shrink/can': (_b, q) => {
    const c = chatOf(q!.get('id'));
    if (c.asleep) hydrate(c);
    return { can: canCompactNow(c), on: shrinkOn(c) };
  },
  'POST /api/agent/shrink': ({ id, on }) => {
    const c = chatOf(id);
    if (c.asleep) hydrate(c);
    if (shrinkOn(c) !== !!on) emit(c, { type: 'shrinkMode', on: !!on });
    return { ok: true, on: !!on };
  },
  'GET /api/agent/context': async (_b, q) => {
    const c1 = chatOf(q!.get('id'));
    if (c1.agent !== 'claude') throw new HttpError(400, 'Only Claude chats can show what their context is made of.');
    const held = (x: Chat) => x.busy || x.queue.length || x.asks.size || x.homing || x.rousing || x.shrinking;
    if (held(c1)) return { busy: true, ...(c1.ctxSeen || {}) };
    const c = wake(c1);
    if (!c.sessionId && c.woken) await c.woken.catch(() => {});
    if (!c.sessionId) throw new HttpError(409, 'The agent is not ready yet.');
    if (held(c)) return { busy: true, ...(c.ctxSeen || {}) };
    return await peekContext(c);
  },
  'POST /api/agent/switch': async ({ id, to, shrink }) => {
    const c0 = chatOf(id), from = c0.agent;
    if (typeof to !== 'string' || !AGENTS[to]) throw new HttpError(400, 'no such agent');
    if (to === from) throw new HttpError(400, `This chat already runs on ${AGENTS[from].name}.`);
    behind.mustRest(c0, 'Wait for this turn to end, or stop it, then continue with another agent.', 'continue with another agent');
    if (c0.busy || (c0.queue.length && !c0.held) || c0.asks.size || c0.homing || c0.rousing) throw new HttpError(409, 'Wait for this turn to end, or stop it, then continue with another agent.');
    const { a } = await canStart(to, auth.amOf(c0));
    if (c0.asleep) hydrate(c0);
    const said = c0.events.some((e) => e.type === 'you' || chatlog.updateOf(e)?.sessionUpdate === 'user_message_chunk');
    let shrinkState: Shrunk['state'] | undefined, shrinkWhy = '';
    const wantShrink = shrink === true || (shrink !== false && shrinkOn(c0));
    if (said && wantShrink && canCompactNow(c0)) {
      const r = await summarize(c0, AGENTS[from].name, a.name, null);
      c0.busy = false;
      c0.stopped = false;
      shrinkState = r.state;
      shrinkWhy = r.text;
      if (!c0.ended) emit(c0, r.end(a.name));
    }
    const was = { agent: from, sessionId: c0.sessionId, spoke: c0.spoke, sessions: c0.sessions, carry: c0.carry, state: new Map(c0.state), asleep: c0.asleep, codexModel: c0.codexModel, codexEffort: c0.codexEffort, codexMode: c0.codexMode, codexBase: c0.codexBase, codexModels: c0.codexModels, codexModePresets: c0.codexModePresets, agySkip: c0.agySkip, agySandbox: c0.agySandbox, cursorForce: c0.cursorForce, copilotAll: c0.copilotAll, grokMode: c0.grokMode, canList: c0.canList, canSteer: c0.canSteer };
    const since = lastSpoke(c0.events, to, from);
    const sessions = { ...c0.sessions, ...(c0.sessionId ? { [from]: c0.sessionId } : {}) };
    nap(c0);
    for (const kind of ['ready', 'available_commands_update', 'current_mode_update', 'config_option_update']) c0.state.delete(kind);
    Object.assign(c0, { agent: to, sessions, sessionId: sessions[to] || null, spoke: !!sessions[to], carry: said ? { from, since } : null, hydrated: true, codexModel: undefined, codexEffort: undefined, codexMode: undefined, codexBase: undefined, codexModels: [], codexModePresets: [], codexUse: undefined, agySkip: false, agySandbox: false, agySteps: null, cursorForce: false, copilotAll: false, grokMode: undefined, canList: undefined, canSteer: undefined });
    const c = wake(c0);
    try {
      await c.woken;
    } catch (e: any) {
      Object.assign(c, { ...was, state: was.state });
      nap(c);
      const ready = was.state.get('ready');
      if (ready) emit(c, { ...ready });
      throw e instanceof HttpError ? e : new HttpError(502, `${a.name} couldn't start: ${whyOf(e)}`);
    }
    quota.clear(c);
    if (said) emit(c, { type: 'switch', from, to });
    live.set(c.id, { program: a.program });
    c.saved();
    return { ok: true, agent: to, name: a.name, ...(shrinkState ? { shrink: shrinkState } : {}), ...(shrinkWhy ? { shrinkWhy } : {}) };
  },
  'GET /api/agent/handoff': (_b, q) => {
    const c = chatOf(q!.get('id'));
    if (c.asleep) hydrate(c);
    const to = q!.get('to') || c.agent, from = q!.get('from') || undefined;
    if (!AGENTS[to] || (from && !AGENTS[from])) throw new HttpError(400, 'no such agent');
    const since = q!.has('since') ? Number(q!.get('since')) : undefined, before = Number(q!.get('before')) || undefined;
    const h = handoffOf(c, to, { from, since: Number.isFinite(since) ? since : undefined, before, all: q!.get('all') === '1' });
    const rel = h.parts.saved && path.relative(c.cwd, h.parts.saved);
    const saved = rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.replace(/\\/g, '/') : h.parts.saved;
    return { text: h.text, turns: h.turns, from: h.from, to, parts: { ...h.parts, saved } };
  },
  'POST /api/agent/fork': async ({ id, messageId, inPlace }) => {
    if (inPlace) return rewindInPlace(chatOf(id), messageId);
    const c = wake(chatOf(id));
    await c.woken;
    const a = AGENTS[c.agent];
    if (a.rewind === 'none') throw new HttpError(400, `${a.name} cannot rewind a chat here.`);
    const cut = c.events.findLastIndex((e) => e.type === 'switch');
    if (cut >= 0 && typeof messageId === 'string' && messageId && c.events.findIndex((e) => chatlog.updateOf(e)?.messageId === messageId) < cut) throw new HttpError(400, 'This message is from before the chat changed agents: go back only to messages after that.');
    if (!c.sessionId) throw new HttpError(409, 'the agent is not ready yet');
    if (a.rewind === 'copy') {
      if (typeof messageId === 'string' && messageId && !c.events.some((e) => chatlog.updateOf(e)?.messageId === messageId)) throw new HttpError(404, "That message isn't in this chat's log, so the chat can't go back to it.");
      c.forked ={ session: '', key: typeof messageId === 'string' ? messageId : null, copy: true };
      return { copy: true };
    }
    if (a.protocol === 'codex') {
      const session = await codexFork(c, typeof messageId === 'string' && messageId ? messageId : null, false);
      c.forked = { session, key: typeof messageId === 'string' ? messageId : null };
      return { sessionId: session };
    }
    const at = typeof messageId === 'string' && messageId ? { _meta: { jetbrains: { air: { fork: { version: 1, messageId } } } } } : {};
    const r = await rpc(c, 'session/fork', { sessionId: c.sessionId, cwd: c.cwd, mcpServers: await mcpFor(c), ...at });
    if (!r?.sessionId) throw new HttpError(502, 'the agent could not go back');
    c.forked = { session: r.sessionId, key: typeof messageId === 'string' ? messageId : null };
    return { sessionId: r.sessionId };
  },
  'POST /api/agent/rewind': async ({ id, messageId }) => {
    const c = chatOf(id);
    const busy = busyNear(c).map((x) => live.get(x.id)?.title || 'another chat');
    return { busy, worktree: !!(c.wt && !c.wt.gone), ...(await points.plan(c, typeof messageId === 'string' ? messageId : null)) };
  },
  'POST /api/agent/rewind/files': async ({ id, token, picks }) => {
    const c = chatOf(id);
    behind.mustRest(c, 'Stop the chat first, then go back.', 'go back');
    const other = busyNear(c)[0];
    if (other) {
      const who = live.get(other.id)?.title;
      throw new HttpError(409, `${who ? `Another chat (“${who}”)` : 'Another chat'} is working in this folder: the files stay as they are. Wait for it or stop it, then go back.`);
    }
    return points.apply(c, String(token || ''), Array.isArray(picks) ? picks.map(String) : []);
  },
  'POST /api/agent/rewind/undo': async ({ undo, chat }) => {
    const files = undo ? await points.unapply(String(undo)) : { done: [], skipped: [] };
    if (chat) await rewindSwap(String(chat));
    return files;
  },
  'GET /api/agent/edits': (_b, q) => reviewList(q!.get('id')),
  'GET /api/agent/edits/file': async (_b, q) => review.file(chatOf(q!.get('id')), String(q!.get('path') || '')),
  'GET /api/agent/edits/turns': (_b, q) => reviewTurns(q!.get('id')),
  'GET /api/agent/edits/turn': async (_b, q) => review.turnFile(chatOf(q!.get('id')), Number(q!.get('n')), String(q!.get('path') || '')),
  'POST /api/agent/edits/keep': ({ id, paths, path: one, base }) => {
    const c = chatOf(id);
    otherBusy(c, 'keep');
    return review.keep(c, { paths: Array.isArray(paths) ? paths.map(String) : undefined, path: typeof one === 'string' ? one : undefined, base: typeof base === 'string' ? base : null });
  },
  'POST /api/agent/edits/reject': ({ id, paths }) => {
    const c = chatOf(id);
    behind.mustRest(c, 'Wait for this turn to end, or stop it, then reject.', 'reject');
    otherBusy(c, 'reject');
    return review.reject(c, Array.isArray(paths) ? paths.map(String) : []);
  },
  'POST /api/agent/edits/undo': async ({ undo }) => review.unreject(String(undo || '')),
  'POST /api/agent/edits/write': ({ id, path: one, text, mtime }) => {
    const c = chatOf(id);
    behind.mustRest(c, 'Wait for this turn to end, or stop it, then reject.', 'reject');
    otherBusy(c, 'reject');
    return review.save(c, String(one || ''), String(text ?? ''), Number(mtime));
  },
  'GET /api/agent/memory': async (_b, _q, root, _p, _R, am = 1) => {
    const h = accts.homeOf(auth.accountNow(auth.readAuth(), am));
    return { files: await memoryFiles(root, h.memory(root)), global: await globalFiles(h.setup), projectClaude: await hasProjectClaude(root) };
  },
  'POST /api/agent/global-claude': async (_b, _q, _r, _p, _R, am = 1) => {
    const dir = accts.homeOf(auth.accountNow(auth.readAuth(), am)).setup, abs = path.join(dir, 'CLAUDE.md');
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(abs, '', { flag: 'a' });
    return { abs };
  },
  'GET /api/agent/sessions': async (_b, q) => {
    const c = wake(chatOf(q!.get('id')));
    await c.woken;
    if (!c.canList) return { sessions: [] };
    const a = AGENTS[c.agent];
    if (a.protocol === 'codex') {
      const r = await rpc(c, 'thread/list', { cwd: c.cwd, limit: 100 });
      const sessions = (r?.data || []).map((s: any) => ({ id: s.id, title: s.name || s.preview || null, updatedAt: s.updatedAt || null, ...(s.id === c.sessionId ? { current: true } : {}) }));
      return { sessions };
    }
    const r = await rpc(c, 'session/list', { cwd: c.cwd });
    const dir = a.store?.dir?.(c.cwd) || null;
    if (dir) textIndex(dir).catch(() => {});
    const sessions: any[] = (r?.sessions || []).filter((s: any) => /^[\w-]+$/.test(s.sessionId || ''));
    const now = (s: any): any => s.sessionId === c.sessionId;
    sessions.sort((x, y) => now(y) - now(x) || String(y.updatedAt || '').localeCompare(String(x.updatedAt || '')));
    const title = async (s: any) => {
      const t = String(s.title || '').trim();
      return t && !/^\/\S+$/.test(t) ? t : (dir && (await firstAsked(path.join(dir, s.sessionId + '.jsonl')).catch(() => null))) || null;
    };
    return { sessions: await Promise.all(sessions.map(async (s) => ({ id: s.sessionId, title: await title(s), updatedAt: s.updatedAt || null, ...(s.sessionId === c.sessionId ? { current: true } : {}) }))) };
  },
  'GET /api/agent/sessions/search': async (_b, q, root) => {
    const c = chats.get(String(q!.get('id') || ''));
    const store = AGENTS[c?.agent || 'claude'].store;
    if (!store) return { hits: [] };
    const words = [...new Set(String(q!.get('q') || '').slice(0, 200).toLowerCase().split(/\s+/).filter(Boolean))];
    if (!root || !words.length) return { hits: [] };
    return { hits: await store.search(store.root || !c ? root : c.cwd, words) };
  },
  'GET /api/agent/chats/search': async (_b, q, root, pid) => {
    const words = [...new Set(String(q!.get('q') || '').slice(0, 200).toLowerCase().split(/\s+/).filter(Boolean))];
    if (!root || !words.length) return { hits: [] };
    const mine = (live.all() as any[]).filter((a) => a.kind === 'chat' && !a.under && (a.pid || '') === (pid || ''));
    const open = mine.filter((a) => a.status !== 'ended'), held = new Map(open.filter((a) => a.session).map((a) => [a.session, a]));
    const hits: { chat?: string; session?: string; program: string; title: string; snip: string; at: number }[] = [], seen = new Set<string>();
    const add = (a: any, snip: string) => !seen.has(a.id) && (seen.add(a.id), hits.push({ chat: a.id, program: a.program || '', title: a.title || '', snip, at: a.at || 0 }));
    for (const a of open) {
      const text = await saidIn(a.id);
      const low = text.toLowerCase();
      if (text && words.every((w) => low.includes(w))) add(a, snippet(text, words[0]));
    }
    const shut = (session: string, program: string, title: string, snip: string, at: number) => {
      const a = held.get(session);
      if (a) return void add(a, snip);
      if (seen.has(session)) return;
      seen.add(session);
      const was = mine.find((m) => m.session === session);
      hits.push({ session, program, title: was?.title || title, snip, at });
    };
    for (const [program, { store }] of Object.entries(AGENTS)) {
      if (!store) continue;
      for (const h of await store.search(root, words).catch(() => [])) shut(h.id, program, (store.title ? await store.title(root, h.id).catch(() => null) : h.title) || '', h.snip, h.at || 0);
    }
    const opened = hits.filter((h) => h.chat), earlier = hits.filter((h) => !h.chat).sort((x, y) => y.at - x.at);
    return { hits: [...opened.sort((x, y) => y.at - x.at), ...earlier].slice(0, 30).map(({ at, ...h }) => h) };
  },
  'DELETE /api/agent': (_b, q) => deleteChat(q!.get('id')),
};

export { ROUTES, forUsage, promptJob, postAfterQuota, cancelJob, unqueueJob, nowJob, answerJob, modeJob, configJob, setOwner, deleteChat, reviewList, reviewTurns };
