import { spawn } from 'child_process';
import os from 'os';
import { WIN } from '../base/paths.ts';
import { killTree } from '../base/proc.ts';
import { HttpError } from '../base/http.ts';
import { appVersion } from '../base/util.ts';
import { claudeTokens } from './routes.ts';
import type { Routes } from '../base/http.ts';

type Limit = { label: string; mins: number; pct: number; resets: number };
type Claude = { acc: string; file: string; env: () => NodeJS.ProcessEnv };
type Rest = { claude: Record<string, unknown>; codex?: Record<string, unknown> | null; antigravity: unknown; cursor: unknown; copilot: unknown; grok: unknown };
export type Source = {
  pin(am: number): void;
  codex(id?: string): Promise<{ cmd: string; args: string[]; acc: string; env: NodeJS.ProcessEnv } | null>;
  claude(id: string | null | undefined, am: number): Promise<Claude | null>;
  rest(am: number, bg: number, agy: boolean): Promise<Rest>;
};

const FAKE_CC = process.env.MIND_CLAUDE_CODE;
let src: Source | null = null;
export const init = (s: Source) => void (src = s);
const source = () => {
  if (!src) throw new HttpError(500, 'usage limits are not started');
  return src;
};

function askCodex({ cmd, args, env }: { cmd: string; args: string[]; env: NodeJS.ProcessEnv }) {
  return new Promise<any>((resolve) => {
    const line = [cmd, ...args].map((s) => (/\s/.test(s) ? `"${s}"` : s)).join(' ');
    const p = WIN && !/\.exe$/i.test(cmd) ? spawn(line, { cwd: os.homedir(), env, shell: true, windowsHide: true, stdio: 'pipe' }) : spawn(cmd, args, { cwd: os.homedir(), env, windowsHide: true, stdio: 'pipe' });
    const said: any = {};
    const done = () => {
      clearTimeout(late);
      killTree(p);
      resolve(said);
    };
    const late = setTimeout(done, 15e3);
    const ask = (m: Record<string, unknown>) => p.stdin.write(JSON.stringify(m) + '\n');
    let buf = '';
    p.on('error', done);
    p.stdin.on('error', () => {});
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; ) {
        const l = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let m;
        try {
          m = JSON.parse(l);
        } catch {
          continue;
        }
        if (m.id === 1) {
          ask({ method: 'initialized', params: {} });
          ask({ id: 2, method: 'account/rateLimits/read' });
          ask({ id: 3, method: 'account/usage/read' });
        } else if (m.id === 2) said.limits = m.result || null;
        else if (m.id === 3) said.usage = m.result || null;
        if ('limits' in said && 'usage' in said) return done();
      }
    });
    ask({ id: 1, method: 'initialize', params: { clientInfo: { name: 'amethyst', title: 'Amethyst', version: appVersion() }, capabilities: { experimentalApi: true } } });
  });
}
async function readCodex(cmd: { cmd: string; args: string[]; env: NodeJS.ProcessEnv }) {
  const { limits, usage } = await askCodex(cmd);
  const byId = limits?.rateLimitsByLimitId ? Object.entries<any>(limits.rateLimitsByLimitId) : limits?.rateLimits ? [['codex', limits.rateLimits]] : [];
  const multi = byId.length > 1;
  return {
    signedIn: !!limits,
    limits: byId.flatMap(([id, b]) => [b.primary, b.secondary].filter(Boolean).map((w) => ({ label: b.limitName || (multi && id !== 'codex' ? id : ''), mins: w.windowDurationMins, pct: w.usedPercent, resets: w.resetsAt }))),
    credits: byId.map(([, b]) => b).find((b) => b.credits?.balance)?.credits.balance || null,
    tokens: (usage?.dailyUsageBuckets || []).map((d: any) => [Date.parse(d.startDate), d.tokens]),
  };
}
const codexReads = new Map<string, { at: number; said: ReturnType<typeof readCodex> }>();
async function codexUsage(max = 60e3, id?: string) {
  const cmd = await source().codex(id);
  if (!cmd) return null;
  if (Date.now() - (codexReads.get(cmd.acc)?.at || 0) > max) {
    const read = { at: Date.now(), said: readCodex(cmd) };
    codexReads.set(cmd.acc, read);
    read.said.then((s) => {
      if (!s?.signedIn || !s.limits.length) read.at = 0;
    });
  }
  return codexReads.get(cmd.acc)!.said;
}

