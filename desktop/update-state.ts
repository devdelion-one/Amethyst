interface UpdateNow {
  status: string;
  next: string | null;
  stage: string;
  auto: boolean;
  started: string;
}

function settle(now: UpdateNow, next: string | null, asked = false, at = Date.now()) {
  const keep = { change: { checked: at }, get: false };
  if (now.status === 'downloading') return keep;
  const same = !next || next === now.next;
  if (now.status === 'ready' && (same || !(asked || now.auto))) return keep;
  if (now.status === 'failed' && now.stage === 'download' && same) return keep;
  const get = !!next && (now.auto || now.status === 'ready' || next === now.started);
  return { change: { status: next ? 'available' : 'idle', next, stage: '', error: '', checked: at }, get };
}

interface QuitDeps<S> {
  server: () => S | null;
  flush: () => void;
  ask: (s: S) => void;
  kill: (s: S) => void;
  installing: () => boolean;
  install: () => void;
  exit: () => void;
}

function quitter<S>({ server, flush, ask, kill, installing, install, exit }: QuitDeps<S>) {
  let quitting = false, slow: ReturnType<typeof setTimeout> | undefined;
  const start = () => {
    install();
    setTimeout(exit, 5000);
  };
  return {
    quitting: () => quitting,
    willQuit(e: { preventDefault(): void }) {
      flush();
      const s = server();
      if (!s) {
        clearTimeout(slow);
        if (!installing()) return;
        e.preventDefault();
        start();
        return;
      }
      e.preventDefault();
      if (quitting) return;
      quitting = true;
      ask(s);
      slow = setTimeout(() => {
        kill(s);
        if (!installing()) return exit();
        slow = setTimeout(start, 2000);
      }, 3000);
    },
  };
}

export { quitter, settle };
