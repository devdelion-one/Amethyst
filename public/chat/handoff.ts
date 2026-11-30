import { icon } from '../base/icon.ts';
import { fullPath, pathChip } from '../base/chattext.ts';
import type { ChatCtx } from '../base/chattext.ts';
import { esc } from '../base/text.ts';
import { api } from '../base/model.ts';
import { copy } from '../base/chips.ts';
import { AGENT_IDS } from '../base/agents.ts';
import { agentName, setSave, showErr } from '../base/util.ts';
import type { ChatEvent } from '../base/types.ts';

type HandItem = { who: 'user' | 'agent' | 'tool' | 'note'; by: string; text: string };
type HandParts = {
  from: string;
  to: string;
  rules: string | null;
  cwd: string;
  wt: { branch: string; root: string | null } | null;
  firstAsk?: string;
  files: string[];
  filesMore: number;
  failures?: string[];
  plan: { text: string; done: boolean; now: boolean }[];
  earlier: string;
  chat: HandItem[];
  since: boolean;
  cut: boolean;
  saved: string | null;
};
export type HandReply = { text: string; parts: HandParts };
type Hand = NonNullable<Extract<ChatEvent, { type: 'you' }>['handoff']>;
type HandsCtx = { log: HTMLElement; st: { pin(on: boolean): void; settle(): void }; chat: () => string | null | undefined; agent: () => string; where: () => ChatCtx };

export const handTip = (to: string, open: boolean) => (open ? `With the chat so far\nClick to fold what ${agentName(to)} was given.` : `With the chat so far\n${agentName(to)} got the chat so far with this message. Click to see what it was given.`);

const sec = (label: string, body: string) => `<div class="hof-sec"><span class="hof-k">${label}</span>${body}</div>`;
const chip = (p: string, c: ChatCtx, file = true) => pathChip(p, c, { full: fullPath(p, c), file });
const strip = (t: string) => {
  const s = t.replace(/^\((.*)\)$/s, '$1');
  return s.charAt(0).toUpperCase() + s.slice(1) + (/[.!?…]$/.test(s) ? '' : '.');
};

function chatHtml(p: HandParts) {
  const out: string[] = [];
  let open: string[] | null = null;
  const close = () => {
    if (open) out.push(`<div class="hof-msg">${open.join('')}</div>`);
    open = null;
  };
  for (const it of p.chat) {
    if (it.who === 'tool') {
      (open ||= []).push(`<div class="hof-st">${esc(it.text)}</div>`);
      continue;
    }
    close();
    if (it.who === 'note') out.push(`<div class="hof-nt">${esc(strip(it.text))}</div>`);
    else open = [`<div class="hof-w${it.who === 'user' ? ' u' : ''}">${it.who === 'user' ? 'You' : esc(it.by)}</div><p>${esc(it.text)}</p>`];
  }
  close();
  return out.join('');
}

function readHtml(p: HandParts, c: ChatCtx) {
  const to = esc(p.to), from = esc(p.from);
  const where = [`<div class="hof-chips">${chip(p.cwd, c, false)}${p.rules ? chip(p.rules, c) : ''}</div>`];
  if (p.wt) where.push(`<span class="hof-line">This is a git worktree on branch ${esc(p.wt.branch)}: it was told to work here, not in the main folder.</span>`);
  if (p.rules) where.push(`<span class="hof-line">It was told to read the project's rules first.</span>`);
  const parts = [sec('Where it works', where.join(''))];
  if (p.firstAsk) parts.push(sec('Original ask', `<p class="hof-sum">${esc(p.firstAsk)}</p>`));
  if (p.files.length) parts.push(sec('Files the chat changed', `<div class="hof-chips">${p.files.map((f) => chip(f, c)).join('')}</div>${p.filesMore ? `<span class="hof-line">and ${p.filesMore} more</span>` : ''}`));
  if (p.failures?.length) parts.push(sec('Unresolved failures', `<div class="hof-chat">${p.failures.map((f) => `<div class="hof-st">${esc(f)}</div>`).join('')}</div>`));
  if (p.plan.length) parts.push(sec('The last plan', `<div class="hof-plan">${p.plan.map((e) => `<div class="${e.done ? 'dn' : e.now ? 'nw' : 'td'}"><span class="hof-pm">${e.done ? '✓' : e.now ? '◐' : '○'}</span>${esc(e.text)}</div>`).join('')}</div>`));
  if (p.earlier) parts.push(sec(`Earlier, ${from}'s own summary`, `<p class="hof-sum">${esc(p.earlier)}</p>`));
  parts.push(sec(p.since ? `The chat since ${to} last took part` : 'The chat', p.chat.length ? `<div class="hof-chat">${chatHtml(p)}</div>` : `<span class="hof-line">Nothing happened in the chat since ${to} last took part.</span>`));
  const foot = p.saved ? `<div class="hof-foot">${p.cut ? 'Long parts were cut short. ' : ''}The whole chat is saved in ${chip(p.saved, c)}, and ${to} was told to read it if it needs more.</div>` : '';
  return parts.join('') + foot;
}

