import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as agents from '../agents.ts';
import { keepGenerated } from '../images.ts';
import { codexDir } from '../../base/agentdirs.ts';
import { agyHome } from '../../base/agystore.ts';
import { OUT_MAX } from '../../../public/base/text.ts';
import { cliTokens } from './workers.ts';
import type { Chat } from '../agents.ts';

type U = Record<string, any>;
type Kind = 'codex' | 'agy';
interface Run {
  id: string;
  chat: string;
  kind: Kind;
  prompt: string;
  model: string;
  bg: boolean;
  start: number;
  home: string;
  file: string | null;
  pos: number;
  rest: string;
  said: string;
  done: boolean;
  ended: boolean;
  steps: number;
  open: { id: string; kind: string; title: string; rawInput?: U; locations?: U[] }[];
  pics: Set<string>;
  images: string[];
  timer: ReturnType<typeof setInterval> | null;
}

const EVERY = 1000;
const EARLY = 3000;
const LOOSE = 15000;
const TOP_MAX = 64 * 1024 * 1024;
const CODEX = /(?:^|[;&|(]\s*|\n\s*)(?:[^\s;&|"']*[\\/])?codex(?:\.cmd|\.exe|\.ps1)?["']?\s+(?:-[^\s;&|]*\s+(?:[^-\s;&|][^\s;&|]*\s+)?)*exec(?=\s|$)/i;
const AGY = /(?:^|[;&|(]\s*|\n\s*)(?:[^\s;&|"']*[\\/])?agy(?:\.cmd|\.exe|\.ps1)?["']?(?=\s)/i;
const CODEX_VAL = new Set(['-m', '--model', '-c', '--config', '-C', '--cd', '-s', '--sandbox', '-i', '--image', '-p', '--profile', '-o', '--output-last-message', '--output-schema', '--color', '--add-dir', '--enable', '--disable', '--local-provider']);
const AGY_VAL = new Set(['--model', '-m', '--effort', '--mode', '--cwd', '-C', '--add-dir', '--output-format', '--session', '-r', '--resume']);
const REDIRECT = /^\d*(?:>>?|<)&?\d*$/;
const IMG = /\.(png|jpe?g|gif|webp)$/i;
const REQUEST = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/;

const runs = new Map<string, Run>();
const claimed = new Set<string>();

const text = (t: string) => [{ type: 'content', content: { type: 'text', text: t.slice(0, OUT_MAX) } }];
const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
const str = (x: unknown) => (typeof x === 'string' ? x : '');
const commandOf = (u: U) => {
  const c = u?.rawInput?.command;
  return typeof c === 'string' ? c : Array.isArray(c) ? c.map(String).join(' ') : '';
};
const outOf = (u: U) => (Array.isArray(u.content) ? u.content : []).map((c: any) => (c.type === 'content' && c.content?.type === 'text' ? c.content.text : '')).join('\n').trim() || str(u._meta?.liveOutput?.data).trim() || str(u._meta?.terminal_output?.data).trim();
const filePath = (p: string) => (/^file:/.test(p) ? fileURLToPath(p) : p);

function readIn(dirs: string[], name: string) {
  for (const d of dirs) {
    try {
      return fs.readFileSync(path.resolve(d, name), 'utf8');
    } catch {}
  }
  return '';
}

export function headlessRun(command: string, cwd: string) {
  const m = CODEX.exec(command) || AGY.exec(command);
  if (!m) return null;
  const kind: Kind = /codex/i.test(m[0]) ? 'codex' : 'agy';
  const toks = cliTokens(command.slice(m.index + m[0].length));
  const vals = kind === 'codex' ? CODEX_VAL : AGY_VAL;
  const pos: string[] = [];
  let model = '', dir = '', stdin = '', print = false;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (REDIRECT.test(t)) {
      const target = /&\d*$/.test(t) ? '' : toks[++i] || '';
      if (/^\d*<$/.test(t)) stdin = target;
      continue;
    }
    if (/^\d*>/.test(t)) continue;
    if (t === '--') {
      pos.push(...toks.slice(i + 1).filter((x) => !REDIRECT.test(x)));
      break;
    }
    if (t.startsWith('-') && t !== '-') {
      const eq = t.indexOf('='), key = eq >= 0 ? t.slice(0, eq) : t;
      const val = eq >= 0 ? t.slice(eq + 1) : vals.has(key) ? toks[++i] || '' : '';
      if (key === '-m' || key === '--model') model = val;
      else if (key === '-C' || key === '--cd' || key === '--cwd') dir = val;
      if (kind === 'agy' && (key === '-p' || key === '--print' || key === '--prompt')) {
        print = true;
        if (eq >= 0 && val) pos.push(val);
      }
      continue;
    }
    if (kind === 'codex' && IMG.test(t) && /^(-i|--image)$/.test(toks[i - 2] || '')) continue;
    pos.push(t);
  }
  if (kind === 'agy' && !print) return null;
  const cd = /^\s*cd\s+(?:\/d\s+)?(?:"([^"]+)"|'([^']+)'|([^\s;&]+))/i.exec(command);
  const here = cd ? path.resolve(cwd, (cd[1] || cd[2] || cd[3]).replace(/^\/([a-z])\//i, '$1:/')) : cwd;
  const dirs = [...new Set([dir && path.resolve(here, dir), here, cwd].filter(Boolean))];
  const said = pos.filter((x) => x !== '-').join(' ').trim();
  const prompt = said || (stdin ? readIn(dirs, stdin).trim() : '');
  return { kind, prompt, model };
}

const nameOf = (kind: Kind) => (kind === 'codex' ? 'Codex' : 'Antigravity');
const subMeta = (r: Run, more: U = {}) => Object.fromEntries(Object.entries({ agent: true, name: nameOf(r.kind), type: r.kind, prompt: r.prompt || undefined, model: r.model || undefined, bg: r.bg || undefined, images: r.images.length ? [...r.images] : undefined, ...more }).filter(([, v]) => v !== undefined && v !== ''));
const parentOf = (r: Run) => agents.chatFor(r.chat, false);
function put(r: Run, u: U) {
  const c = parentOf(r);
  if (c && !c.ended) agents.emitSub(c, u);
}
const head = (r: Run, more: U = {}) => put(r, { sessionUpdate: 'tool_call_update', toolCallId: r.id, _meta: { sub: subMeta(r, more) } });
function step(r: Run, sid: string, u: U, first: boolean) {
  put(r, { sessionUpdate: first ? 'tool_call' : 'tool_call_update', toolCallId: `${r.id}:${sid}`, ...u, _meta: { sub: { parent: r.id } } });
}
function done(r: Run, sid: string, u: U) {
  step(r, sid, { status: 'completed', ...u }, true);
}
function picture(r: Run, from: string, id: string) {
  const rel = keepGenerated(r.home, from, id, r.kind);
  if (rel && !r.images.includes(rel)) r.images.push(rel);
  return rel;
}

function codexItem(r: Run, it: U) {
  const t = str(it.type), id = str(it.id) || `s${++r.steps}`;
  if (t === 'UserMessage') {
    const said = (Array.isArray(it.content) ? it.content : []).filter((x: U) => x.type === 'text').map((x: U) => str(x.text)).join('\n').trim();
    if (said && said !== r.prompt) ((r.prompt = said), head(r));
    return;
  }
  if (t === 'AgentMessage') {
    const said = (Array.isArray(it.content) ? it.content : []).map((x: U) => str(x.text)).join('').trim();
    if (said) r.said = said;
    return;
  }
  if (t === 'Reasoning') {
    const th = (Array.isArray(it.summary_text) ? it.summary_text : []).map(String).join('\n').trim();
    if (th) step(r, id, { kind: 'think', title: 'thinking…', status: 'completed', _meta: { sub: { parent: r.id, thought: th } } }, true);
    return;
  }
  const bad = it.status === 'failed' || it.status === 'declined' || !!it.failure;
  const status = bad ? 'failed' : 'completed';
  if (t === 'CommandExecution') {
    const cmd = str(it.parsed_cmd?.[0]?.cmd) || (Array.isArray(it.command) ? String(it.command.at(-1) || '') : str(it.command));
    const out = str(it.aggregated_output);
    return done(r, id, { kind: 'execute', title: cmd, status: Number(it.exit_code) > 0 ? 'failed' : status, rawInput: { command: cmd }, ...(out ? { content: text(out) } : {}) });
  }
  if (t === 'ImageView') return done(r, id, { kind: 'read', title: 'View an image', locations: [{ path: filePath(str(it.path)) }] });
  if (t === 'FileChange') {
    const files = Object.keys(it.changes || {});
    return done(r, id, { kind: 'edit', title: files.join(', ') || 'Change files', status, locations: files.map((p) => ({ path: p })) });
  }
  if (t === 'McpToolCall') return done(r, id, { kind: 'other', title: str(it.arguments?.title) || `${str(it.server)} ${str(it.tool)}`.trim(), status, rawInput: it.arguments || {} });
  if (t === 'Extension' && it.kind === 'image_gen.generation') {
    const rel = bad ? null : picture(r, str(it.savedPath), id);
    if (rel) head(r);
    return done(r, id, { kind: 'other', title: 'Generate an image', status, ...(it.revisedPrompt ? { rawInput: { prompt: it.revisedPrompt } } : {}), ...(rel ? { locations: [{ path: rel }] } : {}) });
  }
  if (t === 'Extension' && it.kind === 'web.search') return done(r, id, { kind: 'fetch', title: str(it.query) || 'Search the web', status });
}

function codexLine(r: Run, e: U) {
  const p = e.payload || {};
  if (e.type === 'turn_context' && p.model && !r.model) return void ((r.model = p.model), head(r));
  if (e.type !== 'event_msg') return;
  if (p.type === 'item_completed') return codexItem(r, p.item || {});
  if (p.type === 'token_count') {
    const used = p.info?.last_token_usage?.input_tokens, size = p.info?.model_context_window;
    if (typeof used === 'number' && used > 0) head(r, { usage: { used, size: typeof size === 'number' ? size : 0 } });
    return;
  }
  if (p.type === 'task_complete') {
    if (p.last_agent_message) r.said = String(p.last_agent_message);
    r.done = true;
  }
}

function agyArgs(a: U) {
  const o: U = {};
  for (const [k, v] of Object.entries(a || {})) {
    try {
      o[k] = typeof v === 'string' ? JSON.parse(v) : v;
    } catch {
      o[k] = v;
    }
  }
  return o;
}
function agyTool(t: U) {
  const name = str(t.name), a = agyArgs(t.args);
  const where = str(a.AbsolutePath) || str(a.TargetFile) || str(a.Path);
  if (name === 'run_command') return { kind: 'execute', title: str(a.CommandLine), rawInput: { command: str(a.CommandLine) } };
  if (name === 'generate_image') return { kind: 'other', title: 'Generate an image', rawInput: { prompt: str(a.Prompt) || str(a.prompt) } };
  if (/^(view_file|read_file|list_dir)$/.test(name)) return { kind: 'read', title: where || name, ...(where ? { locations: [{ path: where }] } : {}) };
  if (/^(write_to_file|replace_file_content|multi_replace_file_content|edit_file|write_file)$/.test(name)) return { kind: 'edit', title: where || name, ...(where ? { locations: [{ path: where }] } : {}) };
  return { kind: 'other', title: str(a.toolSummary) || name.replace(/_/g, ' '), rawInput: a };
}
function agyPics(r: Run) {
  const dir = path.dirname(path.dirname(path.dirname(r.file!)));
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir).filter((n) => !n.startsWith('.') && IMG.test(n));
  } catch {}
  let got = false;
  for (const n of names) {
    if (r.pics.has(n)) continue;
    r.pics.add(n);
    got = !!picture(r, path.join(dir, n), `${path.basename(dir).slice(0, 8)}-${n.replace(/\.[^.]+$/, '')}`) || got;
  }
  if (got) head(r);
}
function agyLine(r: Run, e: U) {
  if (e.type === 'USER_INPUT') {
    const m = REQUEST.exec(str(e.content)), said = m ? m[1].trim() : '';
    if (said && said !== r.prompt) ((r.prompt = said), head(r));
    return;
  }
  if (e.source === 'SYSTEM') return;
  if (e.type === 'PLANNER_RESPONSE') {
    if (e.model && !r.model) ((r.model = str(e.model)), head(r));
    const used = Number(e.input_tokens || 0) + Number(e.cache_read_tokens || 0);
    if (used > 0) head(r, { usage: { used, size: 0 } });
    if (str(e.thinking).trim()) step(r, `t${e.step_index}`, { kind: 'think', title: 'thinking…', status: 'completed', _meta: { sub: { parent: r.id, thought: str(e.thinking) } } }, true);
    if (str(e.content).trim()) r.said = str(e.content).trim();
    (Array.isArray(e.tool_calls) ? e.tool_calls : []).forEach((t: U, n: number) => {
      const s = agyTool(t), id = `${e.step_index}-${n}`;
      r.open.push({ id, ...s });
      step(r, id, { ...s, status: 'in_progress' }, true);
    });
    return;
  }
  const s = r.open.shift();
  if (!s) return;
  const out = str(e.content).replace(/\r\n/g, '\n').trim();
  const bad = e.status === 'ERROR' || Number(e.exit_code) > 0;
  step(r, s.id, { status: bad ? 'failed' : 'completed', ...(out ? { content: text(out) } : {}) }, false);
  if (s.title === 'Generate an image') agyPics(r);
}

function lines(r: Run) {
  if (!r.file) return;
  let fd: number | null = null;
  try {
    const size = fs.statSync(r.file).size;
    if (size <= r.pos) return;
    fd = fs.openSync(r.file, 'r');
    const buf = Buffer.alloc(size - r.pos);
    fs.readSync(fd, buf, 0, buf.length, r.pos);
    r.pos = size;
    const all = (r.rest + buf.toString('utf8')).split('\n');
    r.rest = all.pop() || '';
    for (const l of all) {
      let e: U | null = null;
      try {
        e = JSON.parse(l);
      } catch {}
      if (e) (r.kind === 'codex' ? codexLine : agyLine)(r, e);
    }
  } catch {
  } finally {
    if (fd != null) fs.closeSync(fd);
  }
}

const birth = (file: string) => {
  try {
    const st = fs.statSync(file);
    return st.birthtimeMs || st.mtimeMs;
  } catch {
    return 0;
  }
};
const bornAfter = (file: string, at: number) => {
  try {
    const st = fs.statSync(file);
    return (st.birthtimeMs || st.mtimeMs) >= at - EARLY;
  } catch {
    return false;
  }
};
function headOf(file: string) {
  try {
    return fs.statSync(file).size > TOP_MAX ? '' : fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}
function codexFiles(r: Run) {
  const out: string[] = [];
  for (const at of new Set([r.start - EARLY, Date.now()].map((t) => new Date(t).toDateString()))) {
    const d = new Date(at), dir = path.join(codexDir(), 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
    try {
      for (const f of fs.readdirSync(dir)) if (f.endsWith('.jsonl')) out.push(path.join(dir, f));
    } catch {}
  }
  return out;
}
function agyFiles() {
  const root = path.join(agyHome(), 'brain');
  try {
    return fs.readdirSync(root).map((d) => path.join(root, d, '.system_generated', 'logs', 'transcript.jsonl'));
  } catch {
    return [];
  }
}
const known = new Map<string, string | null>();
function promptOf(kind: Kind, file: string) {
  if (known.has(file)) return known.get(file)!;
  const said = promptIn(kind, headOf(file));
  if (said) known.set(file, said);
  return said;
}
function promptIn(kind: Kind, top: string) {
  if (kind === 'codex') {
    if (!top) return '';
    if (!/"originator":"codex_exec"/.test(top.slice(0, top.indexOf('\n') >>> 0))) return null;
    for (const l of top.split('\n')) {
      if (!l.includes('"item_completed"') || !l.includes('"UserMessage"')) continue;
      try {
        const it = JSON.parse(l).payload?.item;
        return (it?.content || []).filter((x: U) => x.type === 'text').map((x: U) => str(x.text)).join('\n');
      } catch {}
    }
    return '';
  }
  try {
    const m = REQUEST.exec(str(JSON.parse(top.slice(0, top.indexOf('\n') >>> 0)).content));
    return m ? m[1] : '';
  } catch {
    return '';
  }
}
function find(r: Run) {
  const mine = flat(r.prompt);
  const all = (r.kind === 'codex' ? codexFiles(r) : agyFiles()).filter((f) => !claimed.has(f) && bornAfter(f, r.start));
  const seen = all.map((f) => ({ f, said: promptOf(r.kind, f) })).filter((x): x is { f: string; said: string } => !!x.said);
  const same = mine ? seen.find((x) => flat(x.said) === mine || flat(x.said).startsWith(mine.slice(0, 200))) : null;
  const hit = same || (!mine || Date.now() - r.start > LOOSE ? seen.sort((a, b) => birth(a.f) - birth(b.f))[0] : null);
  if (!hit) return;
  claimed.add(hit.f);
  r.file = hit.f;
}

function poll(r: Run) {
  if (r.ended) return;
  if (!r.file) find(r);
  lines(r);
  if (!r.done) return;
  const sub = end(r, 'done');
  if (sub) head(r, sub);
}

function end(r: Run, how: 'done' | 'failed' | 'stopped', u?: U) {
  if (r.ended) return null;
  r.ended = true;
  if (!r.file) find(r);
  lines(r);
  clearInterval(r.timer!);
  for (const s of r.open.splice(0)) step(r, s.id, { status: how === 'done' ? 'completed' : 'failed' }, false);
  const out = u ? outOf(u) : '';
  if (!r.file && out) done(r, 'out', { kind: 'execute', title: 'output', content: text(out) });
  return subMeta(r, { end: how, result: r.said || (!r.file || how === 'failed' ? out : '') });
}

function over(u: U, bg: boolean) {
  const m = u._meta || {};
  const exit = m.terminal_exit?.exit_code ?? m.liveOutput?.exit;
  if (u.status === 'failed') return 'failed';
  if (bg ? !(m.terminal_exit || m.liveOutput?.done) : u.status !== 'completed') return null;
  return Number(exit) > 0 ? 'failed' : 'done';
}

function mark(c: Chat, u: any) {
  if (!u || !/^tool_call/.test(u.sessionUpdate || '') || !u.toolCallId || u._meta?.sub) return u;
  let r = runs.get(u.toolCallId);
  if (!r) {
    const cmd = commandOf(u);
    const hit = cmd ? headlessRun(cmd, c.cwd) : null;
    if (!hit) return u;
    r = { id: u.toolCallId, chat: c.id, kind: hit.kind, prompt: hit.prompt, model: hit.model, bg: false, start: Date.now(), home: c.wt?.root || c.cwd, file: null, pos: 0, rest: '', said: '', done: false, ended: false, steps: 0, open: [], pics: new Set(), images: [], timer: null };
    runs.set(r.id, r);
    const run = r;
    r.timer = setInterval(() => poll(run), EVERY);
  }
  if (u.rawInput?.run_in_background === true || u._meta?.liveOutput?.bg) r.bg = true;
  const how = over(u, r.bg);
  return { ...u, _meta: { ...u._meta, sub: (how && end(r, how, u)) || subMeta(r) } };
}

function seen(c: Chat, ev: any) {
  if (ev.type !== 'end' && ev.type !== 'cancel') return;
  for (const r of [...runs.values()]) {
    if (r.chat !== c.id || (ev.type === 'cancel' && r.bg)) continue;
    const sub = end(r, 'stopped');
    if (sub) head(r, sub);
    if (ev.type === 'end') runs.delete(r.id);
  }
}

export function init() {
  agents.onUpdate(mark);
  agents.onEvent(seen);
}
