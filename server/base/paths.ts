import path from 'node:path';

export const WIN = process.platform === 'win32';

export const pathKey = (p: string): string => (WIN ? path.resolve(p).toLowerCase() : path.resolve(p));

export const samePath = (a: string, b: string): boolean => pathKey(a) === pathKey(b);

export const within = (child: string, dir: string): boolean => {
  const r = path.relative(path.resolve(dir), path.resolve(child));
  return !r || (r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r));
};

export const overlaps = (a: string | null | undefined, b: string | null | undefined): boolean => !!a && !!b && (within(a, b) || within(b, a));
