import type { Profiler } from 'inspector';
import type { ReportRing } from '../../public/base/types.ts';

export type Busy = { pid: number; name: string; cpu: number; mb: number; io: number };
export type Probe = { t: number; why: string; cpu: number | null; disk: number | null; rows: Busy[]; error?: string };
export type Cpu = { t: number; cpu: number; free: number };
export type Loop = { t: number; max: number; p99: number };

type Keys<T> = T extends unknown ? keyof T : never;
type OneOf<T, K extends PropertyKey = Keys<T>> = T extends unknown ? T & { [P in Exclude<K, keyof T>]?: undefined } : never;

export type HitchAsk = { hitch: 'state'; span: number } | { hitch: 'profile'; ms: number };
export type ToServer = 'quit' | OneOf<{ user: string } | { hitch: 'beat' } | { hitch: 'probe'; why: string } | (HitchAsk & { id: number })>;

type Answer =
  | { id: number; rss: number; heap: number; flight: string[]; loop: Loop[]; cpu: Cpu[]; probes: Probe[] }
  | { id: number; profile: Profiler.Profile }
  | { id: number; error: string };
export type FromServer = OneOf<{ up: true } | { report: ReportRing & { pid: string } } | { unring: string } | { hitch: 'line'; text: string } | Answer>;
export type HitchAnswer = Extract<FromServer, { id: number }>;

export type ServerPort = { postMessage(m: ToServer): void };
type ParentPort = { postMessage(m: FromServer): void; on(ev: 'message', fn: (e: { data: ToServer }) => void): void };
export const parentPort = () => (process as unknown as { parentPort?: ParentPort }).parentPort;
