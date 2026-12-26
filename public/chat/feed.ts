import { count } from '../base/hitch.ts';
import { follow as stream } from '../base/stream.ts';
import type { ChatEvent } from '../base/types.ts';

const SHOW_MS = 15000;

type FeedOpts = {
  draws: { events: number; frames: number };
  current: () => string | null;
  hidden?: () => boolean;
  low?: () => boolean;
  onFirst: () => void;
  onEvents: (evs: ChatEvent[]) => void;
  onUnheard: () => void;
};
export type Feed = ReturnType<typeof createFeed>;

export function createFeed(id: string, { draws, current, hidden, low, onFirst, onEvents, onUnheard }: FeedOpts) {
  let queue: ChatEvent[] = [], raf = 0, heard = false, banner = 0;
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
  const arm = () => {
    clearTimeout(banner);
    banner = window.setTimeout(() => !heard && current() === id && onUnheard(), SHOW_MS);
  };
  const on = (ev: ChatEvent) => {
    draws.events++;
    if (!heard) {
      heard = true;
      clearTimeout(banner);
      drop();
      onFirst();
    }
    queue.push(ev);
    if (hidden?.()) return void count('hidden-hold');
    if (document.hidden) draw();
    else raf ||= requestAnimationFrame(draw);
  };
  const flush = () => {
    if (!queue.length || hidden?.()) return false;
    count('hidden-flush');
    draw();
    return true;
  };
  const unstream = stream({ chat: id }, on, {
    again: () => (drop(), (heard = false), arm()),
    failed: () => ((heard = false), arm()),
    low,
  });
  arm();
  function stop() {
    drop();
    clearTimeout(banner);
    unstream();
  }
  return { stop, flush, boost: () => unstream.boost(), queued: () => queue.length, frame: () => raf !== 0, hearing: () => heard };
}
