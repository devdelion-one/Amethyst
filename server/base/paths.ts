import path from 'node:path';
import { HttpError } from './http.ts';

export const WIN = process.platform === 'win32';

export const DOT = '.amethyst';

export const caseKey = (s: string): string => (WIN ? s.toLowerCase() : s);

export const pathKey = (p: string): string => caseKey(path.resolve(p));

export const samePath = (a: string, b: string): boolean => pathKey(a) === pathKey(b);

export const within = (child: string, dir: string): boolean => {
  const r = path.relative(path.resolve(dir), path.resolve(child));
  return !r || (r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r));
};

export const overlaps = (a: string | null | undefined, b: string | null | undefined): boolean => !!a && !!b && (within(a, b) || within(b, a));

export function guard(rel = '') {
  if (typeof rel !== 'string') throw new HttpError(400, 'path required');
  if (/^([\\/]|[a-z]:)/i.test(rel)) throw new HttpError(400, 'path outside root');
  const out: string[] = [];
  for (const s of rel.split(/[\\/]/)) {
    if (!s || s === '.') continue;
    if (s !== '..') out.push(s);
    else if (!out.pop()) throw new HttpError(400, 'path outside root');
  }
  if (out[0]?.toLowerCase() === DOT && out[1]?.toLowerCase() === 'agents.json') throw new HttpError(400, 'hidden path');
  return out.join('/');
}
