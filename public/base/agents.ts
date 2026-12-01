import type { AgentCan } from './types.ts';

export type KeyScreen = {
  ready: boolean;
  lead: string;
  defaultLine: string;
  forget: string;
  login: string;
  loginText: string;
  way: string;
  title: string;
  text: string;
  field: string;
  label: string;
  placeholder: string;
  use: string;
  cli: string;
  thing: string;
  saved: string;
};
export type SignIn = { kind: 'ways' | 'cli' | 'methods' | 'key'; pill: boolean; key?: KeyScreen };
export type Agent = {
  id: string;
  tab: string;
  name: string;
  word: string;
  line: string;
  what: string;
  mark: [string, string];
  startsOn: boolean;
  writer: boolean;
  writerModel?: { id: string; name: string };
  reportsLimits: boolean;
  cacheNotice: boolean;
  effortSlots: number;
  can: AgentCan;
  signIn: SignIn;
};

const KEYED = (s: Omit<KeyScreen, 'ready' | 'defaultLine'> & { ready?: boolean; defaultLine?: string }): SignIn => ({ kind: 'key', pill: true, key: { ready: false, defaultLine: '', ...s } });
const ACP: AgentCan = { list: true, load: true, steer: false, fork: false, rewind: true, search: true };

export const AGENTS: Agent[] = [
  {
    id: 'claude', tab: 'ai', name: 'Claude Agent', word: 'Claude', line: 'use your Claude sign-in', what: 'an AI agent that works in this project with you', mark: ['✳', '#d97757'],
    startsOn: true, writer: true, writerModel: { id: 'haiku', name: 'Haiku' }, reportsLimits: true, cacheNotice: true, effortSlots: 5,
    can: { list: true, load: true, steer: true, fork: true, rewind: true, search: true }, signIn: { kind: 'ways', pill: true },
  },
  {
    id: 'codex', tab: 'codex', name: 'Codex Agent', word: 'Codex', line: 'use your Codex CLI sign-in', what: 'Codex in this project, with its own account and permissions', mark: ['◎', ''],
    startsOn: true, writer: true, reportsLimits: true, cacheNotice: false, effortSlots: 6,
    can: { list: true, load: true, steer: false, fork: false, rewind: false, search: false }, signIn: { kind: 'cli', pill: false },
  },
  {
    id: 'antigravity', tab: 'antigravity', name: 'Antigravity Agent', word: 'Antigravity', line: 'use your Antigravity CLI sign-in', what: 'Antigravity in this project, with its own account and permissions', mark: ['▲', '#7aa7ff'],
    startsOn: true, writer: true, reportsLimits: true, cacheNotice: false, effortSlots: 5,
    can: { ...ACP, steer: true }, signIn: { kind: 'methods', pill: true },
  },
  {
    id: 'cursor', tab: 'cursor', name: 'Cursor Agent', word: 'Cursor', line: 'use your Cursor CLI sign-in', what: 'Cursor in this project, with its own account and permissions', mark: ['◆', '#a3a3a3'],
    startsOn: true, writer: true, reportsLimits: false, cacheNotice: false, effortSlots: 5,
    can: { ...ACP, search: false },
    signIn: KEYED({
      ready: true, lead: "Cursor Agent uses the sign-in kept by Cursor's CLI, or an API key.", forget: 'forget the key',
      login: 'Cursor CLI sign-in', loginText: 'Your Cursor account, signed in once in the browser with <code>agent login</code>.',
      way: 'cursor-key', title: 'Cursor API key', text: 'A key from your Cursor dashboard, under API keys.', field: 'apiKey', label: 'API key', placeholder: 'your Cursor API key', use: 'Use this key',
      cli: "Cursor's CLI", thing: 'key', saved: 'API key',
    }),
  },
  {
    id: 'copilot', tab: 'copilot', name: 'Copilot Agent', word: 'Copilot', line: 'use your GitHub Copilot CLI sign-in', what: 'GitHub Copilot in this project, with its own account and permissions', mark: ['⬢', '#8b7bd8'],
    startsOn: true, writer: true, reportsLimits: false, cacheNotice: false, effortSlots: 5,
    can: ACP,
    signIn: KEYED({
      defaultLine: 'your Copilot CLI sign-in', lead: 'Copilot Agent uses the sign-in kept by GitHub Copilot CLI, or a GitHub token.', forget: 'forget the token',
      login: 'GitHub sign-in', loginText: 'Your GitHub account (or Microsoft Entra), signed in once in the browser with <code>copilot login</code>. It needs a Copilot plan.',
      way: 'copilot-token', title: 'GitHub token', text: "A fine-grained personal access token with the Copilot Requests permission, from github.com/settings/tokens. Classic tokens (ghp_…) don't work.", field: 'token', label: 'Token', placeholder: 'github_pat_…', use: 'Use this token',
      cli: 'GitHub Copilot CLI', thing: 'token', saved: 'token',
    }),
  },
  {
    id: 'grok', tab: 'grok', name: 'Grok Agent', word: 'Grok', line: 'use your Grok CLI sign-in', what: 'Grok in this project, with its own account and permissions', mark: ['✦', '#e0a96d'],
    startsOn: false, writer: false, reportsLimits: false, cacheNotice: false, effortSlots: 5,
    can: ACP,
    signIn: KEYED({
      defaultLine: 'your Grok CLI sign-in', lead: 'Grok Agent uses the sign-in kept by Grok Build CLI, or an xAI API key.', forget: 'forget the API key',
      login: 'Grok sign-in', loginText: 'Your Grok account, signed in once in the browser with <code>grok login</code>.',
      way: 'grok-key', title: 'xAI API key', text: 'An API key from console.x.ai, sent as <code>XAI_API_KEY</code>.', field: 'apiKey', label: 'API key', placeholder: 'xai-…', use: 'Use this key',
      cli: 'Grok Build CLI', thing: 'key', saved: 'API key',
    }),
  },
];

export const AGENT_IDS = AGENTS.map((a) => a.id);
export const agentOf = (id: string | null | undefined): Agent | undefined => AGENTS.find((a) => a.id === id);
export const isAgent = (id: unknown): id is string => typeof id === 'string' && AGENT_IDS.includes(id);
export const tabAgent = (type: string | null | undefined): Agent => AGENTS.find((a) => a.tab === type) || AGENTS[0];
export const isAgentTab = (type: string): boolean => AGENTS.some((a) => a.tab === type);
export const agentWord = (id: string): string => agentOf(id)?.word || id;
export const perAgent = (name: string, agent: string): string => (agent === AGENTS[0].id ? name : `${name}.${agent}`);
