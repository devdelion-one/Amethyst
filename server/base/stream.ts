import type { IncomingMessage, ServerResponse } from 'http';
import { HttpError } from './http.ts';
import type { Scope } from './live.ts';

type Ev = Record<string, unknown>;
type Out = (ev: Ev) => void;
type Off = (() => unknown) | null | undefined;
interface Page {
  res: ServerResponse;
  follows: Map<string, () => unknown>;
}
interface Here {
  root: () => string;
  scope: () => Scope;
}
type Open = (value: unknown, out: Out, here: Here & { body: Record<string, unknown> }) => Off;

const pages = new Map<string, Page>();
const channels = new Map<string, Open>();

function channel(name: string, open: Open) {
  channels.set(name, open);
}

function stream(c: string | null, req: IncomingMessage, res: ServerResponse) {
  c = String(c || '').slice(0, 40);
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive' });
  pages.get(c)?.follows.forEach((stop) => stop());
  const page: Page = { res, follows: new Map() };
  pages.set(c, page);
  res.write(': on\n\n');
  const ping = setInterval(() => res.write(': ping\n\n'), 25e3);
  req.on('close', () => {
    clearInterval(ping);
    page.follows.forEach((stop) => stop());
    if (pages.get(c) === page) pages.delete(c);
  });
}

function follow(body: Record<string, unknown>, here: Here) {
  const page = pages.get(String(body.c || ''));
  if (!page) throw new HttpError(409, 'no such stream');
  const f = String(body.f || '').slice(0, 40);
  page.follows.get(f)?.();
  page.follows.delete(f);
  if (body.stop) return { ok: true };
  const out = (e: Ev) => page.res.write(`data: ${JSON.stringify({ f, e })}\n\n`);
  const name = [...channels.keys()].find((n) => body[n]);
  const off = name ? channels.get(name)!(body[name], out, { ...here, body }) : null;
  if (off) page.follows.set(f, off);
  return { ok: true };
}

export type { Out };
export { channel, stream, follow };
