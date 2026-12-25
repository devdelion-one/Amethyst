import { execFile } from 'child_process';
import fs from 'fs';
import { fakeGh, fakeGhAccounts } from './host.ts';
import { homeRoot } from './workspaces.ts';

export type FakeAccount = { login: string; name?: string; email?: string; token?: string };
export type GhRemoteInfo = { name: string; url: string; owner: string; repo: string; https: boolean };

const CRED_KEY = 'credential.https://github.com.username';
const GH_URL = /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i;
const LOGIN_RE = /^[\w.-]{1,39}$/;

function execRun(cmd: string, args: string[], timeout = 6000, cwd = process.cwd(), input?: string) {
  return new Promise<{ out: string; err: string; code: number }>((resolve) => {
    const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
    const p = execFile(cmd, args, { cwd, env, windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }, (err, out, stderr) =>
      resolve({ out: String(out ?? ''), err: String(stderr ?? ''), code: err ? (typeof err.code === 'number' ? err.code : -1) : 0 }),
    );
    p.stdin?.end(input);
  });
}

function readFake(): FakeAccount[] | null {
  const f = fakeGhAccounts();
  if (!f) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.accounts) ? raw.accounts : [];
    return list
      .map((x: unknown): FakeAccount | null => {
        if (typeof x === 'string' && LOGIN_RE.test(x.trim())) return { login: x.trim() };
        if (x && typeof x === 'object' && typeof (x as FakeAccount).login === 'string' && LOGIN_RE.test((x as FakeAccount).login.trim())) {
          const a = x as FakeAccount;
          return { login: a.login.trim(), name: a.name, email: a.email, token: a.token };
        }
        return null;
      })
      .filter((x: FakeAccount | null): x is FakeAccount => !!x);
  } catch {
    return [];
  }
}

export function ghSyncIdentity(): boolean {
  try {
    return homeRoot().meta.ghSyncIdentity !== false;
  } catch {
    return true;
  }
}

export async function setGhSyncIdentity(on: boolean): Promise<boolean> {
  const r = homeRoot();
  if (on) delete r.meta.ghSyncIdentity;
  else r.meta.ghSyncIdentity = false;
  await r.saveMeta();
  return ghSyncIdentity();
}

let cachedAccounts: { at: number; list: string[] } | null = null;
let loadingAccounts: Promise<string[]> | null = null;
const tokenCache = new Map<string, { at: number; token: string }>();
const idCache = new Map<string, { name: string; email: string }>();
const listeners = new Set<(cwd: string) => void>();

export function onAccountChange(fn: (cwd: string) => void) {
  listeners.add(fn);
}
const notifyAccount = (cwd: string) => {
  for (const fn of listeners) fn(cwd);
};

export function forgetGhAccounts() {
  cachedAccounts = null;
  tokenCache.clear();
  idCache.clear();
}

async function discoverAccounts(): Promise<string[]> {
  const seen = new Map<string, string>();
  const add = (raw: unknown) => {
    const s = String(raw ?? '').trim();
    if (LOGIN_RE.test(s) && !seen.has(s.toLowerCase())) seen.set(s.toLowerCase(), s);
  };
  const [gcm, ghJson] = await Promise.all([
    execRun('git', ['credential-manager', 'github', 'list'], 6000),
    execRun('gh', ['auth', 'status', '--hostname', 'github.com', '--json', 'hosts'], 6000),
  ]);
  if (!gcm.code) {
    for (const line of gcm.out.split(/\r?\n/)) add(line);
  }
  let parsedGh = false;
  if (ghJson.out.trim().startsWith('{')) {
    try {
      const j = JSON.parse(ghJson.out);
      const hosts = j?.hosts?.['github.com'];
      if (Array.isArray(hosts)) {
        parsedGh = true;
        for (const h of hosts) if (h?.login) add(h.login);
      }
    } catch {}
  }
  if (!parsedGh) {
    const plain = await execRun('gh', ['auth', 'status', '--hostname', 'github.com'], 6000);
    const all = plain.out + '\n' + plain.err;
    for (const m of all.matchAll(/account\s+([\w.-]{1,39})/gi)) add(m[1]);
  }
  return [...seen.values()];
}

export async function ghAccounts(fresh = false): Promise<string[]> {
  const fake = readFake();
  if (fake !== null) return fake.map((a) => a.login);
  if (fakeGh()) return [];
  if (!fresh && cachedAccounts && Date.now() - cachedAccounts.at < 30e3) return cachedAccounts.list;
  return (loadingAccounts ||= discoverAccounts()
    .then((list) => {
      cachedAccounts = { at: Date.now(), list };
      return list;
    })
    .finally(() => {
      loadingAccounts = null;
    }));
}

export async function repoAccount(cwd: string): Promise<string> {
  const r = await execRun('git', ['config', '--local', '--get', CRED_KEY], 5000, cwd);
  return r.code ? '' : r.out.trim();
}

