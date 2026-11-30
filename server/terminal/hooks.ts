import { execSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { logErr, readJson, replaceSync } from '../base/util.ts';
import { WIN } from '../base/paths.ts';
import { q } from './programs.ts';

export type ClaudeAccount = (am: number) => { id: string; env: Record<string, string | undefined>; settings?: (root: string) => Record<string, string> | null };

let hookFile: string | null = null, hookUrl = '';

export function init({ dataDir, port, hookPath }: { dataDir: string; port: number; hookPath: string }) {
  hookUrl = `http://127.0.0.1:${port}/api/term/hook`;
  const hook = hookPath.replace(/\\/g, '/');
  let node = 'node';
  if (process.versions.electron) {
    try {
      execSync(WIN ? 'where node' : 'command -v node', { stdio: 'ignore', windowsHide: true, timeout: 5000 });
    } catch {
      node = q(process.execPath.replace(/\\/g, '/'));
    }
  }
  const run = (what: string) => [{ hooks: [{ type: 'command', command: `${node} ${q(hook)} ${what}`, timeout: 10 }] }];
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    hookFile = path.join(dataDir, 'claude-hooks.json');
    replaceSync(hookFile, JSON.stringify({ hooks: { UserPromptSubmit: run('working'), Notification: run('asks'), Stop: run('done') } }, null, 2));
  } catch (e) {
    logErr('terminal.hooks.init', e);
    hookFile = null;
  }
}

export const hookAddress = () => hookUrl;

function settingsFor(acc: ReturnType<ClaudeAccount> | null, root: string) {
  const extra = acc?.settings?.(root);
  if (!extra) return hookFile!;
  const hooks = readJson(hookFile!, null);
  if (!hooks) return hookFile!;
  try {
    const file = path.join(path.dirname(hookFile!), `claude-hooks-${acc!.id}-${crypto.createHash('sha1').update(root).digest('hex').slice(0, 10)}.json`);
    replaceSync(file, JSON.stringify({ ...hooks, ...extra }, null, 2));
    return file;
  } catch (e) {
    logErr('terminal.hooks.settings', e);
    return hookFile!;
  }
}

export const hookArgs = (acc: ReturnType<ClaudeAccount> | null, root: string) => (hookFile ? ['--settings', settingsFor(acc, root)] : []);
