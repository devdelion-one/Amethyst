import { spawn } from 'child_process';
import fs from 'fs';
import type { Project } from '../../public/base/types.ts';
import type { Routes } from '../base/http.ts';
import { WIN } from '../base/paths.ts';
import { HttpError } from '../base/http.ts';
import { must, placeOf } from '../base/gitcli.ts';
import { repoDir } from '../base/gitdiff.ts';
import { gh, ghState, ghForget } from '../base/ghcli.ts';
import { ensureRepoAccount, ghAccounts, ghSyncIdentity, repoAccount, setGhSyncIdentity, setRepoAccount } from '../base/ghaccounts.ts';
import { projectDir, workspaceOf, wsById } from '../base/workspaces.ts';

function openTerminal(title: string, cmd: string) {
  try {
    if (WIN) spawn('cmd.exe', ['/c', `start "${title}" cmd /k ${cmd}`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
    else if (process.platform === 'darwin') spawn('osascript', ['-e', `tell application "Terminal" to do script "${cmd}"`], { detached: true, stdio: 'ignore' }).unref();
    else spawn('x-terminal-emulator', ['-e', cmd], { detached: true, stdio: 'ignore' }).unref();
    return true;
  } catch {
    return false;
  }
}

function listWorkspaceProjects(pid: unknown, R: unknown): Project[] {
  const wid = workspaceOf(typeof pid === 'string' ? pid : '', (R as { ROOT?: string })?.ROOT);
  if (!wid) return [];
  try {
    const W = wsById(wid);
    return ((W.root.meta.projects as Project[]) || []).filter((p) => fs.existsSync(p.path));
  } catch {
    return [];
  }
}

export const WHOLE = new Set(['GET /api/gh/repos', 'POST /api/git/login', 'GET /api/gh/accounts', 'POST /api/gh/account']);

export const ROUTES: Routes = {
  'GET /api/gh/repos': async () => {
    const state = await ghState();
    if (state !== 'in') throw new HttpError(state === 'none' ? 424 : state === 'offline' ? 503 : 401, state === 'none' ? 'Your GitHub repositories are listed through the GitHub CLI: cli.github.com' : state === 'offline' ? "Can't reach GitHub right now." : 'Sign in to GitHub first.');
    const r = await gh(process.cwd(), ['api', 'user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member', '--jq', '.[] | [.full_name, .private, .updated_at, (.description // "")] | @tsv'], { timeout: 30e3 });
    must(r, 'gh');
    const list = r.out.split(/\r?\n/).filter(Boolean).map((l) => {
      const [name, priv, at, desc] = l.split('\t');
      return { name, private: priv === 'true', at: Date.parse(at) || 0, desc };
    });
    return { list, text: list.map((x) => `${x.name}${x.private ? ' (private)' : ''}`).join('\n') || 'no repositories' };
  },
  'POST /api/git/login': async () => {
    if ((await ghState()) === 'none') throw new HttpError(424, 'Signing in here needs the GitHub CLI: cli.github.com');
    ghForget();
    const cmd = 'gh auth login --web --git-protocol https --hostname github.com';
    return { cmd, opened: openTerminal('Sign in to GitHub', cmd) };
  },
  'GET /api/gh/accounts': async (_b, q, _root, pid, R) => {
    const accounts = await ghAccounts(q?.get('fresh') === '1');
    const syncIdentity = ghSyncIdentity();
    const list = listWorkspaceProjects(pid, R);
    const projects = await Promise.all(
      list.map(async (p) => {
        const place = await placeOf(p.path).catch(() => null);
        if (!place) return { id: p.id, name: p.name, color: p.color || null, repo: false, remote: '', https: false, account: '' };
        const info = await ensureRepoAccount(p.path, { syncIdentity });
        return {
          id: p.id,
          name: p.name,
          color: p.color || null,
          repo: true,
          remote: info.remote?.repo || '',
          https: !!info.remote?.https,
          account: info.account,
        };
      }),
    );
    return { accounts, syncIdentity, projects };
  },
  'POST /api/gh/account': async (body, _q, root: string | null, pid, R) => {
    let syncIdentity = ghSyncIdentity();
    if (typeof body?.syncIdentity === 'boolean') {
      syncIdentity = await setGhSyncIdentity(body.syncIdentity);
      if (syncIdentity && body?.account === undefined) {
        for (const p of listWorkspaceProjects(pid, R)) {
          const cur = await repoAccount(p.path);
          if (cur) await setRepoAccount(p.path, cur, { syncIdentity: true }).catch(() => {});
        }
      }
    }
    if (body?.account === undefined) {
      return { ok: true, syncIdentity, accounts: await ghAccounts(), line: `Match commit author and gh CLI: ${syncIdentity ? 'on' : 'off'}` };
    }
    const who = String(body.account ?? '').trim();
    if (who && !/^[\w.-]{1,39}$/.test(who)) throw new HttpError(400, 'That does not look like a GitHub account name.');
    const targetPid = typeof body?.pid === 'string' && body.pid.trim() ? body.pid.trim() : '';
    const base = targetPid ? projectDir(targetPid) : root || '';
    if (!base) throw new HttpError(400, 'Open a project first.');
    const dir = targetPid ? base : repoDir(base, body?.repo);
    const place = await placeOf(dir);
    if (!place) throw new HttpError(409, 'This project is not in git yet.');
    const done = await setRepoAccount(dir, who, { syncIdentity });
    return {
      ok: true,
      account: done.account,
      name: done.name,
      email: done.email,
      syncIdentity,
      accounts: await ghAccounts(),
      line: who ? `GitHub account: ${who}` : 'GitHub account cleared',
    };
  },
};
