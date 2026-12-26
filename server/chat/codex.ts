import { exec } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { codexDir } from '../base/agentdirs.ts';
import * as live from '../base/live.ts';
import * as points from './checkpoints.ts';
import * as quota from './quota.ts';
import * as tails from './tails.ts';
import * as subs from './subs.ts';
import { delegatedText } from './mentions.ts';
import { imageFile, keepGenerated } from './images.ts';
import { OUT_MAX } from '../../public/base/text.ts';
import { caseKey, WIN } from '../base/paths.ts';
import { HttpError } from '../base/http.ts';
import { quoteCommand } from '../base/proc.ts';
import { appVersion } from '../base/util.ts';
import type { AgentDef, Chat, CodexAccount, CodexModel, Kit, Queued, RpcMsg, Shrunk } from './chat.ts';

function codexCmd() {
  if (!WIN) return 'codex';
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const installed = path.join(local, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe');
  return fs.existsSync(installed) ? installed : 'codex';
}
const decisionName: Record<string, string> = { accept: 'Allow once', acceptForSession: 'Always allow this session', decline: 'Decline', cancel: 'Cancel' };
const persistName: Record<string, string> = { session: 'Always allow this session' };
const CODEX_MODE_TEXT: Record<string, string> = { plan: 'Reads and plans, changes nothing', default: 'Follows your Codex approvals' };
const READ_ONLY = { type: 'readOnly', networkAccess: false };
const WORKSPACE = { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false };
const PERMS: Record<string, { name: string; description: string; sandboxPolicy: object; approvalPolicy: string; approvalsReviewer: string }> = {
  'read-only': { name: 'Read only', description: 'Reads files, asks before any change', sandboxPolicy: READ_ONLY, approvalPolicy: 'on-request', approvalsReviewer: 'user' },
  ask: { name: 'Ask for approval', description: 'Edits in the project, asks before going outside it or online', sandboxPolicy: WORKSPACE, approvalPolicy: 'on-request', approvalsReviewer: 'user' },
  'approve-for-me': { name: 'Approve for me', description: 'Edits in the project; a Codex reviewer approves or stops risky steps', sandboxPolicy: WORKSPACE, approvalPolicy: 'on-request', approvalsReviewer: 'auto_review' },
  plan: { name: 'Plan', description: CODEX_MODE_TEXT.plan, sandboxPolicy: READ_ONLY, approvalPolicy: 'on-request', approvalsReviewer: 'user' },
  'full-access': { name: 'Full access', description: 'Edits and runs anything, no checks', sandboxPolicy: { type: 'dangerFullAccess' }, approvalPolicy: 'never', approvalsReviewer: 'user' },
};
const MODE_ORDER = ['default', 'read-only', 'ask', 'approve-for-me', 'plan', 'full-access'];
const CLIENT = { clientInfo: { name: 'amethyst', title: 'Amethyst', version: appVersion() }, capabilities: { experimentalApi: true } };

function codexTool(item: any, status: string = item.status) {
  if (!item) return null;
  const kinds: Record<string, string> = { commandExecution: 'execute', fileChange: 'edit', mcpToolCall: 'other', dynamicToolCall: 'other', webSearch: 'fetch' };
  const kind = kinds[item.type];
  if (!kind) return null;
  const command = item.command || '';
  const changes = item.changes || [];
  const title = command || changes.map((x: any) => x.path).join(', ') || item.toolName || item.query || item.type;
  const state = ({ inProgress: 'in_progress', completed: 'completed', failed: 'failed', declined: 'failed' } as Record<string, string>)[status] || 'pending';
  const output = item.aggregatedOutput || item.output || '';
  return {
    toolCallId: item.id,
    kind,
    title,
    status: state,
    ...(command ? { rawInput: { command } } : { rawInput: item.arguments || { changes } }),
    ...(output ? { content: [{ type: 'content', content: { type: 'text', text: String(output).slice(0, OUT_MAX) } }] } : {}),
    ...(changes.length ? { locations: changes.map((x: any) => ({ path: x.path })) } : {}),
  };
}
const kidSays = (c: Chat, p: any, text: string) => {
  const kid = subs.kidOf(c.codexSubs, p?.threadId);
  return kid ? `${kid.name}: ${text}` : text;
};
function elicitReply(optionId: string | null, content: any) {
  if (content) return { action: 'accept', content, _meta: null };
  if (optionId === 'accept') return { action: 'accept', content: {}, _meta: null };
  if (optionId && persistName[optionId]) return { action: 'accept', content: {}, _meta: { persist: optionId } };
  return { action: optionId === 'decline' ? 'decline' : 'cancel', content: null, _meta: null };
}
const codexModelNow = (c: Chat) => c.codexModels.find((m) => m.model === c.codexModel);
const codexEfforts = (m: CodexModel | undefined) => (m?.supportedReasoningEfforts || []).map((e) => e.reasoningEffort);
function codexConfigs(c: Chat) {
  const models: Partial<CodexModel>[] = !c.codexModels.length || codexModelNow(c) ? c.codexModels : [...c.codexModels, { model: c.codexModel, displayName: c.codexModel }];
  const efforts = codexModelNow(c)?.supportedReasoningEfforts || [];
  return [
    { id: 'codex:model', name: 'Model', category: 'model', type: 'select', currentValue: c.codexModel, options: models.map((m) => ({ value: m.model, name: m.displayName || m.model, description: m.description })) },
    { id: 'codex:effort', name: 'Effort', category: 'thought_level', type: 'select', currentValue: c.codexEffort, options: efforts.map((e) => ({ value: e.reasoningEffort, name: e.reasoningEffort[0].toUpperCase() + e.reasoningEffort.slice(1), description: e.description })) },
  ].filter((x) => x.options.length);
}
const presetOf = (c: Chat, mode: string) => c.codexModePresets.find((m) => m.mode === mode);
const modeIds = (c: Chat) => (presetOf(c, 'default') ? MODE_ORDER.filter((id) => id !== 'plan' || presetOf(c, 'plan')) : c.codexModePresets.map((m) => m.mode));
const modeOpt = (c: Chat, id: string) => (id === 'default' ? { id, name: presetOf(c, id)!.name, description: CODEX_MODE_TEXT.default } : PERMS[id] ? { id, name: PERMS[id].name, description: PERMS[id].description } : { id, name: presetOf(c, id)?.name || id, description: CODEX_MODE_TEXT[id] });
const codexModes = (c: Chat) => (c.codexModePresets.length ? { currentModeId: c.codexMode, availableModes: modeIds(c).map((id) => modeOpt(c, id)) } : null);
function inputOf(msg: Queued, carried: { text: string } | null, home: string) {
  const context = msg.ctx ? `\n\nCurrent file: ${msg.ctx.path}${msg.ctx.sel ? `\nSelected text:\n${msg.ctx.sel}` : ''}` : '';
  const input: any[] = [];
  if (msg.text || context || carried) input.push({ type: 'text', text: (carried ? carried.text + '\n\n' : '') + (msg.text || '') + context });
  for (const im of msg.images) input.push({ type: 'localImage', path: imageFile(home, im.path) });
  return input;
}

function decodeJwt(token: unknown): Record<string, any> | null {
  if (typeof token !== 'string') return null;
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}
const tilde = (p: string) => (caseKey(p).startsWith(caseKey(os.homedir()) + path.sep) ? '~' + p.slice(os.homedir().length).split(path.sep).join('/') : p);

export function codexAgent(k: Kit) {
  const emitSub = (c: Chat, update: any) => k.emit(c, { type: 'update', update });
  const codexEmit = (c: Chat, us: any[]) => us.forEach((update) => emitSub(c, update));
  const configEvent = (c: Chat) => k.emit(c, { type: 'update', update: { sessionUpdate: 'config_option_update', configOptions: k.optionsOf(c, codexConfigs(c)) } });
  const accountsOf = (): CodexAccount[] => [{ id: 'default' }, ...(k.auth().codex?.accounts || [])];
  const accountNow = (): CodexAccount => {
    const id = k.auth().codex?.account;
    return accountsOf().find((x) => x.id === id) || accountsOf()[0];
  };
  const dirOf = (acc: CodexAccount) => acc.dir || codexDir();
  const envOf = (acc: CodexAccount): NodeJS.ProcessEnv => {
    if (!acc.dir) return { ...process.env };
    const env: NodeJS.ProcessEnv = { ...process.env, CODEX_HOME: acc.dir };
    delete env.OPENAI_API_KEY;
    delete env.CODEX_ACCESS_TOKEN;
    return env;
  };
  function readAccountAuth(acc: CodexAccount): { signedIn: boolean; email: string; plan: string; accountId: string } {
    try {
      const raw = fs.readFileSync(path.join(dirOf(acc), 'auth.json'), 'utf8');
      const data = JSON.parse(raw);
      if (data?.tokens?.access_token || data?.tokens?.id_token) {
        const jwt = decodeJwt(data.tokens.id_token);
        const email = typeof jwt?.email === 'string' ? jwt.email : '';
        const plan = typeof jwt?.['https://api.openai.com/auth']?.chatgpt_plan_type === 'string' ? jwt['https://api.openai.com/auth'].chatgpt_plan_type : '';
        const accountId = typeof data.tokens.account_id === 'string' ? data.tokens.account_id : '';
        return { signedIn: true, email, plan, accountId };
      }
      if (typeof data?.OPENAI_API_KEY === 'string' && data.OPENAI_API_KEY) return { signedIn: true, email: '', plan: 'API key', accountId: '' };
    } catch {}
    if (!acc.dir && (process.env.OPENAI_API_KEY || process.env.CODEX_ACCESS_TOKEN)) return { signedIn: true, email: '', plan: 'API key', accountId: '' };
    return { signedIn: false, email: '', plan: '', accountId: '' };
  }
  let pendingDedup: { email: string } | null = null;
  function dedupeAccounts() {
    const list = accountsOf();
    const seen = new Map<string, CodexAccount>();
    const drop: CodexAccount[] = [];
    for (const acc of list) {
      const info = readAccountAuth(acc);
      if (!info.signedIn) continue;
      const key = (info.accountId || info.email).trim().toLowerCase();
      if (!key) continue;
      if (seen.has(key)) {
        if (acc.dir) {
          drop.push(acc);
          pendingDedup = { email: info.email || info.accountId };
        }
      } else {
        seen.set(key, acc);
      }
    }
    if (!drop.length) return;
    const dropIds = new Set(drop.map((x) => x.id));
    for (const acc of drop) fs.rmSync(path.join(dirOf(acc), 'auth.json'), { force: true });
    const a = k.auth();
    const next = (a.codex?.accounts || []).filter((x) => !dropIds.has(x.id));
    const cur = a.codex?.account && dropIds.has(a.codex.account) ? undefined : a.codex?.account;
    try {
      k.saveAuth({ ...a, codex: { ...a.codex, accounts: next, account: cur } });
    } catch {}
  }
  function accountsInfo() {
    dedupeAccounts();
    const cur = accountNow();
    const accounts = accountsOf().map((acc) => {
      const { signedIn, email, plan } = readAccountAuth(acc);
      return { id: acc.id, dir: tilde(dirOf(acc)), signedIn, email, plan };
    });
    const deduped = pendingDedup;
    pendingDedup = null;
    return { accounts, account: cur.id, ...(deduped ? { deduped } : {}) };
  }
  const awake = (c: Chat) => c.agent === 'codex' && !c.quiet && c.kept && !c.asleep && !c.ended;
  const answering = (c: Chat) => awake(c) && (c.busy || (c.queue.length && !c.held));
  const busyCount = () => [...k.chats()].filter(answering).length;
  function handoffChat(c: Chat) {
    if (c.spoke) {
      c.carry = c.carry || { from: 'codex', since: 0 };
      c.sessionId = null;
      c.spoke = false;
      live.set(c.id, { session: null });
      c.saved();
    }
  }
  function switched() {
    k.dropSpares('codex');
    let busy = 0;
    for (const c of k.chats()) {
      if (c.agent !== 'codex' || c.quiet || !c.kept || c.ended) continue;
      if (c.asleep) {
        handoffChat(c);
        continue;
      }
      if (answering(c)) {
        c.napAfter = true;
        busy++;
      } else if (c.inited && c.sessionId && !c.rousing) {
        c.hydrated = true;
        handoffChat(c);
        k.nap(c);
      }
    }
    return busy;
  }
  async function clearAuth(acc: CodexAccount) {
    if (!process.env.MIND_FAKE_CODEX) {
      await new Promise<void>((resolve) => exec(`${quoteCommand(def.cmd)} logout`, { timeout: 15e3, windowsHide: true, env: envOf(acc) }, () => resolve()));
    }
    fs.rmSync(path.join(dirOf(acc), 'auth.json'), { force: true });
  }
  async function prepareLogin(id?: string | null, relogin = false) {
    const list = accountsOf();
    let acc = id == null ? null : list.find((x) => x.id === id) || null;
    if (id != null && !acc) throw new HttpError(404, 'no such account');
    if (!acc) {
      const empty = list.find((x) => x.dir && !readAccountAuth(x).signedIn);
      if (empty) {
        acc = empty;
      } else {
        let n = 2;
        while (list.some((x) => x.id === 'c' + n)) n++;
        acc = { id: 'c' + n, dir: `${path.resolve(codexDir())}-${n}` };
        const a = k.auth();
        k.saveAuth({ ...a, codex: { ...a.codex, accounts: [...(a.codex?.accounts || []), acc] } });
      }
      fs.rmSync(path.join(dirOf(acc), 'auth.json'), { force: true });
    } else if (relogin) {
      await clearAuth(acc);
    }
    if (acc.dir) fs.mkdirSync(acc.dir, { recursive: true });
    k.forgetSignIn('codex');
    k.forgetSignIn(`codex:${acc.id}`);
    const env = acc.dir ? { CODEX_HOME: acc.dir } : {};
    const shown = acc.dir ? (WIN ? `$env:CODEX_HOME="${acc.dir}"; codex login` : `CODEX_HOME='${acc.dir}' codex login`) : 'codex login';
    return { acc, env, cmd: `${quoteCommand(def.cmd)} login`, shown };
  }
  function useAccount(id: string) {
    const acc = accountsOf().find((x) => x.id === id);
    if (!acc) throw new HttpError(404, 'no such account');
    if (!readAccountAuth(acc).signedIn) throw new HttpError(409, 'That account is not signed in yet.');
    const was = accountNow().id;
    const a = k.auth();
    k.saveAuth({ ...a, codex: { ...a.codex, account: id } });
    k.forgetSignIn('codex');
    k.forgetSignIn(`codex:${id}`);
    const busy = was !== id ? switched() : 0;
    return { ...accountsInfo(), busy };
  }
  async function forgetAccount(id: string) {
    const acc = accountsOf().find((x) => x.id === id);
    if (!acc) throw new HttpError(404, 'no such account');
    const was = accountNow().id;
    await clearAuth(acc);
    if (acc.dir) {
      const a = k.auth();
      const next = (a.codex?.accounts || []).filter((x) => x.id !== id);
      k.saveAuth({ ...a, codex: { ...a.codex, accounts: next, account: a.codex?.account === id ? undefined : a.codex?.account } });
    }
    k.forgetSignIn('codex');
    k.forgetSignIn(`codex:${id}`);
    const now = accountNow().id;
    const busy = now !== was || id === was ? switched() : 0;
    return { ...accountsInfo(), busy };
  }
  const activeDir = () => dirOf(accountNow());
  const activeEnv = (): Record<string, string> => (accountNow().dir ? { CODEX_HOME: accountNow().dir! } : {});
  function accountEnvFor(id?: string | null) {
    const acc = id ? accountsOf().find((x) => x.id === id) : accountNow();
    if (!acc) return null;
    return { acc: acc.id, env: envOf(acc), signedIn: readAccountAuth(acc).signedIn };
  }
  function signedIn() {
    const acc = accountNow();
    if (readAccountAuth(acc).signedIn) return Promise.resolve(true);
    return k.signIn(`codex:${acc.id}`, () => new Promise((resolve) => exec(`${quoteCommand(def.cmd)} login status`, { timeout: 10e3, windowsHide: true, env: envOf(acc) }, (err) => resolve(!err))));
  }
  function kidMessage(c: Chat, m: RpcMsg) {
    const p = m.params || {}, kid = subs.kidOf(c.codexSubs, p.threadId);
    if (!kid) return;
    if (m.method === 'item/completed') c.codexOut?.delete(p.item?.id);
    if (m.method === 'item/commandExecution/outputDelta' && p.delta) {
      const runs = (c.codexOut ||= new Map()), data = ((runs.get(p.itemId) || '') + p.delta).slice(-tails.TAIL);
      runs.set(p.itemId, data);
      return k.emit(c, tails.liveEv(p.itemId, kid.id, { data: tails.clean(data) }), { pass: true });
    }
    codexEmit(c, subs.codexKid(c.codexSubs!, m, codexTool));
  }
  const bypassed = (c: Chat) => !c.helper && def.bypass.includes(c.mode() || '');
  function askOf(c: Chat, m: RpcMsg) {
    const p = m.params || {}, isCommand = m.method === 'item/commandExecution/requestApproval';
    const decisionSet = Array.isArray(p.availableDecisions) ? p.availableDecisions : ['accept', 'acceptForSession', 'decline', 'cancel'];
    if (bypassed(c) && decisionSet.includes('accept')) return k.send(c, { id: m.id, result: { decision: 'accept' } });
    const options = decisionSet.filter((d: unknown) => typeof d === 'string' && decisionName[d]).map((d: string) => ({ optionId: d, name: decisionName[d], kind: d === 'accept' ? 'allow_once' : undefined }));
    const toolCall = {
      toolCallId: p.itemId,
      kind: isCommand ? 'execute' : 'edit',
      title: kidSays(c, p, isCommand ? p.command || p.reason || 'Run command' : p.reason || 'Apply file changes'),
      ...(isCommand && p.command ? { rawInput: { command: p.command, description: p.reason } } : {}),
    };
    c.asks.set(m.id, { codex: true, method: m.method, toolCall });
    k.emit(c, { type: 'ask', ask: m.id, toolCall, options });
  }
  function questions(c: Chat, m: RpcMsg) {
    const { questions = [], itemId: toolCallId } = m.params || {};
    const properties: Record<string, any> = {};
    for (const q of questions) {
      properties[q.id] = { type: 'string', title: q.header, description: q.question, ...(q.options?.length ? { oneOf: q.options.map((o: any) => ({ const: o.label, title: o.label, description: o.description })) } : {}) };
      if (q.isOther) properties[`${q.id}_custom`] = { type: 'string', title: 'Other' };
    }
    c.asks.set(m.id, { codex: true, questions, toolCall: { toolCallId } });
    k.emit(c, { type: 'ask', ask: m.id, form: { message: kidSays(c, m.params, 'Codex asks'), schema: { type: 'object', properties, required: questions.map((q: any) => q.id) } }, toolCall: { toolCallId, title: kidSays(c, m.params, 'Codex asks') }, options: [] });
  }
  function elicit(c: Chat, m: RpcMsg) {
    const p = m.params || {}, meta = p._meta || {}, toolCallId = c.codexMcpCall?.get(p.threadId) || `elicit-${m.id}`;
    if (meta.codex_approval_kind === 'mcp_tool_call') {
      if (bypassed(c)) return k.send(c, { id: m.id, result: elicitReply('accept', null) });
      const tool = /tool "([^"]+)"/.exec(p.message || '')?.[1];
      const params = meta.tool_params && typeof meta.tool_params === 'object' && Object.keys(meta.tool_params).length ? meta.tool_params : null;
      const toolCall = { toolCallId, kind: 'other', title: kidSays(c, p, tool ? `${p.serverName}: ${tool}${params ? ' ' + JSON.stringify(params).slice(0, 300) : ''}` : p.message || 'Run an MCP tool') };
      const persist = (Array.isArray(meta.persist) ? meta.persist : []).filter((x: unknown) => typeof x === 'string' && persistName[x]);
      const options = [{ optionId: 'accept', name: 'Allow once', kind: 'allow_once' }, ...persist.map((x: string) => ({ optionId: x, name: persistName[x], kind: 'allow_always' })), { optionId: 'decline', name: 'Decline', kind: 'reject_once' }];
      c.asks.set(m.id, { codexElicit: true, toolCall });
      return k.emit(c, { type: 'ask', ask: m.id, toolCall, options });
    }
    if (p.mode === 'url') {
      const toolCall = { toolCallId, kind: 'fetch', title: kidSays(c, p, `${p.message || `${p.serverName} asks you to open a page`} ${p.url || ''}`.trim()) };
      c.asks.set(m.id, { codexElicit: true, toolCall });
      return k.emit(c, { type: 'ask', ask: m.id, toolCall, options: [{ optionId: 'accept', name: 'Opened it', kind: 'allow_once' }, { optionId: 'decline', name: 'Decline', kind: 'reject_once' }] });
    }
    const message = kidSays(c, p, p.message || `${p.serverName} asks`);
    c.asks.set(m.id, { codexElicit: true, form: true });
    k.emit(c, { type: 'ask', ask: m.id, form: { message, schema: p.requestedSchema || { type: 'object', properties: {} } }, toolCall: { toolCallId, title: message }, options: [] });
  }
  function permissions(c: Chat, m: RpcMsg) {
    const p = m.params || {}, want = p.permissions || {}, fs = want.fileSystem || {}, asked: string[] = [];
    if (want.network?.enabled) asked.push('use the network');
    if (fs.read?.length) asked.push(`read ${fs.read.join(', ')}`);
    if (fs.write?.length) asked.push(`write ${fs.write.join(', ')}`);
    if (fs.entries?.length && !fs.read?.length && !fs.write?.length) asked.push(`reach ${fs.entries.length} more path${fs.entries.length === 1 ? '' : 's'}`);
    const granted = Object.fromEntries(Object.entries(want).filter(([, v]) => v != null));
    if (bypassed(c)) return k.send(c, { id: m.id, result: { permissions: granted, scope: 'turn' } });
    const toolCall = { toolCallId: p.itemId, kind: 'other', title: kidSays(c, p, `More permissions: ${asked.join('; ') || 'more than the sandbox allows'}`), ...(p.reason ? { rawInput: { description: p.reason } } : {}) };
    c.asks.set(m.id, { codexPermissions: granted, toolCall });
    k.emit(c, { type: 'ask', ask: m.id, toolCall, options: [{ optionId: 'turn', name: 'Allow for this turn', kind: 'allow_once' }, { optionId: 'session', name: 'Always allow this session', kind: 'allow_always' }, { optionId: 'decline', name: 'Decline', kind: 'reject_once' }] });
  }
  function plan(c: Chat, id: string, text: string) {
    const first = c.codexPlanId !== id;
    c.codexPlanId = id;
    k.emit(c, { type: 'update', update: { sessionUpdate: 'agent_message_chunk', messageId: id, content: { type: 'text', text: (first ? '\n\n' : '') + text } } });
  }
  const starting = new WeakMap<Chat, (() => void)[]>();
  function imageGen(c: Chat, item: any, started: boolean) {
    const tool = { sessionUpdate: started ? 'tool_call' : 'tool_call_update', toolCallId: item.id, kind: 'other', title: 'Generate an image', status: started ? 'in_progress' : item.failure || item.status === 'failed' ? 'failed' : 'completed', ...(item.revisedPrompt ? { rawInput: { prompt: item.revisedPrompt } } : {}) };
    const rel = started ? null : keepGenerated(k.home(c), item.savedPath, item.id);
    return rel ? [tool, { sessionUpdate: 'agent_message_chunk', messageId: item.id + '-image', content: { type: 'text', text: `\n\n![](${rel})\n\n` } }] : [tool];
  }
  function release(c: Chat) {
    for (const go of starting.get(c) || []) go();
    starting.delete(c);
  }
  function turnStarted(c: Chat, id: string) {
    if (!id) return;
    c.turnId = id;
    release(c);
    if (!c.stopped) return;
    c.stopped = false;
    k.rpc(c, 'turn/interrupt', { threadId: c.sessionId, turnId: id }).catch(() => {});
  }
  function message(c: Chat, m: RpcMsg) {
    if (m.id != null && !m.method) {
      const w = c.waiting.get(m.id);
      if (!w) return;
      c.waiting.delete(m.id);
      return m.error ? w.reject(Object.assign(new Error(m.error.message || 'Codex app-server error'), { code: m.error.code, data: m.error.data })) : w.resolve(m.result);
    }
    if (m.method === 'item/commandExecution/requestApproval' || m.method === 'item/fileChange/requestApproval') return askOf(c, m);
    if (m.method === 'item/tool/requestUserInput') return questions(c, m);
    if (m.method === 'mcpServer/elicitation/request') return elicit(c, m);
    if (m.method === 'item/permissions/requestApproval') return permissions(c, m);
    if (m.id != null) return k.send(c, { id: m.id, error: { code: -32601, message: `${m.method} is not offered by this client` } });
    const p = m.params || {};
    if (m.method === 'item/started' && p.item?.type === 'mcpToolCall' && typeof p.threadId === 'string') (c.codexMcpCall ||= new Map()).set(p.threadId, p.item.id);
    if (m.method === 'serverRequest/resolved') return void (c.asks.delete(p.requestId) && k.emit(c, { type: 'answered', ask: p.requestId, optionId: 'accept' }));
    if (typeof p.threadId === 'string' && c.sessionId && p.threadId !== c.sessionId) return kidMessage(c, m);
    if (m.method === 'thread/tokenUsage/updated') {
      const n = p.tokenUsage?.last?.inputTokens, thread = String(p.threadId || c.sessionId || '');
      if (typeof n === 'number' && n > 0) c.codexUse = { used: n, base: c.codexUse?.thread === thread ? c.codexUse.base : n, thread };
      return;
    }
    if ((m.method === 'item/started' || m.method === 'item/completed') && p.item) {
      const us = subs.codexMainItem((c.codexSubs ||= subs.codexSubs()), p.item);
      if (us) return codexEmit(c, us);
    }
    if ((m.method === 'item/started' || m.method === 'item/completed') && p.item?.type === 'imageGeneration') return codexEmit(c, imageGen(c, p.item, m.method === 'item/started'));
    if (m.method === 'turn/started') return turnStarted(c, p.turn?.id);
    if (m.method === 'item/agentMessage/delta' && p.delta) return k.emit(c, { type: 'update', update: { sessionUpdate: 'agent_message_chunk', messageId: p.itemId, content: { type: 'text', text: p.delta } } });
    if (m.method === 'item/plan/delta' && p.delta) return plan(c, p.itemId, p.delta);
    if (m.method === 'item/completed' && p.item?.type === 'plan' && p.item.text && c.codexPlanId !== p.item.id) return plan(c, p.item.id, p.item.text);
    if (m.method === 'item/reasoning/summaryTextDelta' && p.delta) return k.emit(c, { type: 'update', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: p.delta } } });
    if (m.method === 'item/started' || m.method === 'item/completed') {
      if (m.method === 'item/completed') c.codexOut?.delete(p.item?.id);
      const u = codexTool(p.item, m.method === 'item/started' ? 'inProgress' : p.item?.status);
      if (u) return k.emit(c, { type: 'update', update: { sessionUpdate: m.method === 'item/started' ? 'tool_call' : 'tool_call_update', ...u } });
    }
    if (m.method === 'item/commandExecution/outputDelta' && p.delta) {
      const runs = (c.codexOut ||= new Map()), data = ((runs.get(p.itemId) || '') + p.delta).slice(-tails.TAIL);
      runs.set(p.itemId, data);
      return k.emit(c, tails.liveEv(p.itemId, null, { data: tails.clean(data) }), { pass: true });
    }
    if (m.method === 'turn/plan/updated') return k.emit(c, { type: 'update', update: { sessionUpdate: 'plan', entries: (p.plan || []).map((x: any) => ({ content: x.step, status: ({ pending: 'pending', inProgress: 'in_progress', completed: 'completed' } as Record<string, string>)[x.status] || 'pending' })) } });
    if (m.method === 'thread/name/updated' && p.name) return k.emit(c, { type: 'update', update: { sessionUpdate: 'session_info_update', title: p.name } });
    if (m.method === 'turn/completed') {
      const turn = p.turn || {};
      c.turnId = null;
      codexEmit(c, subs.behind(c.codexSubs));
      c.turnDone?.(turn);
    }
  }
  function replay(c: Chat, thread: any) {
    const S = subs.codexSubs();
    for (const turn of thread?.turns || []) for (const item of turn.items || []) {
      const us = subs.codexMainItem(S, item);
      if (us) codexEmit(c, us);
      else if (item.type === 'imageGeneration') codexEmit(c, imageGen(c, item, false));
      else if (item.type === 'userMessage') {
        for (const part of item.content || []) if (part.type === 'text' && part.text) k.emit(c, { type: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: part.text } } });
      } else if ((item.type === 'agentMessage' || item.type === 'plan') && item.text) k.emit(c, { type: 'update', update: { sessionUpdate: 'agent_message_chunk', messageId: item.id, content: { type: 'text', text: (item.type === 'plan' ? '\n\n' : '') + item.text } } });
      else if (item.type === 'reasoning' && item.summary?.length) k.emit(c, { type: 'update', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: item.summary.map((x: any) => x.text || '').join('') } } });
      else {
        const u = codexTool(item);
        if (u) k.emit(c, { type: 'update', update: { sessionUpdate: 'tool_call_update', ...u } });
      }
    }
    codexEmit(c, subs.leftover(S));
  }
  async function open(c: Chat, a: AgentDef, resume: string | null | undefined) {
    k.send(c, { method: 'initialized', params: {} });
    let r;
    if (resume) {
      try {
        r = await k.rpc(c, 'thread/resume', { threadId: resume, cwd: c.cwd });
      } catch (e) {
        if (!c.rousing) throw e;
        c.carry = c.carry || { from: 'codex', since: 0 };
        r = await k.rpc(c, 'thread/start', { cwd: c.cwd, ...(c.helper ? { sandbox: 'read-only', approvalPolicy: 'on-request', ephemeral: true } : {}) });
        resume = null;
      }
    } else r = await k.rpc(c, 'thread/start', { cwd: c.cwd, ...(c.helper ? { sandbox: 'read-only', approvalPolicy: 'on-request', ephemeral: true } : {}) });
    if (c.helper && r?.sandbox?.type !== 'readOnly') throw new Error('it could not be started read-only.');
    const was = c.rousing && { model: c.codexModel, effort: c.codexEffort, mode: c.codexMode };
    c.sessionId = r?.thread?.id;
    if (!resume || !c.codexBase) c.codexBase = { approvalPolicy: r?.approvalPolicy, sandboxPolicy: r?.sandbox, approvalsReviewer: r?.approvalsReviewer };
    c.codexPushed = !!resume;
    c.canSteer = true;
    if (!c.sessionId) throw new HttpError(502, 'Codex did not return a thread ID.');
    c.codexModels = [];
    c.codexModePresets = [];
    const [models, modes] = await Promise.all([k.rpc(c, 'model/list', {}).catch(() => null), k.rpc(c, 'collaborationMode/list', {}).catch(() => null)]);
    c.codexModels = (models?.data || []).filter((m: CodexModel) => m.model);
    c.codexModePresets = (modes?.data || []).filter((m: { mode: string }) => m.mode);
    c.codexModel = r.model || (c.codexModels.find((m) => m.isDefault) || c.codexModels[0])?.model || '';
    c.codexEffort = r.reasoningEffort || codexModelNow(c)?.defaultReasoningEffort || '';
    c.codexMode = r.collaborationMode?.mode || 'default';
    const wantMode = c.wantMode;
    c.wantMode = undefined;
    if (was) {
      if (c.codexModels.some((m) => m.model === was.model)) c.codexModel = was.model;
      c.codexEffort = was.effort || c.codexEffort;
      c.codexMode = was.mode || c.codexMode;
    } else if (wantMode && modeIds(c).includes(wantMode)) c.codexMode = wantMode;
    c.canList = true;
    live.set(c.id, { session: c.sessionId });
    if (resume && !c.rousing) replay(c, r?.thread);
    k.emit(c, { type: 'status', state: 'ready', text: 'ready', program: c.agent, agent: { name: a.name }, modes: codexModes(c), configOptions: k.optionsOf(c, codexConfigs(c)), can: { list: true, load: false, steer: true, fork: true, rewind: true, search: false }, auth: { line: 'your Codex CLI sign-in' } });
  }
  async function turn(c: Chat, msg: Queued, carried: { text: string } | null) {
    points.busy(c, true);
    const input = inputOf({ ...msg, text: delegatedText(c, msg, k.home(c)) }, carried, k.home(c));
    const done = new Promise<any>((resolve) => (c.turnDone = resolve));
    const mode = presetOf(c, c.codexMode || 'default') || presetOf(c, 'default');
    const params: any = { threadId: c.sessionId, input, ...permsOf(c) };
    if (c.codexModel) params.model = c.codexModel;
    if (c.codexEffort) params.effort = c.codexEffort;
    if (mode && c.codexModel) params.collaborationMode = { mode: mode.mode, settings: { model: c.codexModel, reasoning_effort: c.codexEffort || null, developer_instructions: null } };
    const started = k.rpc(c, 'turn/start', params);
    if (carried) {
      c.carry = null;
      c.saved();
    }
    const r = await started.catch((e) => {
      release(c);
      throw e;
    });
    if (r?.turn?.status && r.turn.status !== 'inProgress') c.turnDone?.(r.turn);
    else turnStarted(c, r?.turn?.id);
    const ended = await done;
    c.turnDone = null;
    c.turnId = null;
    release(c);
    if (c.steering) await c.steering.catch(() => {});
    if (ended?.error?.codexErrorInfo === 'usageLimitExceeded') quota.hit(c);
    const stopReason = ended?.status === 'interrupted' ? 'cancelled' : ended?.status === 'failed' ? 'error' : 'end_turn';
    k.emit(c, { type: 'turn', stopReason, ...(ended?.error?.message ? { text: ended.error.message } : {}) });
  }
  function permsOf(c: Chat) {
    if (c.helper) return {};
    const want = PERMS[c.codexMode || ''];
    if (want) {
      c.codexPushed = true;
      return { sandboxPolicy: want.sandboxPolicy, approvalPolicy: want.approvalPolicy, approvalsReviewer: want.approvalsReviewer };
    }
    if (!c.codexPushed || !c.codexBase) return {};
    c.codexPushed = false;
    return Object.fromEntries(Object.entries(c.codexBase).filter(([, v]) => v != null));
  }
  async function steer(c: Chat, msg: Queued) {
    const stops = c.stops;
    if (!c.turnId && c.busy && (c.sending || c.turnDone)) await new Promise<void>((go) => starting.set(c, [...(starting.get(c) || []), go]));
    if (!c.turnId || !c.busy || c.stops !== stops) return false;
    await k.rpc(c, 'turn/steer', { threadId: c.sessionId, input: inputOf(msg, null, k.home(c)), expectedTurnId: c.turnId });
    return true;
  }
  async function fork(c: Chat, messageId: string | null, move = true) {
    let lastTurnId = null;
    if (messageId) {
      const r = await k.rpc(c, 'thread/read', { threadId: c.sessionId, includeTurns: true });
      lastTurnId = (r?.thread?.turns || []).find((t: any) => (t.items || []).some((i: any) => i.id === messageId))?.id;
      if (!lastTurnId) throw new HttpError(404, "Codex doesn't have that message in this chat any more, so the chat can't go back to it.");
    }
    const old = c.sessionId;
    const f = await k.rpc(c, 'thread/fork', { threadId: old, ...(lastTurnId ? { lastTurnId } : {}), cwd: c.cwd, excludeTurns: true });
    if (!f?.thread?.id) throw new HttpError(502, 'Codex could not go back');
    if (!move) {
      k.rpc(c, 'thread/unsubscribe', { threadId: f.thread.id }).catch(() => {});
      return f.thread.id as string;
    }
    c.sessionId = f.thread.id;
    live.set(c.id, { session: c.sessionId });
    k.rpc(c, 'thread/unsubscribe', { threadId: old }).catch(() => {});
    return f.thread.id as string;
  }
  async function back(c: Chat, threadId: string) {
    const old = c.sessionId;
    await k.rpc(c, 'thread/resume', { threadId, cwd: c.cwd });
    c.sessionId = threadId;
    live.set(c.id, { session: threadId });
    if (old && old !== threadId) k.rpc(c, 'thread/unsubscribe', { threadId: old }).catch(() => {});
  }
  function interrupt(c: Chat) {
    if (c.turnId) k.rpc(c, 'turn/interrupt', { threadId: c.sessionId, turnId: c.turnId }).catch(() => {});
    else if (c.busy) c.stopped = true;
    for (const t of subs.kidTurns(c.codexSubs)) k.rpc(c, 'turn/interrupt', t).catch(() => {});
  }
  async function compact(c: Chat): Promise<Shrunk> {
    const done = new Promise<any>((resolve) => (c.turnDone = resolve));
    try {
      await k.rpc(c, 'thread/compact/start', { threadId: c.sessionId });
      const ended = await done;
      if (ended?.status === 'interrupted') return { state: 'stopped', text: '' };
      if (ended?.status === 'failed') return { state: 'failed', text: String(ended.error?.message || 'the compaction failed') };
      return { state: 'done', text: '' };
    } finally {
      c.turnDone = null;
      c.turnId = null;
    }
  }
  async function setMode(c: Chat, mode: string) {
    if (!modeIds(c).includes(mode)) throw new HttpError(400, 'That Codex mode is not available.');
    c.codexMode = mode;
    k.emit(c, { type: 'update', update: { sessionUpdate: 'current_mode_update', currentModeId: mode } });
  }
  async function setOption(c: Chat, config: any) {
    if (config.id === 'codex:model') {
      const model = c.codexModels.find((m) => m.model === config.value);
      if (!model) throw new HttpError(400, 'That Codex model is not available.');
      c.codexModel = model.model;
      if (!codexEfforts(model).includes(c.codexEffort!)) c.codexEffort = model.defaultReasoningEffort || '';
    } else if (config.id === 'codex:effort') {
      if (!codexEfforts(codexModelNow(c)).includes(config.value)) throw new HttpError(400, 'That reasoning effort is not available for this Codex model.');
      c.codexEffort = config.value;
    } else throw new HttpError(400, 'That Codex option is not available.');
    return configEvent(c);
  }
  let cmdOver: string | null = null, probeOver: string | null = null;
  const def: AgentDef = {
    name: 'Codex Agent', word: 'Codex', program: 'codex',
    get cmd() { return cmdOver ?? codexCmd(); },
    set cmd(v: string) { cmdOver = v; },
    args: ['app-server', '--listen', 'stdio://'],
    get probe() { return probeOver ?? `${quoteCommand(codexCmd())} --version`; },
    set probe(v: string) { probeOver = v; },
    hint: 'Codex Agent needs the Codex CLI on this PC: developers.openai.com/codex/cli.',
    protocol: 'codex', rewind: 'cut', compact: true, asking: ['default', 'plan', 'read-only', 'ask'], bypass: ['full-access'], plans: [],
    spareKey: () => `codex:${accountNow().id}`,
    env: () => envOf(accountNow()),
    keyNow: () => accountNow().id,
    signedIn,
    signInError: /auth|login|signed out/i,
    login: { cmd: () => `${quoteCommand(def.cmd)} login`, fresh: true },
    mode: (c) => c.codexMode || null,
    setMode: (c, mode) => (typeof mode === 'string' ? setMode(c, mode) : undefined),
    setOption: (c, config) => setOption(c, config),
  };
  return { def, signedIn, message, open, turn, release, interrupt, compact, steer, fork, back, accountsInfo, prepareLogin, useAccount, forgetAccount, accountEnvFor, busyCount, accountNow, activeDir, activeEnv };
}

export { CLIENT, elicitReply };