export async function repoGithubRemote(cwd: string): Promise<GhRemoteInfo | null> {
  const r = await execRun('git', ['config', '--get-regexp', '^remote\\..*\\.url$'], 5000, cwd);
  if (r.code) return null;
  const found: GhRemoteInfo[] = [];
  for (const line of r.out.split(/\r?\n/)) {
    const m = /^remote\.(.+)\.url (.+)$/.exec(line.trim());
    if (!m) continue;
    const g = GH_URL.exec(m[2].trim());
    if (!g) continue;
    found.push({ name: m[1], url: m[2].trim(), owner: g[1], repo: `${g[1]}/${g[2]}`, https: /^https?:\/\//i.test(m[2].trim()) });
  }
  return found.find((x) => x.name === 'origin') || found[0] || null;
}

export async function tokenForAccount(account: string): Promise<string> {
  const who = account.trim();
  if (!who) return '';
  const fake = readFake();
  if (fake !== null) return fake.find((a) => a.login.toLowerCase() === who.toLowerCase())?.token || '';
  if (fakeGh()) return '';
  const key = who.toLowerCase(), had = tokenCache.get(key);
  if (had && Date.now() - had.at < 60e3) return had.token;
  const r = await execRun('git', ['-c', 'credential.interactive=never', 'credential', 'fill'], 6000, process.cwd(), `protocol=https\nhost=github.com\nusername=${who}\n\n`);
  const token = !r.code ? /^password=(.+)$/m.exec(r.out)?.[1]?.trim() || '' : '';
  tokenCache.set(key, { at: Date.now(), token });
  return token;
}

export async function identityForAccount(account: string): Promise<{ name: string; email: string }> {
  const who = account.trim();
  const fake = readFake();
  if (fake !== null) {
    const hit = fake.find((a) => a.login.toLowerCase() === who.toLowerCase());
    return { name: hit?.name || hit?.login || who, email: hit?.email || `${hit?.login || who}@users.noreply.github.com` };
  }
  const key = who.toLowerCase();
  if (idCache.has(key)) return idCache.get(key)!;
  const token = await tokenForAccount(who);
  if (token) {
    try {
      const res = await fetch('https://api.github.com/user', {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'Amethyst' },
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) {
        const j: any = await res.json();
        if (j?.login && j?.id) {
          const out = { name: String(j.name || j.login).trim() || who, email: `${j.id}+${j.login}@users.noreply.github.com` };
          idCache.set(key, out);
          return out;
        }
      }
    } catch {}
  }
  return { name: who, email: `${who}@users.noreply.github.com` };
}

export async function setRepoAccount(cwd: string, account: string, o: { syncIdentity?: boolean } = {}): Promise<{ account: string; name?: string; email?: string }> {
  const who = account.trim();
  if (!who) {
    await execRun('git', ['config', '--local', '--unset-all', CRED_KEY], 5000, cwd);
    notifyAccount(cwd);
    return { account: '' };
  }
  const set = await execRun('git', ['config', '--local', CRED_KEY, who], 5000, cwd);
  if (set.code) throw new Error(set.err.trim() || 'could not set repository GitHub account');
  if (o.syncIdentity) {
    const id = await identityForAccount(who);
    await execRun('git', ['config', '--local', 'user.name', id.name], 5000, cwd);
    await execRun('git', ['config', '--local', 'user.email', id.email], 5000, cwd);
    notifyAccount(cwd);
    return { account: who, name: id.name, email: id.email };
  }
  notifyAccount(cwd);
  return { account: who };
}

export async function ensureRepoAccount(cwd: string, o: { syncIdentity?: boolean } = {}): Promise<{ account: string; accounts: string[]; remote: GhRemoteInfo | null; needsPick: boolean }> {
  const [accounts, current, remote] = await Promise.all([ghAccounts(), repoAccount(cwd), repoGithubRemote(cwd)]);
  if (!remote) return { account: current, accounts, remote: null, needsPick: false };
  if (current) return { account: current, accounts, remote, needsPick: false };
  const hit = accounts.find((a) => a.toLowerCase() === remote.owner.toLowerCase());
  if (hit) {
    const localName = (await execRun('git', ['config', '--local', '--get', 'user.name'], 5000, cwd)).out.trim();
    const sync = (o.syncIdentity ?? ghSyncIdentity()) && !localName;
    await setRepoAccount(cwd, hit, { syncIdentity: sync }).catch(() => {});
    return { account: hit, accounts, remote, needsPick: false };
  }
  return { account: '', accounts, remote, needsPick: remote.https && accounts.length >= 2 };
}

export function matchOwnerAccount(url: string, accounts: string[]): string {
  const g = GH_URL.exec(url.trim());
  if (!g) return '';
  return accounts.find((a) => a.toLowerCase() === g[1].toLowerCase()) || '';
}
