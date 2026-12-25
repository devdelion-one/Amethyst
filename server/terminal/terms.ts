import crypto from 'crypto';
import * as live from '../base/live.ts';
import { createRequire } from 'module';
import type { Routes } from '../base/http.ts';
import { firstLine } from '../base/util.ts';
import { WIN } from '../base/paths.ts';
import { HttpError } from '../base/http.ts';
import { killTree } from '../base/proc.ts';
import { commandOf, locate, PROGRAMS } from './programs.ts';
import * as hooks from './hooks.ts';
import { mark, retitle, send, watchOut } from './osc.ts';
import type { ClaudeAccount } from './hooks.ts';
import type { Out, Watched } from './osc.ts';
import type { IPty } from 'node-pty';
const require = createRequire(import.meta.url);

interface Term extends Watched {
  key: string;
  program: string;
  account?: string;
  am: number;
  cwd: string;
  pending: string;
  flush: ReturnType<typeof setTimeout> | null;
  qkey: string;
  p: IPty;
  code?: number;
}

let pty: typeof import('node-pty') | null = null;
try {
  pty = require('node-pty');
} catch {}

const KEEP = 256 * 1024;
const GONE = 2 * 60e3;
const NO_PTY = 'Terminals need node-pty: run npm install in the Amethyst folder, then start Amethyst again.';

const terms = new Map<string, Term>();
const quick = new Map<string, string>();

let claudeAccount: ClaudeAccount | null = null;
let codexEnv: (() => Record<string, string>) | null = null;
function init({ dataDir, port, claudeAccount: account, codexEnv: cxEnv, hookPath }: { dataDir: string; port: number; claudeAccount?: ClaudeAccount; codexEnv?: () => Record<string, string>; hookPath: string }) {
  claudeAccount = account || null;
  codexEnv = cxEnv || null;
  hooks.init({ dataDir, port, hookPath });
}

function flush(t: Term) {
  clearTimeout(t.flush!);
  t.flush = null;
  const data = t.pending;
  t.pending = '';
  if (data) send(t, { type: 'out', data });
}

