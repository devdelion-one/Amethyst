import { ask as askUser } from '../base/dialog.ts';
import { api } from '../base/model.ts';
import { agents } from '../base/stream.ts';
import { setSave, showErr, shortAgent } from '../base/util.ts';
import { refuse, tell } from '../base/notify.ts';
import { pref } from '../base/prefs.ts';
import { DECLINED, record, undoer } from '../base/undo.ts';
import type { Line } from './steps.ts';
import type { AgentCan } from '../base/types.ts';
import { andList, plural, upFirst } from '../base/words.ts';

type Mount = { restart: (resume?: string | null) => Promise<void>; put: (d: string) => void; id: () => string | null | undefined; from: (id: string | null) => string | null; used: () => boolean; tellTarget?: () => HTMLElement; cut: (box: Line, key?: string | null) => { rows: HTMLElement[]; prevAi: string | null }; restore: (rows: HTMLElement[], prevAi: string | null) => void };
type NewRec = { to: string | null | undefined; session: string | null | undefined; draft: string };
type RewindRec = { to: string | null | undefined; box: Line; rows: HTMLElement[]; prevAi: string | null; key?: string | null; text: string; undo: unknown; chat: unknown };
type RewindItem = { path: string; tick: boolean; how: string; why?: string; clash?: boolean };
type RewindCtx = {
  tab: () => { type: string; chat?: string | null };
  can: () => AgentCan;
  name: () => string;
  busy: () => boolean;
  behind: () => number;
  rewound: (box: Line, key?: string | null) => { rows: HTMLElement[]; prevAi: string | null };
  put: (text: string) => void;
  focus: () => void;
  from: (id: string | null) => void;
  tellTarget?: () => HTMLElement;
};

export const mounts = new Map<string | null | undefined, Mount>();
undoer('chatnew', {
  async undo(d: NewRec) {
    const m = mounts.get(d.to);
    if (!m) return false;
    if (m.used() && !(await askUser({ title: 'Go back to the chat before?', text: 'This chat ends (it stays in its history).', confirm: true }))) return DECLINED;
    await m.restart(d.session);
    m.put(d.draft);
    d.to = m.id();
  },
  async redo(d: NewRec) {
    const m = mounts.get(d.to);
    if (!m) return false;
    await m.restart();
    d.to = m.id();
  },
});
const unrewind = async (d: RewindRec, target?: HTMLElement) => {
  if (!d.undo && !d.chat) return true;
  try {
    await api('POST', '/api/agent/rewind/undo', { undo: d.undo, chat: d.chat });
    return true;
  } catch (e) {
    tell(target?.isConnected ? target : document.body, { title: "The files can't be put back", line: (e as Error).message, ms: 4000 });
    return false;
  }
};
undoer('rewind', {
  async undo(d: RewindRec) {
    const m = mounts.get(d.to);
    if (!m || !(await unrewind(d, m.tellTarget?.()))) return false;
    m.restore(d.rows, d.prevAi);
    m.put('');
  },
  async redo(d: RewindRec) {
    const m = mounts.get(d.to);
    if (!m || !(await unrewind(d, m.tellTarget?.()))) return false;
    const cut = m.cut(d.box, d.key);
    d.rows = cut.rows;
    d.prevAi = cut.prevAi;
    m.put(d.text);
  },
});