function askClaude(who: Claude) {
  return new Promise<any>((resolve) => {
    const file = who.file, script = FAKE_CC || /\.js$/i.test(file);
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence'];
    const p = spawn(script ? process.execPath : file, script ? [file, ...args] : args, { cwd: os.homedir(), env: who.env(), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const done = (said: any) => {
      clearTimeout(late);
      killTree(p);
      resolve(said);
    };
    const late = setTimeout(() => done(null), 15e3);
    const ask = (id: string, request: Record<string, unknown>) => p.stdin.write(JSON.stringify({ type: 'control_request', request_id: id, request }) + '\n');
    let buf = '';
    p.on('error', () => done(null));
    p.on('exit', () => done(null));
    p.stdin.on('error', () => {});
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; ) {
        const l = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let m;
        try {
          m = JSON.parse(l);
        } catch {
          continue;
        }
        if (m.type !== 'control_response') continue;
        if (m.response?.request_id === 'init') ask('usage', { subtype: 'get_usage', skip_behaviors: true });
        if (m.response?.request_id === 'usage') return done(m.response.response?.rate_limits || null);
      }
    });
    ask('init', { subtype: 'initialize' });
  });
}
function claudeWindows(r: any) {
  const row = (label: string, mins: number, w: any): Limit[] => (w?.utilization == null ? [] : [{ label, mins, pct: w.utilization, resets: w.resets_at ? Math.floor(Date.parse(w.resets_at) / 1000) : 0 }]);
  return [...row('', 300, r.five_hour), ...row('', 10080, r.seven_day), ...(r.model_scoped || []).flatMap((w: any) => row(w.display_name, 10080, w))];
}
const claudeReads = new Map<string, { at: number; said: Promise<Limit[] | null> }>();
export async function claudeLimits(id: string | null | undefined, max = 60e3, am = 1) {
  const who = await source().claude(id, am);
  if (!who) return null;
  if (Date.now() - (claudeReads.get(who.acc)?.at || 0) > max) {
    const read = { at: Date.now(), said: askClaude(who).then((r) => (r ? claudeWindows(r) : null)) };
    claudeReads.set(who.acc, read);
    read.said.then((list) => list || (read.at = 0));
  }
  return claudeReads.get(who.acc)!.said;
}
export async function codexLimits(id?: string, max = 0) {
  const said = await codexUsage(max, id);
  return said?.signedIn ? said.limits : null;
}
export const forget = (id: string) => void claudeReads.delete(id);
export const forgetCodex = (id?: string) => void (id ? codexReads.delete(id) : codexReads.clear());

export const ROUTES: Routes = {
  'GET /api/agents/usage': async (_b, q, _r, _p, _R, am = 1) => {
    const s = source();
    s.pin(am);
    const age = Number(q?.get('age')), bg = q?.has('age') && age >= 60e3 ? age : 0;
    const [tokens, limits, codex, rest] = await Promise.all([claudeTokens(bg || undefined), claudeLimits(undefined, bg || 60e3, am), codexUsage(bg || 60e3), s.rest(am, bg, q?.get('agy') === '1')]);
    const codexRest = rest.codex as { accounts?: any[]; account?: string; deduped?: { email: string } | null } | null | undefined;
    const codexOut = codex
      ? {
          ...codex,
          ...(codexRest
            ? {
                account: codexRest.account,
                accounts: (codexRest.accounts || []).map((a) => (a.id === codexRest.account && codex.signedIn ? { ...a, signedIn: true } : a)),
                ...(codexRest.deduped ? { deduped: codexRest.deduped } : {}),
              }
            : {}),
        }
      : null;
    return { claude: { tokens, limits, ...rest.claude }, codex: codexOut, antigravity: rest.antigravity, cursor: rest.cursor, copilot: rest.copilot, grok: rest.grok };
  },
};
