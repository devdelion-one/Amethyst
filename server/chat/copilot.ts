import fs from 'fs';
import os from 'os';
import path from 'path';
import { WIN } from '../base/paths.ts';
import { quoteCommand } from '../base/proc.ts';
import { HttpError } from '../base/http.ts';
import { dataDir } from '../base/datadir.ts';
import * as copilotStore from '../base/copilotstore.ts';
import { slim } from './chatlog.ts';
import { statusNotice } from './statusline.ts';
import { keyedProvider } from './keyed.ts';
import type { AgentDef, Chat, Kit } from './chat.ts';

const copilotCmd = () => {
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), roaming = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const spots = WIN ? [path.join(local, 'GitHubCopilotCLI', 'copilot.exe'), path.join(roaming, 'npm', 'copilot.cmd')] : [path.join(os.homedir(), '.local', 'bin', 'copilot')];
  return spots.find((p) => fs.existsSync(p)) || 'copilot';
};
const HINT = WIN
  ? 'Copilot Agent needs GitHub Copilot CLI on this PC. Install it in a terminal: winget install GitHub.Copilot (or npm install -g @github/copilot), see docs.github.com/copilot/how-tos/copilot-cli.'
  : 'Copilot Agent needs GitHub Copilot CLI on this PC. Install it in a terminal: brew install copilot-cli (or npm install -g @github/copilot), see docs.github.com/copilot/how-tos/copilot-cli.';

const COPILOT_MODE = 'https://agentclientprotocol.com/protocol/session-modes#';
const ALL = 'allow-all';
const ALL_TEXT = "Copilot's --allow-all (--yolo): every tool, file path and web request is approved without asking. Your deny rules still apply. Use it only where a mistake can be undone.";
const MODES = new Set(['default', 'plan', 'autopilot', ALL]);
const idOf = (v: unknown) => {
  const s = String(v ?? ''), k = s.startsWith(COPILOT_MODE) ? s.slice(COPILOT_MODE.length) : s;
  return k === 'agent' ? 'default' : k;
};
const raw = (v: string) => COPILOT_MODE + (v === 'default' ? 'agent' : v);
const shown = (c: Chat, mode: unknown) => (c.copilotAll && idOf(mode) !== 'autopilot' ? ALL : idOf(mode));
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const LATER = 'Copilot takes effort only when it starts, so it starts again with this level before your next message. The conversation stays.';
const effortOption = (c: Chat) => ({ type: 'select', id: 'reasoning_effort', name: 'Reasoning Effort', category: 'thought_level', description: LATER, currentValue: c.copilotEffort || 'default', options: [{ value: 'default', name: 'Default', description: `Copilot's own level. ${LATER}` }, ...EFFORTS.map((v) => ({ value: v, name: v, description: LATER }))], _meta: { amethyst: true } });
function options(c: Chat, list: any[]) {
  if (!Array.isArray(list)) return list;
  const all = list.find((o) => o.id === 'allow_all');
  if (all) c.copilotAll = all.currentValue === 'on';
  const out = list
    .filter((o) => o.id !== 'allow_all')
    .map((o) => (o.id !== 'mode' ? o : { ...o, options: [...o.options.map((x: any) => ({ ...x, value: idOf(x.value) })).filter((x: any) => x.value !== ALL), { value: ALL, name: 'Allow all', description: ALL_TEXT }], currentValue: shown(c, o.currentValue) }));
  return out.some((o) => o.id === 'reasoning_effort') ? out : [...out, effortOption(c)];
}
const modes = (c: Chat, m: any) => (Array.isArray(m?.availableModes) ? { ...m, availableModes: [...m.availableModes.map((x: any) => ({ ...x, id: idOf(x.id) })).filter((x: any) => x.id !== ALL), { id: ALL, name: 'Allow all', description: ALL_TEXT }], currentModeId: shown(c, m.currentModeId) } : m);

