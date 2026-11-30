import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { logErr, readJson, replaceSync } from '../base/util.ts';
import { WIN } from '../base/paths.ts';
import { q } from './programs.ts';

export type ClaudeAccount = (am: number) => { id: string; env: Record<string, string | undefined>; settings?: (root: string) => Record<string, string> | null };

const execFileAsync = promisify(execFile);
let hookFile: string | null = null, hookUrl = '';

async function hasNode() {
  try {
    if (WIN) await execFileAsync('where', ['node'], { windowsHide: true, timeout: 5000 });
    else await execFileAsync('sh', ['-c', 'command -v node'], { windowsHide: true, timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

export function writeHookWrapper(dataDir: string, hookPath: string, execPath = process.execPath, win = WIN) {
  const slash = (p: string) => p.replace(/\\/g, '/');
  const file = path.join(dataDir, win ? 'hook.cmd' : 'hook.sh');
  const body = win
    ? `@echo off\r\nsetlocal\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${execPath}" "${hookPath}" %*\r\nexit /b %errorlevel%\r\n`
    : `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec "${slash(execPath)}" "${slash(hookPath)}" "$@"\n`;
  replaceSync(file, body, { mode: 0o755 });
  return file;
}

function writeHooksJson(dataDir: string, commandFor: (what: string) => string) {
  const run = (what: string) => [{ hooks: [{ type: 'command', command: commandFor(what), timeout: 10 }] }];
  fs.mkdirSync(dataDir, { recursive: true });
  hookFile = path.join(dataDir, 'claude-hooks.json');
  replaceSync(hookFile, JSON.stringify({ hooks: { UserPromptSubmit: run('working'), Notification: run('asks'), Stop: run('done') } }, null, 2));
}

export function init({ dataDir, port, hookPath }: { dataDir: string; port: number; hookPath: string }) {
  hookUrl = `http://127.0.0.1:${port}/api/term/hook`;
  const hook = hookPath.replace(/\\/g, '/');
  try {
    writeHooksJson(dataDir, (what) => `node ${q(hook)} ${what}`);
  } catch (e) {
    logErr('terminal.hooks.init', e);
    hookFile = null;
    return;
  }
  if (process.versions.electron) {
    hasNode()
      .then((found) => {
        if (found) return;
        const wrapper = writeHookWrapper(dataDir, hookPath);
        writeHooksJson(dataDir, (what) => `${q(wrapper.replace(/\\/g, '/'))} ${what}`);
      })
      .catch((e) => logErr('terminal.hooks.wrapper', e));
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
