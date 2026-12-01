import { exec } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { WIN } from '../base/paths.ts';
import { quoteCommand } from '../base/proc.ts';
import { keyedProvider } from './keyed.ts';
import type { AgentDef, Chat, Kit, RpcMsg } from './chat.ts';

const cursorCmd = () => {
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const spots = [path.join(os.homedir(), '.local', 'bin', WIN ? 'agent.exe' : 'agent'), ...(WIN ? [path.join(local, 'cursor-agent', 'agent.cmd'), path.join(local, 'cursor-agent', 'agent.exe')] : [])];
  return spots.find((p) => fs.existsSync(p)) || 'agent';
};
const HINT = WIN
  ? "Cursor Agent needs Cursor's CLI on this PC. Install it in PowerShell: irm 'https://cursor.com/install?win32=true' | iex (cursor.com/docs/cli/installation)."
  : "Cursor Agent needs Cursor's CLI on this PC. Install it in a terminal: curl https://cursor.com/install -fsS | bash (cursor.com/docs/cli/installation).";

export const FORCE = 'force';
const FORCE_TEXT = "Cursor's --yolo (--force): every command and edit runs without asking, unless your Cursor settings deny it. Use it only where a mistake can be undone.";
const options = (c: Chat, list: any[]) => list?.map((o) => (o.id !== 'mode' ? o : { ...o, options: [...o.options.filter((x: any) => x.value !== FORCE), { value: FORCE, name: 'Run Everything', description: FORCE_TEXT }], ...(c.cursorForce ? { currentValue: FORCE } : {}) }));
const modes = (c: Chat, m: any) => (Array.isArray(m?.availableModes) ? { ...m, availableModes: [...m.availableModes.filter((x: any) => x.id !== FORCE), { id: FORCE, name: 'Run Everything', description: FORCE_TEXT }], ...(c.cursorForce ? { currentModeId: FORCE } : {}) } : m);

