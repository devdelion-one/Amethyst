import { HttpError } from '../base/http.ts';
import { isUser } from '../base/user.ts';
import type { Msg, Who } from './types.ts';

type Hooks = { chatOf: (a: Msg) => { id: string; root: string } | null; control: () => boolean };

let hooks: Hooks = { chatOf: () => null, control: () => true };
export const init = (h: Partial<Hooks>) => void (hooks = { ...hooks, ...h });

export function whoOf(body: Msg, root: string | null): Who {
  const by = String(body?.by || '');
  if (by === 'cli') return { agent: !isUser(), chat: '', root, outside: true };
  if (!by || by === 'you') return { agent: !isUser(), chat: '', root, outside: false };
  if (by === 'agent') return { agent: true, chat: '', root, outside: false };
  const c = hooks.chatOf(body);
  if (!c) throw new HttpError(403, 'the debugger answers chats Amethyst started, the amethyst command and the page');
  return { agent: true, chat: c.id, root: c.root, outside: true };
}

const READING = 'Reading still works: amethyst debug status, amethyst debug stack, amethyst debug vars, amethyst debug wait, amethyst debug break with no arguments, and amethyst debug eval without calls or assignments.';
export function allow(w: Who, what: string, more = '') {
  if (w.agent && !hooks.control()) throw new HttpError(403, `${what} is refused: the user turned off "agents can control the debugger" (Settings → Agents → Amethyst tools).${more} ${READING}`);
}
export const changes = (e: string) => /\(|\+\+|--|<<=|>>=|(^|[^=!<>])=($|[^=])|\b(new|delete|throw)\b/.test(e);

