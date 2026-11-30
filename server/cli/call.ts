import http from 'http';
import { serverFile } from '../base/datadir.ts';
import { readJson } from '../base/util.ts';
import type { Act, Arg } from '../base/acts.ts';

export type { Act, Arg };
export type Where = { workspace: string; project: string; name: string; path: string };
type Reply = { status: number; body: any };

const NOT_RUNNING = "Amethyst isn't running. Start it and try again.";

export class Failed {
  message: string;
  code: number;
  constructor(message: string, code = 1) {
    this.message = message;
    this.code = code;
  }
}

function serverUrl(): string | null {
  if (process.env.AMETHYST_URL) return process.env.AMETHYST_URL.replace(/\/+$/, '');
  const s = readJson<{ port?: number } | null>(serverFile(), null);
  return Number.isInteger(s?.port) ? `http://127.0.0.1:${s!.port}` : null;
}

function request(method: string, route: string, body: unknown = null, headers: Record<string, string> = {}): Promise<Reply> {
  const base = serverUrl();
  if (!base) return Promise.reject(new Failed(NOT_RUNNING));
  const url = new URL(route, base), data = body == null ? null : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers: { ...headers, ...(data ? { 'content-type': 'application/json', 'content-length': String(data.length) } : {}) } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => (text += d));
      res.on('end', () => {
        let parsed: any = null;
        try {
          parsed = text ? JSON.parse(text) : {};
        } catch {
          parsed = { error: text.slice(0, 500) };
        }
        resolve({ status: res.statusCode || 0, body: parsed });
      });
    });
    req.on('error', (e: NodeJS.ErrnoException) => reject(new Failed(e.code === 'ECONNREFUSED' || e.code === 'ECONNRESET' ? NOT_RUNNING : `can't reach Amethyst at ${base}: ${e.message}`)));
    if (data) req.write(data);
    req.end();
  });
}

export async function acts(): Promise<Act[]> {
  const r = await request('GET', '/api/acts');
  if (r.status !== 200) throw new Failed(r.body?.error || `Amethyst answered ${r.status}`);
  return r.body.acts;
}

export async function where(dir: string, project?: string): Promise<Where | null> {
  const q = new URLSearchParams(project ? { project } : { path: dir });
  const r = await request('GET', '/api/where?' + q);
  if (r.status === 200) return r.body;
  if (project) throw new Failed(r.body?.error || `no project ${project}`);
  return null;
}

export function normalizeArgs(act: Act, args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...args };
  for (const x of act.args) {
    if (!x.key || !(x.name in out)) continue;
    if (!(x.key in out)) out[x.key] = out[x.name];
    delete out[x.name];
  }
  return out;
}

export async function run(act: Act, args: Record<string, unknown>, at: Where | null, am?: number): Promise<any> {
  const [method, route] = act.route.split(' ');
  const body = normalizeArgs(act, args);
  const headers: Record<string, string> = { 'x-mind-workspace': at?.workspace || '', 'x-mind-project': at?.project || '', ...(am ? { 'x-mind-am': String(am) } : {}) };
  let r: Reply;
  if (method === 'GET') {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(body)) if (v != null) q.set(k, Array.isArray(v) ? v.join(',') : typeof v === 'object' ? JSON.stringify(v) : String(v));
    r = await request('GET', route + (q.size ? '?' + q : ''), null, headers);
  } else r = await request(method, route, body, headers);
  if (r.status !== 200) throw new Failed(r.body?.error || `Amethyst answered ${r.status}`);
  return r.body;
}

export const caller = () => (process.env.AMETHYST_CHAT && process.env.AMETHYST_PASS ? { by: process.env.AMETHYST_CHAT, key: process.env.AMETHYST_PASS } : { by: 'cli' });
