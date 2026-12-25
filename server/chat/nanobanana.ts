import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import fs from 'fs';
import path from 'path';
import { agyHome } from '../base/agystore.ts';
import { WIN } from '../base/paths.ts';
import { killTree } from '../base/proc.ts';
import { imageFile, keepGenerated } from './images.ts';
import type { Chat, Core, Queued } from './chat.ts';

export const NANO_MODEL = 'nano-banana-3';
export const NANO_ASPECT = 'aspect_ratio';
export const NANO_AGENTS = new Set(['antigravity', 'claude', 'codex']);
export const DEFAULT_ASPECT = '16:9';

export const NANO_MODEL_OPTION = {
  value: NANO_MODEL,
  name: 'Nano Banana 3',
  description: 'Generates or edits images inline',
  group: 'Image Generation',
};

export const ASPECT_OPTIONS = [
  { value: '16:9', name: '16:9', description: 'Widescreen landscape' },
  { value: '1:1', name: '1:1', description: 'Square' },
  { value: '9:16', name: '9:16', description: 'Vertical portrait' },
  { value: '4:3', name: '4:3', description: 'Classic landscape' },
  { value: '3:4', name: '3:4', description: 'Classic portrait' },
];

const ASPECT_VALUES = new Set(ASPECT_OPTIONS.map((o) => o.value));
const IMG_PATH = /(?:[A-Za-z]:[\\/]|\/)[^\s"'`<>|)\]]+\.(?:png|jpe?g|webp|gif)\b/gi;
const IMG_EXT = /\.(?:png|jpe?g|webp|gif)$/i;

const nanoProcs = new WeakMap<Chat, { proc: ChildProcessWithoutNullStreams; cancelled: boolean }>();

export function aspectConfig(value = DEFAULT_ASPECT) {
  const cur = ASPECT_VALUES.has(value) ? value : DEFAULT_ASPECT;
  return { id: NANO_ASPECT, name: 'Aspect', category: NANO_ASPECT, currentValue: cur, options: ASPECT_OPTIONS };
}

export function withNanoOptions(c: Chat, list: any[]): any[] {
  if (!Array.isArray(list) || !NANO_AGENTS.has(c.agent)) return list;
  const hasModel = list.some((o) => o && (o.id === 'model' || o.category === 'model') && Array.isArray(o.options));
  if (!hasModel) return list;
  const out: any[] = [];
  let addedAspect = false;
  for (const o of list) {
    if (!o) continue;
    if (o.id === NANO_ASPECT || o.category === NANO_ASPECT) continue;
    if (o.id === 'model' || o.category === 'model') {
      const opts = o.options.some((x: any) => x?.value === NANO_MODEL) ? o.options : [...o.options, NANO_MODEL_OPTION];
      out.push({ ...o, options: opts, ...(c.nanoMode ? { currentValue: NANO_MODEL } : {}) });
      if (c.nanoMode && !list.some((x) => x && (x.category === 'thought_level' || x.id === 'thought_level' || x.id === 'reasoning_effort'))) {
        out.push(aspectConfig(c.nanoAspect || DEFAULT_ASPECT));
        addedAspect = true;
      }
      continue;
    }
    if (c.nanoMode && (o.category === 'thought_level' || o.id === 'thought_level' || o.id === 'reasoning_effort')) {
      if (!addedAspect) {
        out.push(aspectConfig(c.nanoAspect || DEFAULT_ASPECT));
        addedAspect = true;
      }
      continue;
    }
    out.push(o);
  }
  return out;
}

export function handleNanoOption(c: Chat, config: { id?: string; value?: unknown }, k: Core): Promise<void> | undefined {
  if (!NANO_AGENTS.has(c.agent)) return undefined;
  const id = String(config?.id || '');
  const value = String(config?.value || '');
  if (id === NANO_ASPECT) {
    c.nanoAspect = ASPECT_VALUES.has(value) ? value : DEFAULT_ASPECT;
    c.saved();
    const cur = k.setNow(c).configs;
    if (cur) k.emit(c, { type: 'update', update: { sessionUpdate: 'config_option_update', configOptions: k.optionsOf(c, cur) } });
    return Promise.resolve();
  }
  const isModel = id === 'model' || id === 'codex:model';
  if (isModel && value === NANO_MODEL) {
    c.nanoMode = true;
    c.nanoAspect ||= DEFAULT_ASPECT;
    c.saved();
    const cur = k.setNow(c).configs;
    if (cur) k.emit(c, { type: 'update', update: { sessionUpdate: 'config_option_update', configOptions: k.optionsOf(c, cur) } });
    return Promise.resolve();
  }
  if (isModel && c.nanoMode && value !== NANO_MODEL) {
    c.nanoMode = false;
    c.saved();
    return undefined;
  }
  return undefined;
}

export function cancelNano(c: Chat): boolean {
  const running = nanoProcs.get(c);
  if (!running) return false;
  running.cancelled = true;
  killTree(running.proc);
  return true;
}

function normalizePath(p: string) {
  if (!WIN) return p;
  return p.replace(/^\/([A-Za-z]):\//, '$1:\\').replace(/\//g, '\\');
}

function collectPaths(text: string, found: Set<string>) {
  for (const m of text.matchAll(IMG_PATH)) {
    const p = normalizePath(m[0].replace(/[.,;:]+$/, ''));
    if (fs.existsSync(p)) found.add(p);
  }
}

function scanConvBrain(convId: string, since: number, found: Set<string>) {
  if (!convId) return;
  const dir = path.join(agyHome(), 'brain', convId);
  try {
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith('.') || !IMG_EXT.test(name)) continue;
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      if (st.mtimeMs >= since - 2000) found.add(full);
    }
  } catch {}
}