export function createRewind({ tab, can, name, busy, behind, rewound, put, focus }: RewindCtx) {
  async function rewind(box: Line, over: Element = box) {
    if (!can().rewind) return refuse(over, { title: `${name()} chats can't go back` });
    if (busy()) return refuse(over, { title: `${name()} is working`, line: 'Stop it first, then go back' });
    if (behind()) return refuse(over, { title: 'Its agents are still running', line: `Wait for them, or ask ${name()} to stop them, then go back` });
    const id = tab().chat;
    const plan = pref('rewind:files') ? await api('POST', '/api/agent/rewind', { id, messageId: box.aiBefore || null }).catch((e) => ({ none: e.message })) : { none: 'Bring files back when you go back in a chat is off, in Settings, Agents and chat, Providers and tools.' };
    const copied = !can().fork && !!box.aiBefore, short = shortAgent(name());
    const base = `The chat goes on from before it, with the message in the text box to change and send.${copied ? ` ${name()} can't cut its own chat, so it starts a fresh ${name()} session here that is given the messages before this one.` : ''}`;
    const items: RewindItem[] = plan.items || [];
    const unsure = items.filter((x) => !x.tick).length;
    const hasClash = items.some((x) => x.clash);
    const cant = (plan.cant || []).map((x: { path: string; why: string }) => `${x.path} (${x.why})`);
    const cantNote = cant.length ? `Can't bring back: ${cant.join(', ')}.` : '';
    const wtTip = plan.worktree ? '' : ' Next time, turn on Worktree before starting the chat for clean undo alongside other chats.';
    const others = (xs: string[]) => {
      const q = xs.map((t) => `"${t}"`);
      return q.length === 1 ? `Another chat is working in this folder: ${q[0]}.` : `${q.length} other chats are working in this folder: ${andList(q)}.`;
    };
    let asked;
    if (plan.none) {
      asked = askUser({ title: 'Go back to this message?', text: base, warn: [`The files stay as they are: ${plan.none}.`, cantNote].filter(Boolean).join(' '), confirm: true });
    } else if (!items.length) {
      asked = cant.length
        ? askUser({ title: 'Go back to this message?', text: base, warn: `No tracked files changed, but can't bring back: ${cant.join(', ')}. Those stay as they are.`, confirm: true })
        : askUser({ title: 'Go back to this message?', text: base, safe: 'No files changed since then. Safe to go back: nothing on disk will be touched.', confirm: true });
    } else if (plan.busy?.length) {
      const many = plan.busy.length > 1;
      asked = askUser({
        title: 'Go back to this message?',
        text: base,
        warn: [`${others(plan.busy)} Going back now edits the message and leaves files as they are. Wait for ${many ? 'them' : 'it'} or stop ${many ? 'them' : 'it'}, then go back to bring files back too.${wtTip}`, cantNote].filter(Boolean).join(' '),
        confirm: true,
      });
    } else {
      const warn = [
        unsure
          ? `${plural(unsure, 'file')} ${unsure > 1 ? 'are' : 'is'} unticked because other changes may be mixed in (hover the dot on each to see why). Leaving ${unsure > 1 ? 'them' : 'it'} unticked keeps ${unsure > 1 ? 'them' : 'it'} safe; ticking ${unsure > 1 ? 'them' : 'it'} can overwrite later or other-chat edits${hasClash ? ' (a conflicted file restores the whole file to before the turn, losing all later edits in it)' : ''}.${wtTip}`
          : '',
        cantNote,
      ].filter(Boolean).join(' ');
      asked = askUser({
        title: 'Go back to this message?',
        text: `${base} The ticked files go back to how they were then. Changes made after ${short}'s turns stay.`,
        ...(warn ? { warn } : { safe: "Safe to go back: only this chat's changes will be undone, and edits made after it stay." }),
        checks: { label: `files back as they were (${items.length})`, rows: true, open: true, items: items.map((x) => ({ id: x.path, group: x.tick ? `${short}'s changes` : 'check these', name: `${x.path}: ${x.how}`, on: x.tick, busy: x.why ? `Check this file\n${upFirst(x.why)}.` : '' })) },
        choices: [{ label: 'go back', value: true }],
      });
    }
    const ok = await asked;
    if (!ok) return;
    const picks = ok === true ? [] : ok.ticked;
    try {
      const session = agents.all.get(id!)?.session;
      const files = picks.length ? await api('POST', '/api/agent/rewind/files', { id, token: plan.token, picks }) : null;
      const fork = await api('POST', '/api/agent/fork', { id, messageId: box.aiBefore || null, inPlace: true });
      const cut = rewound(box, box.aiBefore || null);
      put(box.raw || '');
      focus();
      const done = files?.done.length || 0, skipped = files?.skipped || [];
      if (done || session || fork?.undo) record('rewind', done ? `went back to a message: ${plural(done, 'file')} back` : 'went back to a message', { to: tab().chat, box, rows: cut.rows, prevAi: cut.prevAi, key: box.aiBefore || null, text: box.raw || '', undo: files?.undo || null, chat: fork?.undo || null });
      const kept = items.length - picks.length;
      if (skipped.length) setSave(`${plural(skipped.length, 'file')} stayed as ${skipped.length > 1 ? 'they are' : 'it is'}: a link is on the way, or another repository (${skipped.slice(0, 3).join(', ')})`, true);
      else if (done) setSave(`${plural(done, 'file')} back${kept ? `, ${kept} kept as ${kept > 1 ? 'they are' : 'it is'}` : ''} (ctrl z undoes)`);
      else if (session || fork?.undo) setSave('went back to a message (ctrl z undoes)');
    } catch (e) {
      showErr(e);
    }
  }
  return rewind;
}
