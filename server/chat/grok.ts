import fs from 'fs';
import os from 'os';
import path from 'path';
import { WIN } from '../base/paths.ts';
import { quoteCommand } from '../base/proc.ts';
import { HttpError } from '../base/http.ts';
import * as grokStore from '../base/grokstore.ts';
import { keyedProvider } from './keyed.ts';
import type { AgentDef, Chat, Kit } from './chat.ts';

const grokCmd = () => {
  const roaming = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const spots = WIN
    ? [path.join(os.homedir(), '.grok', 'bin', 'grok.exe'), path.join(roaming, 'npm', 'grok.cmd')]
    : [path.join(os.homedir(), '.grok', 'bin', 'grok'), path.join(os.homedir(), '.local', 'bin', 'grok')];
  return spots.find((p) => fs.existsSync(p)) || 'grok';
};
const HINT = WIN
  ? 'Grok Agent needs Grok Build CLI on this PC. Install it in PowerShell: irm https://x.ai/cli/install.ps1 | iex (or npm install -g @xai-official/grok), see docs.x.ai/build/overview.'
  : 'Grok Agent needs Grok Build CLI on this PC. Install it in a terminal: curl -fsSL https://x.ai/cli/install.sh | bash (or npm install -g @xai-official/grok), see docs.x.ai/build/overview.';

const ALWAYS = 'always-approve';
const ALWAYS_TEXT = "Grok's --always-approve (--yolo): approves every tool call without asking. Your deny rules and hooks still apply. Use it only where a mistake can be undone.";
export const GROK_MODES = new Set(['default', 'auto', ALWAYS]);
const metaOf = (mode: string | undefined, reloading = false) => (mode === ALWAYS ? { yoloMode: true } : mode === 'auto' ? { autoMode: true } : reloading ? { yoloMode: false } : {});
const modeOption = (c: Chat) => ({
  type: 'select',
  id: 'mode',
  name: 'Mode',
  category: 'mode',
  currentValue: c.grokMode || 'default',
  options: [
    { value: 'default', name: 'Ask', description: 'Asks before editing files or running non-read-only commands.' },
    { value: 'auto', name: 'Auto', description: 'Classifier approves safe tool calls and prompts on risky ones.' },
    { value: ALWAYS, name: 'Always approve', description: ALWAYS_TEXT },
  ],
});
function options(c: Chat, list: any[]) {
  const base = Array.isArray(list) ? list : [];
  return base.some((o) => o.id === 'mode') ? base : [...base, modeOption(c)];
}

export function grokAgent(k: Kit): AgentDef {
  const key = keyedProvider({ id: 'grok', name: 'Grok', field: 'apiKey', envs: ['XAI_API_KEY'], word: 'API key', min: 10, bodyField: 'apiKey' }, k);
  async function mode(c: Chat, to: string) {
    if (!GROK_MODES.has(to)) throw new HttpError(400, 'That Grok mode is not available.');
    c.grokMode = to;
    c.saved();
    let r: any = null;
    if (c.sessionId) {
      c.replaying = true;
      try {
        r = await k.rpc(c, 'session/load', { sessionId: c.sessionId, cwd: c.cwd, mcpServers: await k.mcpFor(c), _meta: metaOf(to, true) });
      } finally {
        c.replaying = false;
      }
    }
    const configs = r?.configOptions || k.setNow(c).configs || [];
    k.emit(c, { type: 'update', update: { sessionUpdate: 'config_option_update', configOptions: options(c, configs.filter((o: any) => o.id !== 'mode')) } });
    k.emit(c, { type: 'update', update: { sessionUpdate: 'current_mode_update', currentModeId: to } });
  }
  const def: AgentDef = {
    name: 'Grok Agent',
    word: 'Grok',
    program: 'grok',
    get cmd() {
      return grokCmd();
    },
    args: ['agent', '--no-leader', 'stdio'],
    get probe() {
      return `${quoteCommand(grokCmd())} --version`;
    },
    hint: HINT,
    protocol: 'acp',
    rewind: 'copy',
    compact: true,
    asking: ['default'],
    bypass: [ALWAYS],
    plans: [],
    effortId: 'reasoning_effort',
    store: grokStore,
    meta: (c) => metaOf(c.grokMode),
    env: key.env,
    keyNow: key.keyNow,
    spareKey: key.spareKey,
    info: key.info,
    saveKey: key.saveKey,
    login: { cmd: () => `${quoteCommand(def.cmd)} login` },
    authenticate: async (c, init) => {
      const methods: { id: string }[] = Array.isArray(init?.authMethods) ? init.authMethods : [];
      const methodId = init?._meta?.defaultAuthMethodId || (key.keyNow() && methods.some((m) => m.id === 'xai.api_key') ? 'xai.api_key' : null);
      if (!methodId) throw Object.assign(new Error('Not signed in yet.'), { code: -32000 });
      await k.rpc(c, 'authenticate', { methodId, _meta: { headless: true } }).catch((e) => Promise.reject(Object.assign(e, { code: -32000 })));
    },
    options,
    mode: (c) => c.grokMode || undefined,
    setMode: (c, m, config) => (typeof m === 'string' || config?.id === 'mode' ? mode(c, String(typeof m === 'string' ? m : config.value)) : undefined),
  };
  return def;
}
