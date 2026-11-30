import { isImage, mimeOf, VIEW_IMAGES } from './mime.ts';
import type { IncomingMessage, ServerResponse } from 'http';
import type { Root } from './workspaces.ts';

export type RouteHandler = (body: any, query?: URLSearchParams, extra?: any, pid?: string, root?: Root, am?: number, gone?: AbortSignal) => unknown;
export type Routes = Record<string, RouteHandler>;

export class HttpError extends Error {
  declare status: number;
  declare detail?: string;
  declare fix?: string;
  constructor(status: number, msg: string, more: { detail?: string; fix?: string } = {}) {
    super(msg);
    this.status = status;
    if (more.detail) this.detail = more.detail;
    if (more.fix) this.fix = more.fix;
  }
}

export class Raw {
  body: Uint8Array;
  head: Record<string, string>;
  constructor(body: Uint8Array, head: Record<string, string>) {
    this.body = body;
    this.head = head;
  }
}
export const raw = (body: Uint8Array, file: string, csp: string, { type = 'application/octet-stream', ...head }: Record<string, string> = {}) =>
  new Raw(body, { 'content-type': (isImage(file, VIEW_IMAGES) && mimeOf(file)) || type, 'content-security-policy': csp, 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache', ...head });

export function send(res: ServerResponse, status: number, obj: unknown, head: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...head });
  res.end(JSON.stringify(obj));
}

export function readBody(req: IncomingMessage, { max = 20e6, lenient = false }: { max?: number; lenient?: boolean } = {}) {
  return new Promise<any>((resolve, reject) => {
    let data = '', big = false;
    req.setEncoding('utf8');
    req.on('data', (c: string) => {
      if (big) return;
      data += c;
      if (data.length <= max) return;
      big = true;
      data = '';
      if (lenient) req.destroy();
      else reject(new HttpError(413, `too big: at most ${max / 1e6} MB`));
    });
    req.on('end', () => {
      if (big) return;
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        if (lenient) resolve({});
        else reject(new HttpError(400, 'bad json'));
      }
    });
    if (!lenient) req.on('error', reject);
  });
}

export const ID = /^[a-z0-9]{1,24}$/;
export const HEX = /^#[0-9a-f]{6}$/i;
export const newId = () => Math.random().toString(36).slice(2, 10);

export function limiter(n: number) {
  let busy = 0;
  const wait: (() => void)[] = [];
  return async <T>(f: () => Promise<T>): Promise<T> => {
    if (busy < n) busy++;
    else await new Promise<void>((r) => wait.push(r));
    try {
      return await f();
    } finally {
      const w = wait.shift();
      if (w) w();
      else busy--;
    }
  };
}
