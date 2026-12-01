import * as live from '../base/live.ts';
import { firstLine, TAIL } from '../base/util.ts';
import type { Program } from './programs.ts';

export type TermEv = Record<string, unknown>;
export type Out = (ev: TermEv) => void;
export interface Watched {
  id: string;
  P: Program;
  out: string;
  clients: Set<Out>;
  status: string;
  lastIn: number;
  quiet: ReturnType<typeof setTimeout> | null;
  marks: boolean;
  tui: boolean;
  stopped: boolean;
  ended: boolean;
  closed: boolean;
  osc: string;
  osc7501: string;
  prompt: string;
  quick: boolean;
}

const QUIET = 3000;
const ECHO = 400;

const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-B]|\x1b[@-_]|[\x00-\x08\x0b-\x1f\x7f]/g;
const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const OSC_TITLE = /\x1b\][02];([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
const OSC_MARK = /\x1b\]133;([A-D])(?:;(-?\d+))?(?:\x07|\x1b\\)/g;
const OSC_STATUS = /\x1b\]7501;([^\x07\x1b]*)(?:\x07|\x1b\\)/g;

export const send = (t: Watched, ev: TermEv) => t.clients.forEach((out) => out(ev));

function decodeOscText(s: string) {
  if (!/^[A-Za-z0-9+/=_-]+$/.test(s)) return null;
  try {
    const text = Buffer.from(s, 'base64').toString('utf8');
    return /[\x00-\x1f\x7f]/.test(text) ? null : text.trim();
  } catch {
    return null;
  }
}
export function parseOscStatus(raw: string) {
  const fields: Record<string, string> = {};
  for (const part of raw.split(':')) {
    const eq = part.indexOf('=');
    if (eq > 0) fields[part.slice(0, eq)] = part.slice(eq + 1);
  }
  const state = fields.state;
  if (!state || !/^(idle|working|done|blocked|error|failed|clear)$/.test(state)) return null;
  const msg = fields.msg ? decodeOscText(fields.msg) : '';
  const title = fields.title ? decodeOscText(fields.title) : '';
  if (msg === null || title === null) return null;
  const progress = fields.progress && /^(100|[1-9]?\d)$/.test(fields.progress) ? Number(fields.progress) : null;
  return { state, kind: fields.kind || '', msg, title, progress };
}
function applyOscStatus(t: Watched, body: string) {
  const p = parseOscStatus(body);
  if (!p) return false;
  t.marks = true;
  clearTimeout(t.quiet!);
  const detail = firstLine(p.msg || p.title);
  if (p.state === 'working') mark(t, 'working', detail || (p.progress != null ? `${p.progress}%` : ''));
  else if (p.state === 'blocked') {
    const fallback = p.kind === 'permission' ? 'needs permission' : p.kind === 'question' ? 'has a question' : p.kind === 'auth' ? 'needs sign-in' : 'needs you';
    mark(t, 'asks', detail || fallback);
  } else if (p.state === 'done') mark(t, 'done', detail || 'finished');
  else if (p.state === 'error' || p.state === 'failed') mark(t, 'done', detail || 'failed');
  else if ((p.state === 'idle' || p.state === 'clear') && t.status !== 'done') mark(t, 'idle', '');
  return true;
}
function lastOut(out: string) {
  const lines = out.slice(-TAIL).split('\n').map((l) => l.split('\r').filter((p) => p.replace(ANSI, '').trim()).pop()?.replace(ANSI, '').trim() || '').filter(Boolean);
  const pick = lines.length > 1 && /[>$#%]$/.test(lines.at(-1)!) ? lines.at(-2) : lines.at(-1);
  return (pick || '').slice(0, 140);
}
function cleanTitle(s: string) {
  const t = String(s).replace(/^[^\p{L}\p{N}]+/u, '').trim().slice(0, 80);
  return /^(claude( code)?|codex|gemini|agy|antigravity|grok|(windows )?powershell|pwsh|cmd|command prompt|bash|zsh|sh)$/i.test(t) || /\.exe$/i.test(t) || /^[a-z]:\\/i.test(t) ? '' : t;
}

export function mark(t: Watched, status: string, line?: string | null) {
  if (t.ended || t.closed) return;
  t.status = status;
  if (!t.quick) live.set(t.id, { status, ...(line != null ? { line } : {}) });
  send(t, { type: 'status', status });
}
export const retitle = (t: Watched) => !t.ended && !t.closed && !t.quick && live.set(t.id, { title: t.osc || t.prompt || '' });

export function watchOut(t: Watched, d: string) {
  let m: RegExpExecArray | null, title: string | null = null;
  OSC_TITLE.lastIndex = 0;
  while ((m = OSC_TITLE.exec(d))) title = m[1];
  if (title != null && cleanTitle(title) !== t.osc) {
    t.osc = cleanTitle(title);
    retitle(t);
  }
  if (t.status === 'starting') mark(t, 'idle', 'ready');
  if (t.P.hooks || t.ended) return;
  const chunk = t.osc7501 + d;
  const start = chunk.lastIndexOf('\x1b]7501;');
  const tail = start >= 0 ? chunk.slice(start + 7) : '';
  if (start >= 0 && !tail.includes('\x07') && !tail.includes('\x1b\\')) t.osc7501 = chunk.slice(start, start + 4096);
  else t.osc7501 = '';
  OSC_STATUS.lastIndex = 0;
  while ((m = OSC_STATUS.exec(chunk))) applyOscStatus(t, m[1]);
  OSC_MARK.lastIndex = 0;
  while ((m = OSC_MARK.exec(d))) {
    t.marks = true;
    clearTimeout(t.quiet!);
    if (m[1] === 'C') {
      t.tui = m[2] === '1';
      t.stopped = false;
      mark(t, t.tui ? 'idle' : 'running', '');
    } else if (m[1] === 'D' && t.tui) {
      t.tui = false;
      if (t.status === 'working') mark(t, 'idle', '');
    } else if (m[1] === 'D' && t.status === 'running' && t.stopped) mark(t, 'idle', '');
    else if (m[1] === 'D' && (t.status === 'running' || t.status === 'working')) mark(t, 'done', m[2] && m[2] !== '0' ? `exit ${m[2]}` : lastOut(t.out) || 'finished');
  }
  if (t.marks && !t.tui) return;
  const now = Date.now();
  if (!t.lastIn || now - t.lastIn < ECHO) return;
  if ((!t.P.shell || t.tui) && d.replace(OSC, '').includes('\x07')) return mark(t, 'asks', 'rang the bell');
  if (t.status !== 'working' && t.status !== 'asks') mark(t, 'working', '');
  clearTimeout(t.quiet!);
  t.quiet = setTimeout(() => t.status === 'working' && mark(t, 'done', (t.P.shell && !t.tui && lastOut(t.out)) || 'finished'), QUIET);
}