export function copilotAgent(k: Kit): AgentDef {
  const key = keyedProvider({ id: 'copilot', name: 'Copilot', field: 'token', envs: ['COPILOT_GITHUB_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN'], word: 'token', min: 20, bodyField: 'token', reject: (t) => (/^ghp_/.test(t) ? "Copilot doesn't take classic tokens (ghp_…): make a fine-grained token with the Copilot Requests permission." : null) }, k);
  const set = (c: Chat, configId: string, value: string) => k.rpc(c, 'session/set_config_option', { sessionId: c.sessionId, configId, value });
  const ownEffort = (c: Chat) => !!k.setNow(c).configs?.find((o: any) => o.id === 'reasoning_effort')?._meta?.amethyst;
  function effort(c: Chat, value: unknown) {
    const v = String(value ?? '').trim().toLowerCase();
    if (v !== 'default' && !EFFORTS.includes(v)) throw new HttpError(400, `Copilot's reasoning effort is one of default, ${EFFORTS.join(', ')}.`);
    c.copilotEffort = v === 'default' ? '' : v;
    c.saved();
    const configs = k.setNow(c).configs || [];
    k.emit(c, { type: 'update', update: { sessionUpdate: 'config_option_update', configOptions: configs.map((o: any) => (o.id === 'reasoning_effort' ? effortOption(c) : o)) } });
  }
  async function mode(c: Chat, to: string) {
    if (!MODES.has(to)) throw new HttpError(400, 'That Copilot mode is not available.');
    let r: any;
    if (to === ALL) r = await set(c, 'allow_all', 'on');
    else {
      if (c.copilotAll) r = await set(c, 'allow_all', 'off');
      r = await set(c, 'mode', raw(to));
    }
    c.copilotAll = to === ALL;
    const list = r?.configOptions && options(c, r.configOptions);
    if (list) k.emit(c, { type: 'update', update: { sessionUpdate: 'config_option_update', configOptions: list } });
    k.emit(c, { type: 'update', update: { sessionUpdate: 'current_mode_update', currentModeId: shown(c, to) } });
  }
  async function asBefore(c: Chat, s: any, was: { configs: any; mode: any }) {
    for (const o of was.configs || []) {
      const now = s?.configOptions?.find((x: any) => x.id === o.id);
      if (!now) continue;
      let steps: [string, string][] = [];
      if (o.id === 'mode') {
        const all = s.configOptions.find((x: any) => x.id === 'allow_all')?.currentValue === 'on', want = String(o.currentValue);
        if (!MODES.has(want)) continue;
        if (want === ALL) steps = all ? [] : [['allow_all', 'on']];
        else steps = [...(all && want !== 'autopilot' ? [['allow_all', 'off'] as [string, string]] : []), ...(idOf(now.currentValue) !== want ? [['mode', raw(want)] as [string, string]] : [])];
      } else if (now.currentValue !== o.currentValue) steps = [[o.id, o.currentValue]];
      for (const [id, v] of steps) {
        const r = await set(c, id, v).catch(() => null);
        if (r?.configOptions) s = { ...s, configOptions: r.configOptions };
      }
    }
    if (c.copilotModel && !s?.configOptions?.some((x: any) => x.id === 'model')) await k.rpc(c, 'session/set_model', { sessionId: c.sessionId, modelId: c.copilotModel }).catch(() => null);
    return s;
  }
  async function setModel(c: Chat, config: any) {
    await k.rpc(c, 'session/set_model', { sessionId: c.sessionId, modelId: String(config.value) });
    c.copilotModel = String(config.value);
    return c.saved();
  }
  const def: AgentDef = {
    name: 'Copilot Agent',
    word: 'Copilot',
    program: 'copilot',
    get cmd() {
      return copilotCmd();
    },
    args: ['--acp'],
    get probe() {
      return `${quoteCommand(copilotCmd())} --version`;
    },
    hint: HINT,
    protocol: 'acp',
    rewind: 'copy',
    compact: true,
    asking: ['default', 'plan'],
    bypass: [ALL, 'autopilot'],
    plans: [],
    effortId: 'reasoning_effort',
    store: copilotStore,
    meta: () => ({}),
    env: key.env,
    keyNow: key.keyNow,
    stale: (c) => c.copilotEffortRan != null && c.copilotEffortRan !== (c.copilotEffort || ''),
    spareKey: key.spareKey,
    info: key.info,
    saveKey: key.saveKey,
    login: { cmd: () => `${quoteCommand(def.cmd)} login` },
    boot: (c) => void (c.copilotEffortRan = c.copilotEffort || ''),
    flags: (c) => [...(c.copilotEffort ? ['--reasoning-effort', c.copilotEffort] : []), '--add-dir', dataDir(k.home(c))],
    options,
    modes,
    modeUpdate: (c, u) => ({ ...u, currentModeId: shown(c, u.currentModeId) }),
    setMode: (c, m, config) => (config?.id !== 'model' && (typeof m === 'string' || config?.id === 'mode') ? mode(c, String(typeof m === 'string' ? m : config.value)) : undefined),
    setOption: (c, config) => (config.id === 'model' && !k.setNow(c).configs?.some((o: any) => o.id === 'model') ? setModel(c, config) : undefined),
    ownEffort: (c, value) => (ownEffort(c) ? (effort(c, value), true) : false),
    model: (c) => c.copilotModel,
    asBefore,
    see: (c, u) => (c.replaying ? [slim(u)] : statusNotice((c.copilotTurn ||= {}), slim(u))),
  };
  return def;
}
