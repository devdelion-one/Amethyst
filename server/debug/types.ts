import type { Dap } from './dap.ts';

export type Ev = Record<string, unknown>;
export type Out = (e: Ev) => void;
export type Msg = Record<string, any>;
export type Who = { agent: boolean; chat: string; root: string | null; outside: boolean };

export interface Config {
  name: string;
  kind: string;
  mode: 'launch' | 'attach';
  program?: string;
  args?: string[];
  cwd?: string;
  pid?: number;
  symbolPath?: string[];
  sources?: string[];
  sourceModules?: string[];
  map?: { marker: string; to: string }[];
  libs?: string[];
  exceptions?: string[];
  note?: string;
}
export interface Frame {
  id: number;
  name: string;
  file: string;
  line: number;
  col: number;
  lib: boolean;
  source: boolean;
  module: string;
  bp?: boolean;
  blueprint?: string;
  fn?: string;
  object?: string;
}
export interface Stop {
  reason: string;
  text: string;
  threadId: number;
  hit: number[];
  at: number;
  by: string;
  where: Frame | null;
  mine: number;
  kind: string;
  change: { name: string; old: string; now: string } | null;
  exception: { id: string; text: string } | null;
  nulls: string[];
  line: string;
}
export interface LiveBp {
  id: number | null;
  verified: boolean;
  line: number;
  why: string;
  pending: boolean;
  hits: number;
}
export interface Session {
  key: string;
  root: string;
  dap: Dap;
  config: Config;
  state: string;
  started: number;
  stop: Stop | null;
  pid: number;
  output: string[];
  ended: { code: number | null; why: string } | null;
  ids: Map<number, string>;
  live: Map<string, LiveBp>;
  by: string;
  thread: number;
  leaving: boolean;
  waiters: Set<() => void>;
  startWaiters: Set<() => void>;
  frames: Frame[];
  framesOf: number;
  steps: number;
  temp: { abs: string; line: number; id?: number | null } | null;
  data: DataBp[];
  caps: Msg;
}
export interface DataBp {
  dataId: string;
  name: string;
  expr: string;
  old: string;
  id: number | null;
  hits: number;
}
