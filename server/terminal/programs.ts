import { exec } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { WIN } from '../base/paths.ts';
import { fakeTerminal } from '../base/host.ts';

export interface Program {
  name: string;
  cmd: string;
  alt?: string;
  args?: string[];
  env?: Record<string, string>;
  hooks?: boolean;
  at?: string;
  shell?: boolean;
  fake?: string;
}

const MARKS = Buffer.from(
  `if (Get-Command PSConsoleHostReadLine -ErrorAction Ignore) {
  $global:__amRead = $function:PSConsoleHostReadLine
  $global:__amPrompt = $function:prompt
  $global:__amRan = $false
  function global:PSConsoleHostReadLine {
    $l = & $global:__amRead
    if ("$l".Trim()) {
      $global:__amRan = $true
      $k = if ("$l" -match '^ *&? *["'']?(claude|codex|agy|gemini|copilot|grok|agent|cursor-agent|qwen|opencode|aider)(.exe|.cmd)?["'']?( |$)') { ';1' } else { '' }
      [Console]::Write("$([char]27)]133;C$k$([char]7)")
    }
    $l
  }
  function global:prompt {
    $ok = $?; $code = $global:LASTEXITCODE
    $m = ''
    if ($global:__amRan) {
      $global:__amRan = $false
      $m = "$([char]27)]133;D;$(if ($ok) { 0 } elseif ($code) { $code } else { 1 })$([char]7)"
    }
    $p = if ($global:__amPrompt) { & $global:__amPrompt } else { "PS $($executionContext.SessionState.Path.CurrentLocation)> " }
    $global:LASTEXITCODE = $code
    "$m$([char]27)]133;A$([char]7)$p"
  }
}`,
  'utf16le',
).toString('base64');

export const PROGRAMS: Record<string, Program> = {
  claude: { name: 'claude', cmd: 'claude', hooks: true },
  codex: { name: 'codex', cmd: 'codex' },
  antigravity: { name: 'agy', cmd: 'agy', at: path.join(os.homedir(), '.gemini', 'bin', WIN ? 'agy.exe' : 'agy'), env: { AGY_CLI_OSC7501: 'on' } },
  cursor: { name: 'agent', cmd: 'agent' },
  copilot: { name: 'copilot', cmd: 'copilot', ...(WIN ? { at: path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'GitHubCopilotCLI', 'copilot.exe') } : {}) },
  grok: { name: 'grok', cmd: 'grok', at: path.join(os.homedir(), '.grok', 'bin', WIN ? 'grok.exe' : 'grok') },
  gemini: { name: 'gemini', cmd: 'gemini' },
  shell: { name: WIN ? 'PowerShell' : 'shell', cmd: WIN ? 'pwsh' : process.env.SHELL || 'bash', alt: WIN ? 'powershell' : 'sh', args: WIN ? ['-NoLogo', '-NoExit', '-EncodedCommand', MARKS] : [], shell: true },
  ...(WIN ? { cmd: { name: 'Command Prompt', cmd: 'cmd.exe' } } : {}),
};
if (fakeTerminal('claude')) PROGRAMS.claude.fake = fakeTerminal('claude');
if (fakeTerminal('antigravity')) PROGRAMS.antigravity.fake = fakeTerminal('antigravity');

const found = new Map<string, { at: number; file: string | null }>();
function where(cmd: string): Promise<string | null> {
  const hit = found.get(cmd);
  if (hit && Date.now() - hit.at < 30e3) return Promise.resolve(hit.file);
  return new Promise((resolve) =>
    exec(WIN ? `where ${cmd}` : `command -v ${cmd}`, { windowsHide: true, timeout: 5000 }, (err, out) => {
      const all = err ? [] : String(out).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const file = (WIN ? all.find((f) => /\.(exe|cmd|bat|com)$/i.test(f)) : all[0]) || null;
      found.set(cmd, { at: Date.now(), file });
      resolve(file);
    }),
  );
}
export const locate = async (P: Program) => (P.fake ? process.execPath : (await where(P.cmd)) || (P.alt ? await where(P.alt) : null) || (P.at && fs.existsSync(P.at) ? P.at : null));

export const q = (s: string) => (/[\s"&|<>^]/.test(s) ? `"${s}"` : s);
export const commandOf = (file: string, args: string[]): [string, string | string[]] => (WIN && /\.(cmd|bat)$/i.test(file) ? ['cmd.exe', `/d /s /c "${[file, ...args].map(q).join(' ')}"`] : [file, args]);
