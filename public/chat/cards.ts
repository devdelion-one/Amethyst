import { icon } from '../base/icon.ts';
import { api } from '../base/model.ts';
import { showErr } from '../base/util.ts';
import { esc } from '../base/text.ts';
import { answersOf, askCard, fieldsOf, inputHtml, isDestructiveAsk, readyOf } from '../base/asks.ts';
import type { Field } from '../base/asks.ts';
import { diffText } from '../base/chattext.ts';
import { inIosApp, postIos } from '../base/ios.ts';
import { tell } from '../base/notify.ts';
import { bound, show } from '../base/binds.ts';
import { heldKey, onScreen, watchKeys } from '../base/settle.ts';
import type { AskId, ChatEvent } from '../base/types.ts';
import { diffBtn } from './steps.ts';
import type { Line, Part, Step } from './steps.ts';

type AskEvent = Extract<ChatEvent, { type: 'ask' }>;
type FormEvent = Extract<AskEvent, { form: object }>;
export type AskLine = Line & { mark: Line; askId: AskId; what?: string; toolId?: string; fields?: Field[] };
type CardsCtx = {
  line: (cls: string, html: string) => Line;
  state: (s: string, cls?: string) => void;
  tools: Map<string, Step>;
  asks: Map<AskId, AskLine>;
  dock: HTMLElement;
  chat: () => string | null | undefined;
  backToEnd: () => void;
  input: { value: string; contains(n: Node | null): boolean };
  brief: (id: string, text: string) => boolean;
};