function buildDirective(c: Chat, msg: Queued, k: Core) {
  const aspect = c.nanoAspect || DEFAULT_ASPECT;
  const refs = msg.images
    .map((im) => imageFile(k.home(c), im.path))
    .filter((p) => fs.existsSync(p));
  const lines = [
    'Use the built-in image-generator subagent (powered by Nano Banana) immediately to fulfill the request below.',
    `Requested aspect ratio: ${aspect}.`,
    ...(refs.length ? [`Reference/input image(s) to edit or use: ${refs.join(', ')}`] : []),
    'Do not modify any project files. After image-generator finishes, reply with the exact saved image file path(s) and nothing else.',
    '',
    'User request:',
    msg.text.trim() || 'Generate an image based on the attached reference image.',
  ];
  return lines.join('\n');
}

export async function runNanoTurn(c: Chat, msg: Queued, k: Core, cmd: string, env: NodeJS.ProcessEnv): Promise<void> {
  const toolId = `nano-${++c.nextId}`;
  const aspect = c.nanoAspect || DEFAULT_ASPECT;
  const startedAt = Date.now();
  k.emit(c, {
    type: 'update',
    update: {
      sessionUpdate: 'tool_call',
      toolCallId: toolId,
      kind: 'other',
      title: `Nano Banana 3 (${aspect})`,
      status: 'in_progress',
      rawInput: { prompt: msg.text, aspectRatio: aspect },
    },
  });

  const directive = buildDirective(c, msg, k);
  const args = ['-p', directive, '--output-format', 'stream-json', '--dangerously-skip-permissions'];
  const proc = spawn(cmd, args, { cwd: k.home(c), env, windowsHide: true, stdio: 'pipe' });
  const state = { proc, cancelled: false };
  nanoProcs.set(c, state);

  const found = new Set<string>();
  const convIds = new Set<string>();
  let stdoutBuf = '';
  let lastText = '';
  let stderr = '';

  const inspectJson = (line: string) => {
    collectPaths(line, found);
    try {
      const obj = JSON.parse(line);
      const cid = obj?.conversationId || obj?.conversation_id || obj?.sessionId || obj?.session_id;
      if (typeof cid === 'string' && cid) convIds.add(cid);
      const txt =
        (typeof obj?.result === 'string' && obj.result) ||
        (typeof obj?.text === 'string' && obj.text) ||
        (typeof obj?.message?.content === 'string' && obj.message.content) ||
        '';
      if (txt) {
        lastText = txt;
        collectPaths(txt, found);
      }
    } catch {}
  };

  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (d: string) => {
    stdoutBuf += d;
    for (let i; (i = stdoutBuf.indexOf('\n')) >= 0; ) {
      const line = stdoutBuf.slice(0, i).trim();
      stdoutBuf = stdoutBuf.slice(i + 1);
      if (line) inspectJson(line);
    }
  });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', (d: string) => {
    stderr = (stderr + d).slice(-4000);
  });
  proc.stdin.end();

  const exit = await new Promise<{ code: number | null; err?: Error }>((resolve) => {
    proc.on('error', (err) => resolve({ code: null, err }));
    proc.on('close', (code) => resolve({ code }));
  });
  nanoProcs.delete(c);
  if (stdoutBuf.trim()) inspectJson(stdoutBuf.trim());
  for (const cid of convIds) scanConvBrain(cid, startedAt, found);

  if (state.cancelled || c.stopped) {
    k.emit(c, { type: 'update', update: { sessionUpdate: 'tool_call_update', toolCallId: toolId, status: 'failed' } });
    k.emit(c, { type: 'turn', stopReason: 'cancelled' });
    return;
  }

  if (exit.err) {
    k.emit(c, { type: 'update', update: { sessionUpdate: 'tool_call_update', toolCallId: toolId, status: 'failed' } });
    throw new Error(`Nano Banana 3 needs Antigravity CLI (agy) installed and signed in: ${exit.err.message}`);
  }

  const saved: string[] = [];
  let idx = 0;
  for (const abs of found) {
    const rel = keepGenerated(k.home(c), abs, `${toolId}-${++idx}`, 'nano');
    if (rel) {
      c.images.add(rel);
      saved.push(rel);
    }
  }

  if (!saved.length) {
    k.emit(c, { type: 'update', update: { sessionUpdate: 'tool_call_update', toolCallId: toolId, status: 'failed' } });
    const why = (stderr || lastText).trim().split('\n').pop() || 'Nano Banana 3 did not return an image.';
    throw new Error(why);
  }

  c.saved();
  k.emit(c, { type: 'update', update: { sessionUpdate: 'tool_call_update', toolCallId: toolId, status: 'completed' } });
  const md = saved.map((rel) => `![](${rel})`).join('\n\n');
  k.emit(c, {
    type: 'update',
    update: {
      sessionUpdate: 'agent_message_chunk',
      messageId: `${toolId}-image`,
      content: { type: 'text', text: `\n\n${md}\n\n` },
    },
  });
  k.emit(c, { type: 'turn', stopReason: 'end_turn' });
}
