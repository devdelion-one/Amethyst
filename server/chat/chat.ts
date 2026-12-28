import type { Behind } from './behind.ts';
import type { ChildProcessWithoutNullStreams } from 'child_process';
import type { Plan, Point, Review, Seg } from './checkpoints.ts';
import type { StepState } from './agysteps.ts';
import type { AgyState } from './agysubs.ts';
import type { ContextShape } from './context.ts';
import type { CodexSubs } from './subs.ts';
import type { Turn } from './statusline.ts';
import type { Use } from './shrink.ts';
import type { Quota } from './quota.ts';
import type { subagents } from '../../public/chat/subagents.ts';
import type { StartFrom } from '../base/worktrees.ts';
import type { Account } from '../base/accounts.ts';
import type { AskCard, AskId, ChatConfig, ChatEvent } from '../../public/base/types.ts';

export type Ev = ChatEvent;
export interface RpcMsg {
  id?: any;
  method?: string;
  params?: any;
  result?: any;
  error?: any;
}
export interface Waiter {
  resolve: (v: any) => void;
  reject: (e: Error) => void;
  method: string;
}
export interface Asked {
  onAnswer?: (optionId: string | null, content?: any) => void;
  user?: boolean;
  codex?: boolean;
  method?: string;
  codexElicit?: boolean;
  codexPermissions?: Record<string, unknown>;
  cursor?: 'question' | 'plan';
  questions?: { id: string }[];
  form?: unknown;
  toolCall?: { toolCallId?: string; kind?: string; title?: string };
  options?: { optionId: string; name: string; kind?: string }[];
}
export interface ChatImage {
  path: string;
  mimeType: string;
  data: string;
}
export interface Ctx {
  path: string;
  abs: string;
  sel: string;
  lines: number;
}
export interface Queued {
  qid: string;
  text: string;
  images: ChatImage[];
  ctx: Ctx | null;
  from?: string | null;
}
export interface Wt {
  root: string;
  path: string;
  cwd: string;
  branch: string;
  base: string;
  gone?: boolean;
  [key: string]: any;
}
export interface CodexModel {
  model: string;
  displayName?: string;
  description?: string;
  isDefault?: boolean;
  defaultReasoningEffort?: string;
  supportedReasoningEfforts?: { reasoningEffort: string; description?: string }[];
}
export interface ChatMeta {
  systemPrompt?: string;
  claudeCode?: { options?: Record<string, unknown> };
}
export interface Chat {
  id: string;
  agy?: AgyState;
  agySteps?: StepState | null;
  own?: { at: number; timer: ReturnType<typeof setTimeout> | null } | null;
  behind?: Behind | null;
  agyQuota?: string;
  limitHit?: string;
  quota?: Quota | null;
  quotaAt?: number;
  quotaSent?: string;
  held?: boolean;
  nextId: number;
  waiting: Map<number, Waiter>;
  asks: Map<AskId, Asked>;
  events: Ev[];
  state: Map<string, Ev>;
  clients: Set<(ev: Ev) => void>;
  stderr: string;
  busy: boolean;
  queue: Queued[];
  said: string;
  named: boolean;
  mine?: string;
  auto?: string;
  images: Set<string>;
  points: Point[];
  plan?: Plan | null;
  saved(): void;
  mode(): string | null;
  words?: string | null;
  review?: Review | null;
  seg?: Seg | null;
  agent: string;
  cwd: string;
  sessionId?: string | null;
  meta?: ChatMeta;
  wt?: Wt | null;
  kept?: boolean;
  quiet?: boolean;
  helper?: boolean;
  asleep?: boolean;
  hydrated?: boolean;
  ended?: boolean;
  spoke?: boolean;
  ahead?: boolean;
  proc?: ChildProcessWithoutNullStreams | null;
  booting?: Promise<void> | null;
  init?: Promise<any> | null;
  inited?: boolean;
  rousing?: boolean;
  woken?: Promise<void> | null;
  replaying?: boolean;
  rewinding?: boolean;
  canList?: boolean;
  canSteer?: boolean;
  prompts?: Promise<any>[] | null;
  key?: string;
  subs?: ReturnType<typeof subagents>;
  cards?: Map<AskId, AskCard>;
  agySkip?: boolean;
  agySandbox?: boolean;
  nanoMode?: boolean;
  nanoAspect?: string;
  claudeBaseCost?: number;
  cursorForce?: boolean;
  cursorTodos?: Map<string, any>;
  copilotAll?: boolean;
  copilotModel?: string;
  copilotEffort?: string;
  copilotEffortRan?: string;
  copilotTurn?: Turn;
  grokMode?: string;
  sessions?: Record<string, string>;
  carry?: { from: string; since: number } | null;
  codexPlanId?: string;
  codexOut?: Map<string, string>;
  codexMcpCall?: Map<string, string>;
  codexSubs?: CodexSubs;
  codexModels: CodexModel[];
  codexModePresets: { mode: string; name: string }[];
  codexModel?: string;
  codexEffort?: string;
  codexMode?: string;
  codexBase?: Record<string, unknown>;
  codexPushed?: boolean;
  turnId?: string | null;
  turnDone?: ((turn: any) => void) | null;
  stopped?: boolean;
  stops?: number;
  halt?: (() => void) | null;
  sending?: Queued | null;
  napAfter?: boolean;
  agyAcc?: string | null;
  agyAt?: number;
  homing?: Promise<void> | null;
  wantWt?: StartFrom | null;
  wantMode?: string;
  steering?: Promise<unknown> | null;
  pointsOff?: boolean;
  forked?: { session: string; key: string | null; copy?: boolean };
  lastAi?: string | null;
  acct?: string | null;
  memory?: Record<string, string> | null;
  shrinking?: { failed: string; said: string; to: any; after?: number } | null;
  peek?: { got: any; said: string } | null;
  ctxSeen?: { context: ContextShape; at: number } | null;
  codexUse?: Use & { thread: string };
}
export type AgyTokenEntry = { at: number; total: number; input: number; output: number; cached: number; thinking: number };
export type AgySeen = { email?: string; tier?: string; tokens?: number; tokenLog?: AgyTokenEntry[] };
export type AgyAccount = AgySeen & { id: string; method: string; apiKey?: string; fresh?: boolean };
export type CodexAccount = { id: string; dir?: string };
export interface AuthCfg {
  method?: string;
  anthropicApiKey?: string;
  off?: boolean;
  account?: string;
  accounts?: Account[];
  ams?: Record<string, string>;
  codex?: { account?: string; accounts?: CodexAccount[] };
  antigravity?: { method?: string; apiKey?: string; fresh?: boolean; accounts?: AgyAccount[]; use?: string; own?: AgySeen };
  cursor?: { apiKey?: string };
  copilot?: { token?: string };
  grok?: { apiKey?: string };
  bedrock?: Record<string, string>;
  aws?: Record<string, string>;
  vertex?: Record<string, string>;
  foundry?: Record<string, string>;
}
export interface How {
  method: string | null;
  cfg: AuthCfg;
}
export interface Limit {
  label: string;
  mins: number;
  pct: number;
  resets: number;
  models?: string[];
}

