export interface DiskEntry {
  name: string;
  dir: boolean;
  file: boolean;
}
export interface DiskStat {
  dir: boolean;
  size: number;
  mtime: number;
}
export interface Disk {
  caseless: boolean;
  read(rel: string): Promise<string | null>;
  bytes(rel: string, n: number): Promise<Uint8Array>;
  write(rel: string, text: string, opts?: { fresh?: boolean; atomic?: boolean }): Promise<unknown>;
  stat(rel: string): Promise<DiskStat | null>;
  list(rel: string): Promise<DiskEntry[]>;
  mkdir(rel: string): Promise<unknown>;
  move(rel: string, dest: string): Promise<unknown>;
  remove(rel: string): Promise<unknown>;
}
export interface ArchiveStore {
  abs(rel: string): string;
  read(rel: string): Promise<string | null>;
  stat(rel: string): Promise<DiskStat | null>;
  list(rel: string): Promise<DiskEntry[]>;
  mkdir(rel: string): Promise<unknown>;
  remove(rel: string): Promise<unknown>;
  take(rel: string, dest: string): Promise<{ left?: string }>;
  give(rel: string, dest: string): Promise<{ left?: string }>;
}
