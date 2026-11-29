import { execFile, execFileSync } from 'node:child_process';
import { WIN } from './paths.ts';

export const quoteCommand = (cmd: string) => (/\s/.test(cmd) ? `"${cmd}"` : cmd);

type Killable = { pid?: number; exitCode?: number | null; signalCode?: string | null; kill: (signal?: NodeJS.Signals) => unknown };
type How = { sync?: boolean; group?: boolean };

const taskkill = (pids: number[], sync: boolean) => {
  const args = ['/T', '/F', ...pids.flatMap((p) => ['/pid', String(p)])];
  if (!sync) return void execFile('taskkill', args, { windowsHide: true }, () => {});
  try {
    execFileSync('taskkill', args, { stdio: 'ignore', windowsHide: true });
  } catch {}
};

export function killTree(p: Killable | null | undefined, how: How = {}) {
  if (!p?.pid) return;
  if (!how.group && (p.exitCode != null || p.signalCode != null)) return;
  if (WIN) return taskkill([p.pid], !!how.sync);
  if (how.group)
    try {
      return void process.kill(-p.pid, 'SIGTERM');
    } catch {}
  try {
    p.kill('SIGTERM');
  } catch {}
}

export function killPids(pids: number[]) {
  if (WIN && pids.length) taskkill(pids, true);
}