export function cursorAgent(k: Kit): AgentDef {
  const signedIn = () => {
    if (key.keyNow()) return Promise.resolve(true);
    const line = [def.cmd, ...def.args.slice(0, -1), 'status', '--format', 'json'].map(quoteCommand).join(' ');
    return k.signIn('cursor', () => new Promise<boolean>((res) => exec(line, { timeout: 15e3, windowsHide: true, env: key.env() }, (err, out) => {
      try {
        res(!err && JSON.parse(String(out)).isAuthenticated === true);
      } catch {
        res(false);
      }
    })));
  };
  const key = keyedProvider({ id: 'cursor', name: 'Cursor', field: 'apiKey', envs: ['CURSOR_API_KEY'], word: 'API key', min: 20, bodyField: 'apiKey', signedIn }, k);
  function force(c: Chat, mode: unknown, config: any) {
    const to = typeof mode === 'string' ? mode : config.value, on = to === FORCE;
    c.cursorForce = on;
    c.saved();
    const go = on ? Promise.resolve(null) : typeof mode === 'string' ? k.rpc(c, 'session/set_mode', { sessionId: c.sessionId, modeId: mode }) : k.rpc(c, 'session/set_config_option', { sessionId: c.sessionId, configId: 'mode', value: to });
    return go.then((r) => {
      if (typeof mode === 'string') return k.emit(c, { type: 'update', update: { sessionUpdate: 'current_mode_update', currentModeId: to } });
      const list = r?.configOptions || k.setNow(c).configs;
      if (list) k.emit(c, { type: 'update', update: { sessionUpdate: 'config_option_update', configOptions: options(c, list) } });
    });
  }
  function message(c: Chat, m: RpcMsg) {
    const p = m.params || {};
    if (m.method === 'cursor/ask_question') {
      const questions = Array.isArray(p.questions) ? p.questions : [], properties: Record<string, any> = {};
      for (const q of questions) {
        const choices = (q.options || []).map((o: any) => ({ const: o.id, title: o.label }));
        properties[q.id] = q.allowMultiple ? { type: 'array', title: q.prompt, items: { anyOf: choices } } : { type: 'string', title: q.prompt, oneOf: choices };
      }
      const title = p.title || 'Cursor asks';
      c.asks.set(m.id, { cursor: 'question', questions });
      return k.emit(c, { type: 'ask', ask: m.id, form: { message: title, schema: { type: 'object', properties, required: questions.map((q: any) => q.id) } }, toolCall: { toolCallId: p.toolCallId, title }, options: [] });
    }
    if (m.method === 'cursor/create_plan') {
      const text = [p.name && `## ${p.name}`, p.overview, p.plan].filter(Boolean).join('\n\n');
      if (text) k.emit(c, { type: 'update', update: { sessionUpdate: 'agent_message_chunk', messageId: `plan-${p.toolCallId}`, content: { type: 'text', text: '\n\n' + text } } });
      if (Array.isArray(p.todos)) todos(c, p.todos, false);
      c.asks.set(m.id, { cursor: 'plan' });
      return k.emit(c, { type: 'ask', ask: m.id, toolCall: { toolCallId: p.toolCallId, kind: 'switch_mode', title: p.name ? `Build this plan: ${p.name}` : 'Build this plan' }, options: [{ optionId: 'accepted', name: 'Accept the plan', kind: 'allow_once' }, { optionId: 'rejected', name: 'Reject', kind: 'reject_once' }] });
    }
    if (m.method === 'cursor/update_todos' && Array.isArray(p.todos)) return todos(c, p.todos, !!p.merge);
    if (m.method === 'cursor/task' && p.toolCallId) {
      const done = p.durationMs != null, type = typeof p.subagentType === 'string' ? p.subagentType : p.subagentType?.custom;
      const sub = { agent: true, name: p.description || undefined, type: type && type !== 'unspecified' ? type : undefined, prompt: p.prompt || undefined, model: p.model || undefined, ...(done ? { end: 'done' } : {}) };
      return k.emit(c, { type: 'update', update: { sessionUpdate: k.toolOf(c, p.toolCallId) ? 'tool_call_update' : 'tool_call', toolCallId: p.toolCallId, kind: 'other', title: p.description || 'Sub-agent', status: done ? 'completed' : 'in_progress', rawInput: { description: p.description, prompt: p.prompt }, _meta: { sub } } });
    }
    if (m.id != null) k.send(c, { id: m.id, error: { code: -32601, message: `${m.method} is not offered by this client` } });
  }
  function todos(c: Chat, list: any[], merge: boolean) {
    const all = merge && c.cursorTodos ? c.cursorTodos : new Map<string, any>();
    for (const t of list) if (t?.id != null) all.set(String(t.id), t);
    c.cursorTodos = all;
    const entries = [...all.values()].filter((t) => t.status !== 'cancelled').map((t) => ({ content: String(t.content || ''), status: t.status === 'in_progress' || t.status === 'completed' ? t.status : 'pending', priority: 'medium' }));
    k.emit(c, { type: 'update', update: { sessionUpdate: 'plan', entries } });
  }
  const def: AgentDef = {
    name: 'Cursor Agent',
    word: 'Cursor',
    program: 'cursor',
    get cmd() {
      return cursorCmd();
    },
    args: ['acp'],
    get probe() {
      return `${quoteCommand(cursorCmd())} --version`;
    },
    hint: HINT,
    protocol: 'acp',
    rewind: 'copy',
    compact: false,
    asking: ['agent', 'plan', 'ask'],
    bypass: [FORCE],
    plans: ['accepted'],
    meta: () => ({}),
    env: key.env,
    keyNow: key.keyNow,
    spareKey: key.spareKey,
    signedIn,
    info: key.info,
    saveKey: key.saveKey,
    login: { cmd: () => `${quoteCommand(def.cmd)} login` },
    authenticate: async (c) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const late = new Promise((_, no) => {
        timer = setTimeout(() => no(new Error("Cursor didn't accept the sign-in: run agent login in a terminal, or check the API key.")), 20e3);
        timer.unref?.();
      });
      try {
        await Promise.race([k.rpc(c, 'authenticate', { methodId: 'cursor_login' }), late]);
      } catch (e) {
        throw Object.assign(e as Error, { code: -32000 });
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
    options,
    modes,
    modeUpdate: (c, u) => (c.cursorForce ? { ...u, currentModeId: FORCE } : u),
    mode: (c) => (c.cursorForce ? FORCE : undefined),
    setMode: (c, mode, config) => (mode === FORCE || (config?.id === 'mode' && config.value === FORCE) || (c.cursorForce && (typeof mode === 'string' || config?.id === 'mode')) ? force(c, mode, config) : undefined),
    request: (c, m) => {
      if (m.method === 'session/request_permission') {
        const yes = c.cursorForce && (m.params?.options || []).find((o: any) => o.kind === 'allow_once');
        if (!yes) return false;
        k.send(c, { id: m.id, result: { outcome: { outcome: 'selected', optionId: yes.optionId } } });
        return true;
      }
      if (!m.method?.startsWith('cursor/')) return false;
      message(c, m);
      return true;
    },
  };
  return def;
}
