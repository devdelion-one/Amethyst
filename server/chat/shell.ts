import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import * as live from '../base/live.ts';
import { WIN } from '../base/paths.ts';
import { replaceSync } from '../base/util.ts';
import type { Live } from '../base/live.ts';

type Settings = { chats: boolean; asks: boolean };
type Cli = { command: string; script: string; env: Record<string, string>; dir: string };
export type Init = { url: string; cli: Cli; settings: () => Settings; projectName: (pid: string) => string; workspaceOf: (pid: string, cwd: string) => string };

export let cfg: Init = { url: '', cli: { command: process.execPath, script: '', env: {}, dir: '' }, settings: () => ({ chats: true, asks: false }), projectName: () => 'another project', workspaceOf: () => '' };
export const setCfg = (o: Init) => void (cfg = o);

export const keys = new Map<string, string>();
export const aliases = new Map<string, string>();

export function alias(from: string, to: string) {
  if (!from || !to || from === to) return;
  for (const [k, v] of aliases) if (v === from) aliases.set(k, to);
  aliases.set(from, to);
}

export function dropKey(id: string) {
  keys.delete(id);
}

export function dropAliases(id: string) {
  dropKey(id);
  for (const [k, v] of aliases) {
    if (k === id || v === id) {
      aliases.delete(k);
      dropKey(k);
    }
  }
}

function keyOf(id: string) {
  if (!keys.has(id)) keys.set(id, crypto.randomBytes(16).toString('hex'));
  return keys.get(id)!;
}

let launcher = '';
function launcherDir() {
  const { command, script, env, dir } = cfg.cli;
  if (!script || !dir) return '';
  const slash = (p: string) => p.replace(/\\/g, '/');
  const sh = `#!/bin/sh\n${Object.entries(env).map(([k, v]) => `${k}=${v} `).join('')}exec "${slash(command)}" "${slash(script)}" "$@"\n`;
  const files: [string, string][] = [['amethyst', sh]];
  if (WIN) files.push(['amethyst.cmd', `@echo off\r\nsetlocal\r\n${Object.entries(env).map(([k, v]) => `set ${k}=${v}\r\n`).join('')}"${command}" "${script}" %*\r\nexit /b %errorlevel%\r\n`]);
  const text = files.map((f) => f[1]).join('');
  if (launcher !== text) {
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, body] of files) {
      const file = path.join(dir, name);
      if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== body) replaceSync(file, body, { mode: 0o755 });
    }
    launcher = text;
  }
  return dir;
}

export function shellFor(c: { id: string }): { env: Record<string, string>; bin: string; cli: { command: string; script: string; env: Record<string, string> } } | null {
  if (!cfg.url || (live.get(c.id) as Live | undefined)?.under) return null;
  return { env: { AMETHYST_URL: cfg.url, AMETHYST_CHAT: c.id, AMETHYST_PASS: keyOf(c.id) }, bin: launcherDir(), cli: { command: cfg.cli.command, script: cfg.cli.script, env: cfg.cli.env } };
}
