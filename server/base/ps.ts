import { execFile } from 'node:child_process';

type Opts = { timeout?: number; env?: NodeJS.ProcessEnv; encoded?: boolean; maxBuffer?: number };
export type Ran = { ok: boolean; out: string; err: string; why: string };

export const ps = (script: string, o: Opts = {}): Promise<Ran> =>
  new Promise((res) =>
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', o.encoded ? '-EncodedCommand' : '-Command', script], { windowsHide: true, timeout: o.timeout, env: o.env, maxBuffer: o.maxBuffer }, (e, out, err) =>
      res({ ok: !e, out: String(out || ''), err: String(err || ''), why: e ? String(e.message) : '' }),
    ),
  );
