import { perAgent } from './agents.ts';
import { pref, resetPref, setPref } from './prefs.ts';
import { store } from './util.ts';

export type ModeOpt = { value: string; name: string };

const FALLBACK_MODES: Record<string, ModeOpt[]> = {
  claude: [
    { value: 'default', name: 'Default' },
    { value: 'acceptEdits', name: 'Edit automatically' },
    { value: 'auto', name: 'Auto' },
    { value: 'plan', name: 'Plan' },
    { value: 'bypassPermissions', name: 'Bypass permissions' },
  ],
  codex: [
    { value: 'default', name: 'Default' },
    { value: 'read-only', name: 'Read only' },
    { value: 'ask', name: 'Ask for approval' },
    { value: 'approve-for-me', name: 'Approve for me' },
    { value: 'plan', name: 'Plan' },
    { value: 'full-access', name: 'Full access' },
  ],
  antigravity: [
    { value: 'default', name: 'Default' },
    { value: 'accept-edits', name: 'Accept edits' },
    { value: 'auto', name: 'Auto' },
    { value: 'plan', name: 'Plan' },
    { value: 'sandbox', name: 'Sandbox' },
    { value: 'skip-permissions', name: 'Dangerously skip permissions' },
  ],
  cursor: [
    { value: 'agent', name: 'Agent' },
    { value: 'plan', name: 'Plan' },
    { value: 'ask', name: 'Ask' },
    { value: 'force', name: 'Run Everything' },
  ],
  copilot: [
    { value: 'default', name: 'Default' },
    { value: 'plan', name: 'Plan' },
    { value: 'autopilot', name: 'Autopilot' },
    { value: 'allow-all', name: 'Allow all' },
  ],
  grok: [
    { value: 'default', name: 'Default' },
    { value: 'auto', name: 'Auto' },
    { value: 'always-approve', name: 'Always approve' },
  ],
};

export function defaultModesFor(agent: string): ModeOpt[] {
  const seen = store.get(perAgent('models', agent), { model: [], effort: [] }) as { mode?: ModeOpt[] };
  return seen.mode?.length ? seen.mode : FALLBACK_MODES[agent] || [];
}

export const defaultModeMap = (): Record<string, string> => {
  const v = pref('agent:defaultMode');
  return v && typeof v === 'object' ? v : {};
};

export const defaultModeOf = (agent: string): string => defaultModeMap()[agent] || '';

export function preferredModeOf(agent: string, pid: string): string {
  const key = agent === 'claude' ? pid : `${agent}:${pid}`;
  return (store.get('switches', {}) as Record<string, { mode?: string }>)[key]?.mode || defaultModeOf(agent);
}

export function setDefaultMode(agent: string, value: string) {
  const next = { ...defaultModeMap() };
  if (value) next[agent] = value;
  else delete next[agent];
  if (Object.keys(next).length) setPref('agent:defaultMode', next);
  else resetPref('agent:defaultMode');
}

export function defaultModeLabel(agent: string, value = defaultModeOf(agent)): string {
  if (!value) return 'Agent default';
  return defaultModesFor(agent).find((o) => o.value === value)?.name || value;
}
