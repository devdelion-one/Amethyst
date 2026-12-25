import { run, guardsAt } from './gitcli.ts';
import { runsGit } from './gitconfig.ts';
import { fakeGh } from './host.ts';
import { ensureRepoAccount, forgetGhAccounts, ghAccounts, ghSyncIdentity, tokenForAccount } from './ghaccounts.ts';
import type { RunOpts } from './gitcli.ts';

async function gh(cwd: string, args: string[], o?: RunOpts) {
  const g = await guardsAt(cwd, o?.env);
  if (g.packs.length && runsGit(args)) return { out: '', err: `fatal: gh would run git with this repository's own ${g.packs.join(', ')}`, code: 1, missing: false, timedOut: false, guarded: g.keys };
  const fake = fakeGh();
  if (fake) return run(process.execPath, [fake, ...args], cwd, o, g);
  let opts = o;
  if (!o?.env?.GH_TOKEN && args[0] !== 'auth') {
    const acc = await ensureRepoAccount(cwd).catch(() => null);
    if (acc?.account && ghSyncIdentity()) {
      const tok = await tokenForAccount(acc.account);
      if (tok) opts = { ...o, env: { ...o?.env, GH_TOKEN: tok } };
    }
  }
  return run('gh', args, cwd, opts, g);
}

const githubAnswers = () => fetch('https://api.github.com', { method: 'HEAD', signal: AbortSignal.timeout(5000) }).then(() => true, () => false);
async function ghAsk() {
  const r = await gh(process.cwd(), ['auth', 'status', '--hostname', 'github.com'], { timeout: 15e3 });
  if (r.missing) return 'none';
  if (!r.code) return 'in';
  if (r.timedOut) return 'offline';
  const list = await ghAccounts();
  if (list.length && (await tokenForAccount(list[0]))) return 'in';
  if (/not logged in/i.test(r.err + r.out)) return 'out';
  return (await githubAnswers()) ? 'out' : 'offline';
}
let seen: { at: number; state: string | null } = { at: 0, state: null }, asking: Promise<string> | null = null;
function ghState() {
  const keep = fakeGh() ? 0 : seen.state === 'in' ? 5 * 60e3 : 15e3;
  if (seen.state && Date.now() - seen.at < keep) return Promise.resolve(seen.state);
  return (asking ||= ghAsk()
    .then((state) => {
      seen = { at: Date.now(), state };
      return state;
    })
    .finally(() => (asking = null)));
}
const ghSeen = () => seen.state;
const ghForget = () => {
  seen = { at: 0, state: null };
  forgetGhAccounts();
};

export { gh, ghState, ghSeen, ghForget };
