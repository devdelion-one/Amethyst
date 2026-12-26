import type { IncomingMessage, ServerResponse } from 'http';
import { HttpError } from './http.ts';
import type { Scope } from './live.ts';

type Ev = Record<string, unknown>;
type Out = (ev: Ev) => void;
type Off = (() => unknown) | null | undefined;
interface Page {
  res: ServerResponse;
  follows: Map<string, () => unknown>;
  close: (drop?: boolean) => void;
  armStall: () => void;
}
interface Here {
  root: () => string;
  scope: () => Scope;
}
type Open = (value: unknown, out: Out, here: Here & { body: Record<string, unknown> }) => Off;

const MAX_BUFFER = 64 * 1024 * 1024;
const STALL_MS = 30e3;
const pages = new Map<string, Page>();
const channels = new Map<string, Open>();

function channel(name: string, open: Open) {
  channels.set(name, open);
}

function write(page: Page, chunk: string) {
  const { res } = page;
  if (res.writableEnded || res.destroyed || (res.writableLength ?? 0) > MAX_BUFFER) {
    page.close(true);
    return false;
  }
  try {
    res.write(chunk);
  } catch {
    page.close(true);
    return false;
  }
  if ((res.writableLength ?? 0) > MAX_BUFFER) page.armStall();
  return true;
}

function stream(c: string | null, req: IncomingMessage, res: ServerResponse) {
  const id = String(c || '').slice(0, 40);
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive' });
  pages.get(id)?.close();
  let dead = false;
  let ping: ReturnType<typeof setInterval> | null = null;
  let stall: ReturnType<typeof setTimeout> | null = null;
  const clearStall = () => {
    if (!stall) return;
    clearTimeout(stall);
    stall = null;
  };
  const page: Page = {
    res,
    follows: new Map(),
    armStall() {
      if (dead || stall) return;
      stall = setTimeout(() => {
        stall = null;
        if (!dead && (res.writableLength ?? 0) > MAX_BUFFER) page.close(true);
      }, STALL_MS);
      if (typeof stall.unref === 'function') stall.unref();
    },
    close(drop = false) {
      if (dead) return;
      dead = true;
      clearStall();
      if (ping) {
        clearInterval(ping);
        ping = null;
      }
      if (pages.get(id) === page) pages.delete(id);
      const stops = [...page.follows.values()];
      page.follows.clear();
      for (const stop of stops) {
        try {
          stop();
        } catch {}
      }
      if (!res.writableEnded && !res.destroyed) {
        try {
          if (drop && typeof res.destroy === 'function') res.destroy();
          else if (typeof res.end === 'function') res.end();
        } catch {
          try {
            if (typeof res.destroy === 'function') res.destroy();
          } catch {}
        }
      }
    },
  };
  pages.set(id, page);
  if (!write(page, ': on\n\n')) return;
  ping = setInterval(() => {
    write(page, 'event: ping\ndata: 1\n\n');
  }, 15e3);
  req.on('close', () => page.close());
  if (typeof res.on === 'function') {
    res.on('drain', clearStall);
    res.on('close', () => page.close());
    res.on('error', () => page.close(true));
  }
}

function follow(body: Record<string, unknown>, here: Here) {
  const id = String(body.c || '');
  const page = pages.get(id);
  if (!page) throw new HttpError(409, 'no such stream');
  const f = String(body.f || '').slice(0, 40);
  page.follows.get(f)?.();
  page.follows.delete(f);
  if (body.stop) return { ok: true };
  const out = (e: Ev) => {
    write(page, `data: ${JSON.stringify({ f, e })}\n\n`);
  };
  const name = [...channels.keys()].find((n) => body[n]);
  const off = name ? channels.get(name)!(body[name], out, { ...here, body }) : null;
  if (off) {
    if (pages.get(id) === page) page.follows.set(f, off);
    else off();
  }
  return { ok: true };
}

export type { Out };
export { MAX_BUFFER, channel, stream, follow };
