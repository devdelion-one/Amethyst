import { HttpError } from '../base/http.ts';
import type { AuthCfg, Kit } from './chat.ts';

export function text(v: any, re: RegExp, what: string) {
  v = String(v ?? '').trim();
  if (v && !re.test(v)) throw new HttpError(400, `That ${what} doesn't look right.`);
  return v || undefined;
}
export function need<T>(v: T, what: string) {
  if (!v) throw new HttpError(400, `Fill in the ${what}.`);
  return v;
}
export const tail = (s: unknown) => (s ? '…' + String(s).slice(-4) : '');

type Saved = 'cursor' | 'copilot' | 'grok';
interface Keyed {
  id: Saved;
  name: string;
  field: string;
  envs: string[];
  word: string;
  min: number;
  bodyField: string;
  reject?: (key: string) => string | null;
  signedIn?: () => Promise<boolean>;
}

export function keyedProvider(o: Keyed, k: Pick<Kit, 'auth' | 'saveAuth' | 'dropSpares' | 'forgetSignIn'>) {
  const saved = (): string => (k.auth()[o.id] as Record<string, string> | undefined)?.[o.field] || '';
  const keyNow = () => saved() || o.envs.map((e) => process.env[e]).find(Boolean) || '';
  const env = () => {
    const env = { ...process.env }, key = saved();
    if (key) env[o.envs[0]] = key;
    return env;
  };
  const now = () => {
    const s = saved(), key = keyNow();
    return { saved: !!s, line: key ? `${o.word} ${tail(key)}${s ? '' : ' (from the environment)'}` : `your ${o.name} CLI sign-in` };
  };
  const info = o.signedIn
    ? async () => {
        const n = now();
        return { signedIn: await o.signedIn!(), ...n };
      }
    : now;
  const save = (body: any) => {
    const v = body[o.bodyField];
    const key = v == null ? undefined : need(text(v, new RegExp(`^\\S{${o.min},400}$`), o.word), o.word);
    const no = key && o.reject?.(key);
    if (no) throw new HttpError(400, no);
    const { [o.id]: _gone, ...rest } = k.auth();
    k.saveAuth(key ? ({ ...rest, [o.id]: { [o.field]: key } } as AuthCfg) : rest);
    if (o.signedIn) k.forgetSignIn(o.id);
    k.dropSpares(o.id);
  };
  return { saved, keyNow, env, info, save, spareKey: () => `${o.id}:${keyNow()}`, saveKey: (body: any) => (save(body), info()) };
}
