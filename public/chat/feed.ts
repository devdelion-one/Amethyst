import { follow as stream } from '../base/stream.ts';
import type { ChatEvent } from '../base/types.ts';

const HEAR_MS = 8000, HEAR_MAX = 30000, HEAR_FAILED = 1000, HEAR_TRIES = 3, HEAR_SHOW = 15000;

type FeedOpts = {
  draws: { events: number; frames: number };
  current: () => string | null;
  onFirst: () => void;
  onEvents: (evs: ChatEvent[]) => void;
  onUnheard: () => void;
};
export type Feed = ReturnType<typeof createFeed>;

export function createFeed(id: string, { draws, current, onFirst, onEvents, onUnheard }: FeedOpts) {
  let queue: ChatEvent[] = [], raf = 0, heard = false, wd = 0, unstream = () => {};
  const drop = () => {
    cancelAnimationFrame(raf);
    raf = 0;
    queue = [];
  };
  const draw = () => {
    cancelAnimationFrame(raf);
    raf = 0;
    const evs = queue;
    queue = [];
    draws.frames++;
    onEvents(evs);
  };
  const on = (ev: ChatEvent) => {
    draws.events++;
    if (!heard) {
      heard = true;
      clearTimeout(wd);
      drop();
      onFirst();
    }
    queue.push(ev);
    if (document.hidden) draw();
    else raf ||= requestAnimationFrame(draw);
  };
  function open(tries: number, since: number) {
    const wait = (ms = HEAR_MS) => {
      clearTimeout(wd);
      wd = window.setTimeout(() => {
        if (heard || current() !== id) return;
        if (tries + 1 >= HEAR_TRIES || Date.now() - since >= HEAR_SHOW) onUnheard();
        stop();
        open(tries + 1, since);
      }, Math.min(ms * 2 ** tries, HEAR_MAX));
    };
    unstream = stream({ chat: id }, on, {
      again: () => (drop(), (heard = false), wait()),
      failed: () => ((heard = false), wait(HEAR_FAILED)),
    });
    wait();
  }
  function stop() {
    drop();
    clearTimeout(wd);
    unstream();
  }
  open(0, Date.now());
  return { stop, queued: () => queue.length, frame: () => raf !== 0, hearing: () => heard };
}