export function createCards({ line, state, tools, asks, dock, chat, backToEnd, input, brief }: CardsCtx) {
  let wantQuestionUntil = 0, wantQuestionBox: Element | null = null;
  function wantQuestion(wait: number, box: Element | null) {
    wantQuestionUntil = wait ? performance.now() + wait : 0;
    wantQuestionBox = box;
  }
  function onQuestionMounted() {
    if (!wantQuestionUntil) return;
    const ok = performance.now() < wantQuestionUntil && (document.activeElement === wantQuestionBox || input.contains(document.activeElement));
    wantQuestionUntil = 0;
    wantQuestionBox = null;
    if (ok) toQuestion();
  }
  function place(html: string, own: Omit<AskLine, keyof Line | 'mark'>): AskLine {
    const mark = line('ch-note', '');
    mark.hidden = true;
    const row = Object.assign(document.createElement('div'), { mark, ...own });
    row.className = 'ch-ask';
    row.innerHTML = html;
    dock.append(row);
    dock.hidden = false;
    return row;
  }
  const armTimers = new WeakMap<HTMLButtonElement, number>();
  const isRejectOpt = (kind: string, name: string) => kind === 'reject_once' || kind === 'reject_always' || /^(?:deny|reject|cancel|no)$/i.test(name.trim());
  function ask(ev: AskEvent) {
    if (ev.form) return askForm(ev);
    const tc = ev.toolCall || {}, t = tools.get(tc.toolCallId), { q, what, why, input: args } = askCard(ev, t?.data);
    const opts = ev.options.map((o: { kind: string; optionId: string; name: string }, i: number) => `<button type="button" class="${o.kind === 'allow_once' ? 'p' : ''}${isRejectOpt(o.kind, o.name) ? ' rej' : ''}" data-opt="${esc(o.optionId)}" data-kind="${esc(o.kind || '')}"><span class="n">${i + 1}</span>${esc(o.name)}</button>`).join('');
    const holder = { diffs: (tc.content || []).filter((c: Part) => c.type === 'diff') };
    const files = holder.diffs.map((c: Part) => `<div class="ch-filewrap"><div class="ch-fileline"><span class="ch-file lk-chip lk lk-file" data-chopen="${esc(c.path)}">${icon('file')}${esc(c.path)}</span>${diffBtn(holder, c)}<button type="button" class="ch-mini ph-diff-btn" data-ph-diff="${holder.diffs.indexOf(c)}">diff</button></div><pre class="ch-diff ph-inline-diff" hidden></pre></div>`).join('');
    const row = place(`<div class="ask-h"><span class="q">${q}</span>${why ? `<span class="why">${esc(why)}</span>` : ''}</div><pre class="ask-cmd">${esc(what)}${inputHtml(args)}</pre>${files}<div class="row">${opts}</div>`, { askId: ev.ask, what, toolId: tc.toolCallId });
    row.diffs = holder.diffs;
    row.dataset.ask = '';
    row.dataset.danger = isDestructiveAsk(q, what) ? '1' : '';
    if (t) t.row.hidden = true;
    asks.set(ev.ask, row);
    watchKeys(row, '[data-opt]');
    state('waiting for you', 'warn');
    onQuestionMounted();
  }

  function askForm(ev: FormEvent) {
    const { message, schema } = ev.form, t = tools.get(ev.toolCall?.toolCallId);
    const fields = fieldsOf(schema);
    const part = (f: Field) => {
      const head = f.other || !(f.title || f.description) ? '' : `<span class="t"><b>${esc(f.title || '')}</b> ${esc(f.description || '')}</span>`;
      const body = f.choices
        ? `<div class="ask-opts">${f.choices.map((o: { const: unknown; title?: string; description?: string }, i) => `<button type="button" data-pick="${i}"><span class="n">${i + 1}</span><span>${esc(o.title ?? String(o.const))}${o.description && o.description !== o.title ? ` <span class="d">${esc(o.description)}</span>` : ''}</span></button>`).join('')}</div>`
        : `<input type="text" autocomplete="off" spellcheck="false" placeholder="${f.other ? 'other: type your own answer' : 'your answer'}">`;
      return `<div class="ask-q" data-k="${esc(f.key)}">${head}${body}</div>`;
    };
    const row = place(`<div class="ask-h"><span class="why">${esc(message || 'The agent asks')}</span></div>${fields.map(part).join('')}<div class="row"><button type="button" class="p" data-send-answer>send answer</button></div>`, { askId: ev.ask, what: message || 'a question', toolId: ev.toolCall?.toolCallId, fields });
    row.dataset.ask = '';
    row.addEventListener('input', () => formReady(row));
    formReady(row);
    if (t) t.row.hidden = true;
    asks.set(ev.ask, row);
    watchKeys(row, '[data-pick]');
    state('waiting for you', 'warn');
    onQuestionMounted();
  }
  const partOf = (row: Line, f: Field) => [...row.querySelectorAll<HTMLElement>('.ask-q')].find((q) => q.dataset.k === f.key)!;
  const formAnswers = (row: AskLine) => answersOf(row.fields!, (f: Field) => (f.choices ? [...partOf(row, f).querySelectorAll<HTMLElement>('.p')].map((b) => +b.dataset.pick!) : partOf(row, f).querySelector('input')!.value));
  function formReady(row: AskLine) {
    row.querySelector<HTMLButtonElement>('[data-send-answer]')!.disabled = !readyOf(row.fields!, formAnswers(row));
  }
  function pickChoice(b: HTMLElement) {
    const q = b.closest<HTMLElement>('.ask-q')!, row = b.closest<AskLine>('[data-ask]')!;
    const many = row.fields!.find((f) => f.key === q.dataset.k)!.many;
    if (many) b.classList.toggle('p');
    else q.querySelectorAll('[data-pick]').forEach((x) => x.classList.toggle('p', x === b));
    formReady(row);
  }
  function answered(ev: { ask: AskId; optionId?: string | null }) {
    const row = asks.get(ev.ask);
    asks.delete(ev.ask);
    const held = row?.contains(document.activeElement) ? row.closest<HTMLElement>('.chat') : null;
    queueMicrotask(() => held && !held.contains(document.activeElement) && held.focus({ preventScroll: true }));
    if (!row) return;
    const t = tools.get(row.toolId!), mark = row.mark;
    row.remove();
    dock.hidden = !dock.childElementCount;
    if (t) {
      t.row.hidden = false;
      mark?.remove();
    } else if (brief(row.toolId || '', row.what || '')) mark?.remove();
    else if (mark) {
      mark.hidden = false;
      mark.classList.add('one');
      mark.textContent = `${ev.optionId ? 'Answered' : 'Cancelled'}: ${(row.what || '').split('\n')[0]}`;
    }
  }
  const optsOf = (row: AskLine, from?: Element | null) => {
    if (!row.fields) return [...row.querySelectorAll<HTMLElement>('[data-opt]')];
    const lists = [...row.querySelectorAll('.ask-opts')];
    const list = from?.closest('.ask-opts') || lists.find((l) => !l.querySelector('.p')) || lists.at(-1);
    return [...(list?.querySelectorAll<HTMLElement>('[data-pick]') || [])];
  };
  function waiting() {
    const all = [...asks.values()].filter((r) => r.isConnected);
    return all.find((r) => onScreen(optsOf(r)[0])) || all.at(-1);
  }
  function toQuestion() {
    const row = waiting(), b = row && optsOf(row)[0];
    if (!b) return false;
    b.scrollIntoView({ block: 'nearest' });
    b.focus({ preventScroll: true });
    return true;
  }
  function key(e: KeyboardEvent) {
    const digit = asks.size && /^[1-9]$/.test(e.key) && !e.ctrlKey && !e.altKey && !e.metaKey;
    if (digit && input.contains(e.target as Node)) {
      if (!input.value) tell([...asks.values()].at(-1)!, { title: 'Digits are typed in the box', line: bound('boxKey') ? `${show(bound('boxKey')) === 'ctrl ctrl' ? 'Press ctrl twice' : show(bound('boxKey'))}: go to the question, then 1-9 answer it` : 'Click outside the box, then 1-9 answer it', ms: 2500 });
      return true;
    }
    const own = (e.target as HTMLElement).closest?.<AskLine>('[data-ask]');
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && own && asks.has(own.askId) && (e.target as HTMLElement).matches('[data-opt], [data-pick]')) {
      const bs = optsOf(own, e.target as Element), i = bs.indexOf(e.target as HTMLElement);
      e.preventDefault();
      bs[(i + (e.key === 'ArrowRight' ? 1 : -1) + bs.length) % bs.length]?.focus();
      return true;
    }
    if (digit && !(e.target as HTMLElement).closest('.si-way, .ask-q input, .ch-find')) {
      const target = (row: AskLine) => optsOf(row, row === own ? (e.target as Element) : null)[+e.key - 1];
      const all = [...asks.values()], row = own && asks.has(own.askId) ? own : all.find((r) => onScreen(target(r))) || all[0];
      const b = target(row);
      if (b) {
        e.preventDefault();
        e.stopPropagation();
        if (!heldKey(row, b)) b.click();
      }
      return true;
    }
    if (e.key === 'Enter' && (e.target as HTMLElement).closest('.ask-q input')) {
      e.preventDefault();
      (e.target as HTMLElement).closest('[data-ask]')!.querySelector<HTMLElement>('[data-send-answer]')!.click();
      return true;
    }
    return false;
  }
  function click(d: DOMStringMap, b: HTMLButtonElement) {
    if (d.phDiff != null) {
      const row = b.closest<AskLine>('[data-ask]')!;
      const c = row.diffs?.[+d.phDiff];
      const pre = b.closest('.ch-filewrap')?.querySelector<HTMLElement>('.ph-inline-diff');
      if (c && pre) {
        pre.hidden = !pre.hidden;
        if (!pre.hidden && !pre.dataset.ready) {
          pre.innerHTML = diffText(c.oldText, c.newText);
          pre.dataset.ready = '1';
        }
        b.textContent = pre.hidden ? 'diff' : 'hide diff';
      }
      return true;
    }
    if (d.pick != null) {
      if (b.closest('.ask-q')) pickChoice(b);
      return true;
    }
    if (d.sendAnswer != null) {
      const row = b.closest<AskLine>('[data-ask]')!;
      b.disabled = true;
      backToEnd();
      const id = chat();
      api('POST', '/api/agent/answer', { id, ask: row.askId, content: formAnswers(row) })
        .then(() => {
          if (inIosApp()) postIos('haptic', { kind: 'success' });
          window.dispatchEvent(new CustomEvent('am:answered', { detail: { id, ask: row.askId } }));
        })
        .catch((err) => {
          formReady(row);
          showErr(err);
        });
      return true;
    }
    if (d.opt) {
      const row = b.closest<AskLine>('[data-ask]')!;
      if (document.documentElement.classList.contains('phone') && row.dataset.danger === '1' && !b.classList.contains('rej')) {
        if (!b.classList.contains('ph-arm')) {
          b.dataset.orig = b.innerHTML;
          b.textContent = 'Tap again to run';
          b.classList.add('ph-arm');
          if (inIosApp()) postIos('haptic', { kind: 'warning' });
          const timer = window.setTimeout(() => {
            b.classList.remove('ph-arm');
            if (b.dataset.orig != null) b.innerHTML = b.dataset.orig;
            armTimers.delete(b);
          }, 3000);
          armTimers.set(b, timer);
          return true;
        }
        const timer = armTimers.get(b);
        if (timer) clearTimeout(timer);
        armTimers.delete(b);
        b.classList.remove('ph-arm');
        if (b.dataset.orig != null) b.innerHTML = b.dataset.orig;
      }
      backToEnd();
      const id = chat();
      api('POST', '/api/agent/answer', { id, ask: row.askId, optionId: d.opt })
        .then(() => {
          if (inIosApp()) postIos('haptic', { kind: 'success' });
          window.dispatchEvent(new CustomEvent('am:answered', { detail: { id, ask: row.askId } }));
        })
        .catch(showErr);
      return true;
    }
    return false;
  }
  return { ask, answered, key, sel: '[data-opt],[data-pick],[data-send-answer],[data-ph-diff]', click, toQuestion, wantQuestion };
}