export type Now = { configs?: (ChatConfig & { _meta?: { amethyst?: boolean } })[]; mode?: string };
export type Put = (update: any) => unknown;
export type Info = { line: string; [key: string]: unknown };
export type Hit = { id: string; snip: string; title?: string; at?: number };
export interface AgentDef {
  name: string;
  word: string;
  program: string;
  cmd: string;
  args: string[];
  adapter?: string | null;
  probe: string;
  hint: string;
  protocol: 'acp' | 'codex';
  rewind: 'none' | 'copy' | 'cut';
  compact: boolean;
  steer?: 'prompt';
  asking: string[];
  bypass: string[];
  plans: string[];
  effortId?: string;
  store?: { search(root: string, words: string[]): Promise<Hit[]>; title?(root: string, id: string): Promise<string | null>; root?: boolean; dir?(root: string): string };
  how?(am: number): How;
  meta?(c: Chat): any;
  env?(): NodeJS.ProcessEnv;
  keyNow?(): string;
  stale?(c: Chat): boolean;
  spareKey(how: How | null): string | null;
  spareMode?(mode?: string): string;
  applySpareMode?(c: Chat, mode: string): void;
  signedIn?(): Promise<boolean>;
  signInError?: RegExp;
  authenticate?(c: Chat, init: any): Promise<unknown>;
  info?(): Info | Promise<Info>;
  saveKey?(body: any): unknown;
  login?: { cmd(): string; fresh?: boolean };
  boot?(c: Chat): void;
  flags?(c: Chat): string[];
  mcp?(c: Chat): Promise<any[]>;
  opened?(c: Chat, s: any, first: boolean): void;
  options?(c: Chat, list: any[]): any[];
  modes?(c: Chat, m: any): any;
  modeUpdate?(c: Chat, u: any): any;
  mode?(c: Chat): string | null | undefined;
  setMode?(c: Chat, mode: unknown, config: any): Promise<unknown> | undefined;
  setOption?(c: Chat, config: any): Promise<unknown> | undefined;
  ownEffort?(c: Chat, value: unknown): boolean;
  model?(c: Chat): string | undefined;
  asBefore?(c: Chat, s: any, was: Now): Promise<any>;
  see?(c: Chat, raw: any, put: Put): any[];
  own?(c: Chat, u: any): boolean;
  raw?(c: Chat, m: any): boolean;
  watch?(c: Chat, u: any, id: string): void;
  request?(c: Chat, m: RpcMsg): boolean;
  waiting?(c: Chat): string;
  used?(c: Chat, r: any): void;
  cancel?(c: Chat): void;
}
export interface Kit {
  auth(): AuthCfg;
  saveAuth(a: AuthCfg): void;
  dropSpares(agent: string): void;
  signIn(key: string, check: () => Promise<boolean>): Promise<boolean>;
  forgetSignIn(key: string): void;
  rpc(c: Chat, method: string, params: any): Promise<any>;
  send(c: Chat, msg: RpcMsg): void;
  emit(c: Chat, ev: ChatEvent, o?: { pass?: boolean }): void;
  setNow(c: Chat): Now;
  mcpFor(c: Chat): Promise<any[]>;
  toolOf(c: Chat, id: string): any;
  home(c: Chat): string;
  nap(c: Chat): void;
  wake(c: Chat): Chat;
  chats(): Iterable<Chat>;
  optionsOf(c: Chat, list: any[]): any[];
}
export type Shrunk = { state: 'done' | 'failed' | 'stopped'; text: string };
export interface Core extends Kit {
  agentOf(id: string): AgentDef;
  names(): Record<string, string>;
  stop(c: Chat, why: string): void;
  newChat(more: Partial<Chat>): Chat;
  boot(c: Chat, a: AgentDef, how: How | null): Promise<void>;
  installed(a: AgentDef): Promise<string | null>;
  updateOut(c: Chat, u: any): unknown;
  setOption(c: Chat, config: any): Promise<unknown>;
  prompt(c: Chat, msg: Queued): Promise<void>;
  whyOf(e: any): string;
  sessionMeta(c: Chat): any;
  setAsBefore(c: Chat, s: any, was: Now): Promise<any>;
  compactCodex(c: Chat): Promise<Shrunk>;
}