const REPORT = /^(?:\x1b\[[IO]|\x1b\[\d+;\d+R|\x1b\[[?>][\d;]*c|\x1b\[\?[\d;]+\$y)+$/;

function ended(t: Term, code: number) {
  if (t.ended) return;
  flush(t);
  clearTimeout(t.quiet!);
  if (quick.get(t.qkey) === t.id) quick.delete(t.qkey);
  if (!t.closed && !t.quick) live.set(t.id, { status: 'ended', line: code ? `exited (${code})` : 'exited' });
  t.ended = true;
  t.status = 'ended';
  t.code = code;
  send(t, { type: 'exit', code });
  t.clients.clear();
  setTimeout(() => terms.delete(t.id), GONE);
}

function kill(t: Term) {
  if (!t.ended) killTree(t.p);
}

const size = (v: string | number, d: number) => (Number.isInteger(+v) && +v >= 2 && +v <= 1000 ? +v : d);
const termOf = (id: unknown) => {
  const t = terms.get(String(id || ''));
  if (!t) throw new HttpError(404, 'that terminal has ended');
  if (t.ended) throw new HttpError(410, 'that terminal has ended');
  return t;
};

const ROUTES: Routes = {
  'GET /api/terms': async () => ({
    available: !!pty,
    why: pty ? '' : NO_PTY,
    programs: await Promise.all(Object.entries(PROGRAMS).map(async ([id, P]) => ({ id, name: P.name, installed: !!(await locate(P)) }))),
  }),
  'POST /api/term': async ({ program, cols, rows, quick: isQuick }, _q, root: string | null, pid, _R, am = 1) => {
    if (!root) throw new HttpError(400, 'a terminal opens inside a project');
    if (!pty) throw new HttpError(424, NO_PTY);
    const P = PROGRAMS[program];
    if (!P) throw new HttpError(400, 'no such program');
    const qkey = isQuick ? `${am}:${pid}:${program}` : '';
    const running = () => {
      const t = qkey && terms.get(quick.get(qkey)!);
      return t && !t.ended ? { id: t.id, name: P.name } : null;
    };
    if (running()) return running();
    const file = await locate(P);
    if (!file) throw new HttpError(424, `${P.name} is not on this PC (it isn't on the PATH)`);
    if (running()) return running();
    const id = 't' + crypto.randomBytes(5).toString('hex'), key = crypto.randomBytes(16).toString('hex');
    const acc = program === 'claude' && claudeAccount ? claudeAccount(am) : null;
    const extraEnv = program === 'codex' && codexEnv ? codexEnv() : acc?.env;
    const args = [...(P.fake ? [P.fake] : []), ...(P.args || []), ...(P.hooks ? hooks.hookArgs(acc, root) : [])];
    const [f, a] = commandOf(file, args);
    let p: IPty;
    try {
      p = pty.spawn(f, a, {
        name: 'xterm-256color',
        cols: size(cols, 100),
        rows: size(rows, 30),
        cwd: root,
        env: { ...P.env, ...process.env, ...extraEnv, TERM: 'xterm-256color', COLORTERM: 'truecolor', MIND_TERM_ID: id, MIND_TERM_KEY: key, MIND_TERM_URL: hooks.hookAddress() },
      });
    } catch (e) {
      throw new HttpError(500, `${P.name} could not start: ${(e as Error).message}`);
    }
    const t: Term = { id, key, program, account: acc?.id, am, P, cwd: root, out: '', pending: '', flush: null, clients: new Set(), status: 'starting', lastIn: 0, quiet: null, marks: false, tui: false, stopped: false, ended: false, closed: false, osc: '', osc7501: '', prompt: '', quick: !!qkey, qkey, p };
    terms.set(id, t);
    if (qkey) quick.set(qkey, id);
    else live.set(id, { kind: 'term', program, cwd: root, pid, status: 'starting' });
    t.p.onData((d) => {
      t.out += d;
      if (t.out.length > KEEP * 1.25) {
        const s = t.out.slice(-KEEP), nl = s.indexOf('\n');
        t.out = nl >= 0 && nl < 4096 ? s.slice(nl + 1) : s;
      }
      t.pending += d;
      t.flush ||= setTimeout(() => flush(t), 8);
      watchOut(t, d);
    });
    t.p.onExit(({ exitCode }) => ended(t, exitCode));
    return { id, name: P.name };
  },
  'POST /api/term/send': async ({ id, data, cols, rows, redraw }) => {
    const t = termOf(id);
    if (typeof data === 'string' && data) {
      t.p.write(data.slice(0, 1e6));
      if (!REPORT.test(data)) {
        t.lastIn = Date.now();
        if (t.status === 'running' && data.includes('\x03')) t.stopped = true;
        if (t.marks && !t.tui && t.status === 'working') {
          t.tui = true;
          clearTimeout(t.quiet!);
          mark(t, 'idle', '');
        } else if (t.status === 'asks') mark(t, 'working', '');
      }
    }
    if (cols != null || rows != null) {
      const c = size(cols, t.p.cols), r = size(rows, t.p.rows);
      if (c !== t.p.cols || r !== t.p.rows) t.p.resize(c, r);
      else if (redraw && r > 2) {
        t.p.resize(c, r - 1);
        setTimeout(() => !t.ended && t.p.resize(c, r), 40);
      }
    }
    return { ok: true };
  },
  'DELETE /api/term': async (_b, q) => {
    const t = terms.get(String(q!.get('id') || ''));
    if (t) {
      t.closed = true;
      if (quick.get(t.qkey) === t.id) quick.delete(t.qkey);
      kill(t);
    }
    live.drop(String(q!.get('id') || ''));
    return { ok: true };
  },
  'POST /api/term/hook': async ({ id, key, event, prompt, message, type, text }) => {
    const t = terms.get(String(id || ''));
    const k = Buffer.from(String(key || '')), want = Buffer.from(t?.key || '');
    if (!t || k.length !== want.length || !crypto.timingSafeEqual(k, want)) throw new HttpError(403, 'no such terminal');
    if (event === 'working') {
      if (!t.prompt && prompt) {
        t.prompt = firstLine(prompt, 80);
        retitle(t);
      }
      mark(t, 'working', firstLine(prompt));
    } else if (event === 'asks') {
      if (type === 'idle_prompt' || /waiting for your input/i.test(message || '')) return { ok: true };
      mark(t, 'asks', firstLine(message) || 'needs you');
    } else if (event === 'done') mark(t, 'done', live.lastLine(text) || 'finished');
    return { ok: true };
  },
};

function follow(id: string, out: Out) {
  const t = terms.get(id);
  if (!t) return void out({ type: 'exit', gone: true });
  flush(t);
  if (t.out) out({ type: 'out', data: t.out });
  out({ type: 'status', status: t.status });
  if (t.ended) return void out({ type: 'exit', code: t.code });
  t.clients.add(out);
  return () => t.clients.delete(out);
}

function stopAll() {
  if (WIN) return [...terms.values()].filter((t) => !t.ended).map((t) => t.p.pid);
  for (const t of terms.values()) kill(t);
  return [];
}

const claudeOff = (account?: string, am = 1) => [...terms.values()].filter((t) => t.program === 'claude' && !t.ended && t.account && t.account !== account && (t.am || 1) === am).length;

const claudeOn = (account: string) => [...terms.values()].filter((t) => t.program === 'claude' && !t.ended && t.account === account).length;

export { init, ROUTES, follow, stopAll, claudeOff, claudeOn };