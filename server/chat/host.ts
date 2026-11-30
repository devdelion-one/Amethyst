import type { AgentDef } from './chat.ts';

const AGENT_ENVS = [
  'MIND_FAKE_AGENT',
  'MIND_FAKE_CODEX',
  'MIND_FAKE_CURSOR',
  'MIND_FAKE_COPILOT',
  'MIND_FAKE_GROK',
  'MIND_FAKE_ANTIGRAVITY',
] as const;

export const hasFakeAgent = () => AGENT_ENVS.some((k) => !!process.env[k]);
export const fakeAgyHub = () => process.env.MIND_FAKE_AGY_HUB || '';

export function applyFakeAgents(agents: Record<string, AgentDef>) {
  if (process.env.MIND_FAKE_AGENT) Object.assign(agents.claude, { cmd: 'node', args: [process.env.MIND_FAKE_AGENT], adapter: null, probe: 'node --version' });
  if (process.env.MIND_FAKE_CODEX) Object.assign(agents.codex, { cmd: process.execPath, args: [process.env.MIND_FAKE_CODEX], probe: 'node --version' });
  if (process.env.MIND_FAKE_CURSOR) Object.defineProperties(agents.cursor, { cmd: { value: process.execPath }, args: { value: [process.env.MIND_FAKE_CURSOR, 'acp'] }, probe: { value: 'node --version' } });
  if (process.env.MIND_FAKE_COPILOT) Object.defineProperties(agents.copilot, { cmd: { value: process.execPath }, args: { value: [process.env.MIND_FAKE_COPILOT, '--acp'] }, probe: { value: 'node --version' } });
  if (process.env.MIND_FAKE_GROK) Object.defineProperties(agents.grok, { cmd: { value: process.execPath }, args: { value: [process.env.MIND_FAKE_GROK, 'agent', '--no-leader', 'stdio'] }, probe: { value: 'node --version' } });
  if (process.env.MIND_FAKE_ANTIGRAVITY) Object.assign(agents.antigravity, { cmd: process.execPath, args: [process.env.MIND_FAKE_ANTIGRAVITY, 'acp'], probe: 'node --version' });
}
