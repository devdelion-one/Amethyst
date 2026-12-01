import { spawn } from 'node:child_process';
import os from 'node:os';
import readline from 'node:readline';
import { killTree } from '../base/proc.ts';
import type { RpcMsg } from './chat.ts';

const GIVE_UP = 15e3;

export async function agyLogout(cmd: string, args: string[], env: NodeJS.ProcessEnv, giveUp = GIVE_UP): Promise<void> {
  const p = spawn(cmd, args, { cwd: os.homedir(), env: { ...env, AGY_CLI_DISABLE_AUTO_UPDATE: 'true' }, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const lines = readline.createInterface({ input: p.stdout });
  const waiting = new Map<number, { resolve: (r: any) => void; reject: (e: Error) => void }>();
  let timer: NodeJS.Timeout | undefined;
  const stopped = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('it took too long to answer')), giveUp);
    p.once('error', reject);
    p.once('exit', () => reject(new Error('it closed before it answered')));
  });
  p.stdin.on('error', () => {});
  lines.on('line', (line) => {
    let m: RpcMsg;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    const w = m?.method ? undefined : waiting.get(Number(m?.id));
    if (!w) return;
    waiting.delete(Number(m.id));
    if (m.error) w.reject(new Error(m.error.message || 'it refused'));
    else w.resolve(m.result);
  });
  const ask = (id: number, method: string, params: object) => new Promise<any>((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const run = async () => {
    const init = await ask(1, 'initialize', { protocolVersion: 1, clientCapabilities: {} });
    if (!init?.agentCapabilities?.auth?.logout) throw new Error('this version has no sign-out, update it first');
    await ask(2, 'logout', {});
  };
  try {
    await Promise.race([run(), stopped]);
  } finally {
    clearTimeout(timer);
    lines.close();
    killTree(p);
  }
}
