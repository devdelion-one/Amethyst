import { spawn } from 'child_process';
import type { Routes } from '../../public/base/types.ts';
import { WIN } from '../base/paths.ts';
import { HttpError } from '../base/http.ts';
import { must } from '../base/gitcli.ts';
import { gh, ghState, ghForget } from '../base/ghcli.ts';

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

export const WHOLE = new Set(['GET /api/gh/repos', 'POST /api/git/login']);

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
};
