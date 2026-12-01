import { due } from './usage-state.ts';
import type { Usage } from './usage-state.ts';
import type { App, IpcMain, PowerMonitor } from 'electron';

export type PingState = { usage?: Usage };
interface PingDeps {
  app: App;
  ipcMain: IpcMain;
  powerMonitor: PowerMonitor;
  ours: (url: string) => boolean;
  state: PingState;
  save: () => void;
  tell: (channel: string, value: unknown) => void;
}

const PING = 'https://amethyst.run/ping';

export default function pings({ app, ipcMain, powerMonitor, ours, state, save, tell }: PingDeps) {
  let pinging = false;
  const usageNow = () => {
    const u: Usage = state.usage || {};
    return { on: u.on ?? null, asked: !!u.asked, sent: u.sent || null, version: app.getVersion(), dev: !app.isPackaged, to: PING };
  };
  const tellUsage = () => tell('usage', usageNow());
  async function ping() {
    if (!app.isPackaged || pinging) return;
    const d = due(state.usage || {}, app.getVersion());
    if (!d) return;
    pinging = true;
    try {
      const r = await fetch(`${PING}?${d.query}`, { method: 'POST', signal: AbortSignal.timeout(10000) });
      if (r.ok) {
        state.usage = { ...state.usage, ...d.next, sent: { at: Date.now(), query: d.query } };
        save();
        tellUsage();
      }
    } catch {
    } finally {
      pinging = false;
    }
  }
  const usageAsks = {
    state: usageNow,
    set: ({ on, asked }: { on?: boolean | null; asked?: boolean } = {}) => {
      const u: Usage = { ...state.usage };
      if (on === true || on === false) u.on = on;
      if (on === true || on === false || asked) u.asked = true;
      state.usage = u;
      save();
      tellUsage();
      if (u.on) ping();
      return usageNow();
    },
  };
  for (const [name, fn] of Object.entries(usageAsks)) ipcMain.handle('usage-' + name, (e, a) => (ours(e.senderFrame?.url || '') ? fn(a) : null));

  return {
    start() {
      ping();
      setInterval(ping, 60 * 60 * 1000);
      powerMonitor.on('resume', ping);
    },
  };
}
