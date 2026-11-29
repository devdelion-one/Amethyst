export const USER_HEADER = 'x-amethyst-user';
const HOSTS = ['localhost', '127.0.0.1'];
export const userUrls = (port: number) => HOSTS.map((h) => `http://${h}:${port}/api/*`);
const ownApi = (url: string, port: number) => {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' && HOSTS.includes(u.hostname) && Number(u.port || 80) === port && u.pathname.startsWith('/api/');
  } catch {
    return false;
  }
};
export function withUser(url: string, headers: Record<string, string>, port: number, key: string): Record<string, string> {
  const out = Object.fromEntries(Object.entries(headers).filter(([k]) => k.toLowerCase() !== USER_HEADER));
  return key && ownApi(url, port) ? { ...out, [USER_HEADER]: key } : out;
}
export function userKey(make: () => string) {
  let now = '';
  return {
    now: () => now,
    start(post: (m: { user: string }) => void) {
      const key = make();
      let live = true;
      const say = () => post({ user: key });
      say();
      return { again: say, up: () => void (live && (now = key)), end: () => void ((live = false), now === key && (now = '')) };
    },
  };
}
type Port = { packaged: boolean; answers: () => Promise<boolean>; taken: () => Promise<boolean>; wait: (ms: number) => Promise<unknown>; tries?: number };
export async function portPlan({ packaged, answers, taken, wait, tries = 20 }: Port): Promise<'join' | 'start' | 'used'> {
  if (!packaged && (await answers())) return 'join';
  for (let i = 0; await taken(); i++) {
    if (!packaged || i >= tries) return 'used';
    await wait(250);
  }
  return 'start';
}
