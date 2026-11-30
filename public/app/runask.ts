import { ask, modalOpen, onModalClose } from '../base/dialog.ts';
import { api } from '../base/model.ts';
import { follow } from '../base/stream.ts';
import { showErr } from '../base/util.ts';
import { WIN } from '../base/windows.ts';

type Item = { id: number };
type Ev<T> = { type: string; ask?: T; id?: number };
type Prompt = { title: string; text: string; warn: string; code?: string };

export function askQueue<T extends Item>(what: Record<string, unknown>, show: (a: T) => Prompt, answer: (a: T, yes: boolean) => Promise<unknown>) {
  if (WIN !== 1 || location.pathname === '/ue.html') return;
  const desk = window.amethyst;
  const queue: T[] = [];
  const gone = new Set<number>();
  let open: { item: T; ac: AbortController } | null = null;
  const next = async () => {
    if (open || !queue.length || modalOpen()) return;
    const a = queue.shift()!;
    const ac = new AbortController();
    open = { item: a, ac };
    desk?.flash?.();
    const yes = await ask({ ...show(a), choices: [{ label: 'Allow', value: true, main: true }], held: true, cancelLabel: 'not now', signal: ac.signal });
    open = null;
    if (!gone.delete(a.id)) await answer(a, yes === true).catch(showErr);
    next();
  };
  onModalClose(() => !open && queue.length && next());
  follow(what, (e: Ev<T>) => {
    if (e.type === 'ask' && e.ask) {
      if (open?.item.id === e.ask.id || queue.some((a) => a.id === e.ask!.id)) return;
      queue.push(e.ask);
      return void next();
    }
    if (e.type !== 'end') return;
    const i = queue.findIndex((a) => a.id === e.id);
    if (i >= 0) queue.splice(i, 1);
    if (open && open.item.id === e.id) {
      gone.add(e.id);
      open.ac.abort();
    }
  });
}

askQueue<Item & Prompt>({ runask: true }, (a) => ({ title: a.title, text: a.text, warn: a.warn, code: a.code }), (a, yes) => api('POST', '/api/runs/ask', { id: a.id, yes }));