export function handCard(r: HandReply, c: ChatCtx, raw = false) {
  const p = r.parts, to = esc(p.to);
  const seg = `<span class="seg hof-seg" role="radiogroup" aria-label="how to show it"><button type="button" class="chip${raw ? '' : ' on'}" role="radio" aria-checked="${!raw}" data-hand-view="read">Read</button><button type="button" class="chip${raw ? ' on' : ''}" role="radio" aria-checked="${raw}" data-hand-view="raw">Exact text</button></span>`;
  const head = `<div class="hof-hd">${icon('agent')}<b>What ${to} was given</b><span class="grow"></span>${seg}<button type="button" class="hof-ib" data-hand-copy aria-label="copy the exact text">${icon('copy')}</button><button type="button" class="hof-ib" data-hand-x aria-label="close">×</button></div>`;
  const lead = `<p class="hof-lead">${to} had none of ${esc(p.from)}'s session, so this went ahead of your message. It was told to check the files itself, since they may have changed.</p>`;
  return `${head}${raw ? `<pre class="hof-raw">${esc(r.text)}</pre>` : lead + readHtml(p, c)}`;
}

export function createHands({ log, st, chat, agent, where }: HandsCtx) {
  async function copyAll(at: HTMLElement) {
    try {
      const r = await api('GET', `/api/agent/handoff?id=${encodeURIComponent(chat() as string)}&to=${AGENT_IDS.find((a) => a !== agent())}&all=1`);
      await copy(r.text, at);
      setSave('the chat copied as a handoff');
    } catch (e) {
      showErr(e);
    }
  }
  const hands = new WeakMap<HTMLElement, HandReply>();
  const handChip = (card: Element | null) => card?.previousElementSibling?.querySelector<HTMLElement>('.ch-hand') || null;
  function markHand(chip: HTMLElement, open: boolean) {
    const h = JSON.parse(chip.dataset.hand!);
    chip.classList.toggle('on', open);
    chip.setAttribute('aria-expanded', String(open));
    chip.title = handTip(h.to, open);
  }
  function foldHand(card: HTMLElement, focus = true) {
    const chip = handChip(card), msg = card.previousElementSibling;
    const fold = () => {
      card.remove();
      if (!chip) return;
      markHand(chip, false);
      if (focus) chip.focus({ preventScroll: true });
    };
    if (msg) handStill(msg, fold);
    else fold();
  }
  async function toggleHand(chip: HTMLElement) {
    const msg = chip.closest<HTMLElement>('.ch-you');
    if (!msg) return;
    const had = msg.nextElementSibling as HTMLElement | null;
    if (had?.classList.contains('hof')) return foldHand(had);
    if (chip.dataset.busy) return;
    const h: Hand & { at: number } = JSON.parse(chip.dataset.hand!);
    chip.dataset.busy = '1';
    let r: HandReply;
    try {
      r = await api('GET', `/api/agent/handoff?id=${encodeURIComponent(chat() as string)}&to=${h.to}&from=${h.from}&since=${h.since}&before=${h.at}`);
    } catch (e) {
      return showErr(e);
    } finally {
      delete chip.dataset.busy;
    }
    if (!msg.isConnected || (msg.nextElementSibling as HTMLElement | null)?.classList.contains('hof')) return;
    const card = document.createElement('div');
    card.className = 'hof';
    card.setAttribute('role', 'region');
    card.setAttribute('aria-label', `what ${agentName(h.to)} was given`);
    hands.set(card, r);
    card.innerHTML = handCard(r, where());
    handStill(msg, () => msg.after(card));
    markHand(chip, true);
  }
  function handStill(at: Element, fn: () => void) {
    const y = at.getBoundingClientRect().top;
    fn();
    st.pin(false);
    st.settle();
    log.scrollTop += at.getBoundingClientRect().top - y;
  }
  function handView(card: HTMLElement, raw: boolean) {
    const r = hands.get(card);
    if (!r) return;
    handStill(card, () => {
      card.innerHTML = handCard(r, where(), raw);
      card.querySelector<HTMLElement>(`[data-hand-view="${raw ? 'raw' : 'read'}"]`)?.focus({ preventScroll: true });
    });
  }
  function click(b: HTMLElement) {
    const d = b.dataset;
    if (d.hand != null) return void toggleHand(b), true;
    if (d.handView) return handView(b.closest<HTMLElement>('.hof')!, d.handView === 'raw'), true;
    if (d.handCopy != null) return void copy(hands.get(b.closest<HTMLElement>('.hof')!)?.text || '', b), true;
    if (d.handX != null) return foldHand(b.closest<HTMLElement>('.hof')!), true;
    return false;
  }
  function key(e: KeyboardEvent) {
    const card = e.key === 'Escape' && (e.target as Element).closest?.<HTMLElement>('.hof');
    if (!card) return;
    e.preventDefault();
    e.stopPropagation();
    foldHand(card);
  }
  return { sel: '[data-hand],[data-hand-view],[data-hand-copy],[data-hand-x]', click, key, copyAll };
}
