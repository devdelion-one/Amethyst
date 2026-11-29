import type { RouteHandler, Routes } from '../../public/base/types.ts';
import { git } from './gitcli.ts';
import { repoDir } from './gitdiff.ts';
import { hooksOk } from './githooks.ts';
import { HttpError } from './http.ts';

type ChatRoot = (a: { by?: unknown; key?: unknown }) => string | null;

export const NO_WINDOW = 'No Amethyst window shows this project: open it, then try again.';

export const said = <T extends object>(line: string, more?: T) => ({ ok: true, line, text: line, ...(more as T) });

export const needsRepo =
  (msg: string) =>
  (root: string | null): string => {
    if (!root) throw new HttpError(400, msg);
    return root;
  };

export function pickedRoutes(parts: Routes, chatRoot: ChatRoot, whole: Set<string> = new Set(), hooked: Map<string, string> = new Map()): Routes {
  const picked =
    (key: string, handler: RouteHandler): RouteHandler =>
    async (body, q, root, ...rest) => {
      const at = root || chatRoot({ by: body?.by ?? q?.get('by'), key: body?.key ?? q?.get('key') });
      const dir = at && !whole.has(key) ? repoDir(at, body?.repo ?? q?.get('repo')) : at;
      await hooksOk(hooked.get(key) || '', body, dir);
      return handler(body, q, dir, ...rest);
    };
  return Object.fromEntries(Object.entries(parts).map(([key, handler]) => [key, picked(key, handler)]));
}

export const branchOf = async (cwd: string) => (await git(cwd, ['symbolic-ref', '-q', '--short', 'HEAD'])).out.trim();
export const hasRef = async (cwd: string, ref: string) => !(await git(cwd, ['show-ref', '--verify', '-q', ref])).code;
export const badBranch = async (cwd: string, n: string) => !n || n.startsWith('-') || !!(await git(cwd, ['check-ref-format', '--branch', n])).code;
export const badTag = async (cwd: string, n: string) => !n || n.startsWith('-') || !!(await git(cwd, ['check-ref-format', `refs/tags/${n}`])).code;

export function remoteOf(name: string, url: string) {
  const clean = url.replace(/^(https?:\/\/)[^/@]*@/i, '$1');
  const m = /^https?:\/\/([^/]+)\/(.+?)(\.git)?\/?$/i.exec(clean) || /^(?:ssh:\/\/)?[\w.-]+@([^:/]+)[:/](.+?)(\.git)?\/?$/i.exec(clean);
  const web = m ? `https://${m[1].replace(/:\d+$/, '')}/${m[2]}` : null;
  return { name, url: clean, web, label: web ? web.replace(/^https:\/\//, '') : clean, github: !!m && /(^|\.)github\.com$/i.test(m[1]) };
}

const GH = /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i;
export function githubOf(url: string) {
  const m = GH.exec(url);
  return m ? { owner: m[1], repo: `${m[1]}/${m[2]}` } : null;
}

export async function remoteUrls(cwd: string) {
  const r = await git(cwd, ['config', '--get-regexp', '^remote\\..*\\.url$']);
  return r.out
    .split(/\r?\n/)
    .map((l) => /^remote\.(.+)\.url (.+)$/.exec(l.trim()))
    .filter(Boolean)
    .map((m) => ({ name: m![1], url: m![2] }));
}
export const remotes = async (cwd: string) => (await remoteUrls(cwd)).map((r) => remoteOf(r.name, r.url));
