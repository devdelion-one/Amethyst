import { pref } from '../base/prefs.ts';
import { agents, onAgents } from '../base/stream.ts';
import { AM } from '../base/util.ts';
import { POP, WIN } from '../base/windows.ts';

const was = new Map<string, string>();
let audio: AudioContext | null = null, last = 0;

function chime() {
  if (Date.now() - last < 1500) return;
  last = Date.now();
  try {
    audio ??= new AudioContext();
  } catch {
    return;
  }
  const ctx = audio;
  void ctx.resume?.();
  const out = ctx.createGain();
  out.gain.value = 0.09;
  out.connect(ctx.destination);
  [
    [659.25, 0],
    [987.77, 0.16],
  ].forEach(([f, d]) => {
    const at = ctx.currentTime + 0.02 + d;
    [
      [f, 1],
      [f * 2, 0.12],
    ].forEach(([hz, lv]) => {
      const o = ctx.createOscillator(), v = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = hz;
      v.gain.setValueAtTime(0.0001, at);
      v.gain.exponentialRampToValueAtTime(lv, at + 0.015);
      v.gain.exponentialRampToValueAtTime(0.0001, at + 1.1);
      o.connect(v).connect(out);
      o.start(at);
      o.stop(at + 1.15);
    });
  });
}

if (WIN === 1 && !POP)
  onAgents(() => {
    let ring = false;
    const now = new Set<string>();
    for (const a of agents.all.values()) {
      if (a.kind !== 'chat' || (a.am || 1) !== AM) continue;
      now.add(a.id);
      const before = was.get(a.id);
      if (before !== undefined && before !== 'done' && a.status === 'done') ring = true;
      was.set(a.id, a.status);
    }
    for (const id of was.keys()) if (!now.has(id)) was.delete(id);
    if (ring && pref('done:sound')) chime();
  });
