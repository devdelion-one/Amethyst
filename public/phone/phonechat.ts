import { agentShort } from '../base/agentmenu.ts';
import { answersOf, askCard, fieldsOf, inputHtml, isDestructiveAsk, readyOf } from '../base/asks.ts';
import type { Field } from '../base/asks.ts';
import { diffText } from '../base/chattext.ts';
import { copy, IMG_TYPES, readB64 } from '../base/chips.ts';
import { icon } from '../base/icon.ts';
import { inIosApp, iosMicCancel, iosMicStart, iosMicStop, onIosVoice, postIos } from '../base/ios.ts';
import { pjMark, workGem } from '../base/kinds.ts';
import { IMG_MD } from '../base/links.ts';
import { markdown } from '../base/markdown.ts';
import { api } from '../base/model.ts';
import { follow } from '../base/stream.ts';
import type { Agent } from '../base/stream.ts';
import { esc } from '../base/text.ts';
import { TOOL_IC } from '../base/tools.ts';
import type { AskCard, ChatEvent } from '../base/types.ts';
import { quietly } from '../base/util.ts';

export type DiffPart = { type: string; path: string; oldText?: string | null; newText?: string | null };

export type AskCardOpts = {
  chatId: string;
  pid: string;
  wid: string;
  ask: AskCard;
  diffs?: DiffPart[];
  inline?: boolean;
  onAnswered?: () => void;
  onOpenChat?: () => void;
};

const CHEV = '<svg class="ph-chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg>';
const BACK = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 4l-6 6 6 6"/></svg>';
const VERB: Record<string, string> = { read: 'Read', edit: 'Edit', delete: 'Delete', move: 'Move', search: 'Search', execute: 'Ran', think: 'Think', fetch: 'Fetch', switch_mode: 'Mode', other: 'Tool' };

const isRejectOpt = (kind?: string, name = '') =>
  kind === 'reject_once' || kind === 'reject_always' || /^(?:deny|reject|cancel|no)$/i.test(name.trim());

const toolOf = (program?: string) => (program && TOOL_IC[program] ? program : 'claude');

const phoneImgUrl = (rel: string, pid: string, wid: string) => {
  const m = /^\.amethyst\/images\/([^/]+)$/.exec(rel);
  return m
    ? `/api/img?name=${encodeURIComponent(m[1])}&v=1&w=${encodeURIComponent(wid)}&p=${encodeURIComponent(pid)}`
    : '';
};

export function renderAskCard(opts: AskCardOpts): HTMLElement {
  const { chatId, pid, wid, ask, diffs = [], inline = false } = opts;
  const el = document.createElement('div');
  el.className = 'ph-ask';
  let busy = false;
  let armed: HTMLButtonElement | null = null;
  let armT = 0;

  const errEl = document.createElement('div');
  errEl.className = 'ph-ask-err';
  errEl.hidden = true;

  const showError = (msg: string) => {
    errEl.textContent = msg;
    errEl.hidden = !msg;
  };

  const disarm = () => {
    clearTimeout(armT);
    if (!armed) return;
    if (armed.dataset.orig != null) armed.textContent = armed.dataset.orig;
    armed.classList.remove('arm');
    armed = null;
  };

  const submit = (body: Record<string, unknown>, onFail?: () => void) => {
    if (busy) return;
    busy = true;
    showError('');
    el.querySelectorAll('button').forEach((b) => (b.disabled = true));
    api('POST', '/api/agent/answer', { id: chatId, ask: ask.id, ...body }, pid, wid)
      .then(() => {
        if (inIosApp()) postIos('haptic', { kind: 'success' });
        opts.onAnswered?.();
      })
      .catch((err) => {
        busy = false;
        el.querySelectorAll('button').forEach((b) => (b.disabled = false));
        onFail?.();
        showError((err as Error)?.message || 'Could not send answer.');
      });
  };

  if (ask.form) {
    const fields = fieldsOf(ask.form.schema);
    const partsHtml = fields
      .map((f) => {
        const head = f.other || !(f.title || f.description)
          ? ''
          : `<div class="ph-ask-pt"><b>${esc(f.title || '')}</b> ${esc(f.description || '')}</div>`;
        const body = f.choices
          ? `<div class="ph-ask-choices">${f.choices
              .map(
                (o, i) =>
                  `<button type="button" class="ph-ask-choice" data-pick="${i}"><span>${esc(o.title ?? String(o.const))}${o.description && o.description !== o.title ? `<span class="d">${esc(o.description)}</span>` : ''}</span></button>`,
              )
              .join('')}</div>`
          : `<input type="text" class="ph-ask-in" autocomplete="off" spellcheck="false" placeholder="${f.other ? 'Type your own answer' : 'Your answer'}">`;
        return `<div class="ph-ask-part" data-k="${esc(f.key)}">${head}${body}</div>`;
      })
      .join('');
    el.innerHTML = `<div class="ph-ask-q">${esc(ask.form.message || 'The agent asks')}</div>${partsHtml}<div class="ph-ask-foot">${inline ? '<button type="button" class="ph-ask-open" data-ask-open>Open chat</button>' : '<span></span>'}<button type="button" class="ph-ask-send" data-ask-send disabled>Send answer</button></div>`;
    el.append(errEl);

    const partOf = (f: Field) => [...el.querySelectorAll<HTMLElement>('.ph-ask-part')].find((p) => p.dataset.k === f.key)!;
    const got = () =>
      answersOf(fields, (f) =>
        f.choices
          ? [...partOf(f).querySelectorAll<HTMLElement>('.ph-ask-choice.sel')].map((b) => +b.dataset.pick!)
          : partOf(f).querySelector('input')!.value,
      );
    const sendBtn = el.querySelector<HTMLButtonElement>('[data-ask-send]')!;
    const syncReady = () => {
      sendBtn.disabled = busy || !readyOf(fields, got());
    };
    el.addEventListener('input', syncReady);
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = (e.target as HTMLElement).closest('button');
      if (!b || busy) return;
      if (b.dataset.askOpen != null) {
        opts.onOpenChat?.();
        return;
      }
      if (b.dataset.askSend != null) {
        if (readyOf(fields, got())) submit({ content: got() }, syncReady);
        return;
      }
      if (b.dataset.pick != null) {
        const part = b.closest<HTMLElement>('.ph-ask-part')!;
        const f = fields.find((x) => x.key === part.dataset.k);
        if (f?.many) b.classList.toggle('sel');
        else part.querySelectorAll('[data-pick]').forEach((x) => x.classList.toggle('sel', x === b));
        syncReady();
      }
    });
    syncReady();
    return el;
  }

  const danger = isDestructiveAsk(ask.q || '', ask.what || '');
  const files = ask.files || [];
  const filesHtml = files.length
    ? `<div class="ph-ask-files">${files
        .map((f, i) => {
          const stat = `${f.add ? `<span class="add">+${f.add}</span>` : ''}${f.del ? `<span class="del">-${f.del}</span>` : ''}${f.fresh ? '<span>new</span>' : ''}`;
          const diffBtn = diffs[i] ? `<button type="button" class="ph-diff-btn" data-ask-diff="${i}">diff</button>` : '';
          return `<div class="ph-ask-file"><div class="ph-ask-frow"><span class="ph-ask-fpath">${esc(f.path)}</span><span class="ph-ask-stat">${stat}</span>${diffBtn}</div><pre class="pc-diff" hidden></pre></div>`;
        })
        .join('')}</div>`
    : '';
  const cmdHtml = ask.what ? `<pre class="ph-ask-cmd">${esc(ask.what)}${inputHtml(ask.input)}</pre>` : '';
  const optsHtml = (ask.options || [])
    .map((o) => {
      const cls = `${o.kind === 'allow_once' ? ' p' : ''}${isRejectOpt(o.kind, o.name) ? ' rej' : ''}`;
      return `<button type="button" class="ph-ask-opt${cls}" data-ask-opt="${esc(o.optionId)}" data-rej="${isRejectOpt(o.kind, o.name) ? '1' : ''}">${esc(o.name)}</button>`;
    })
    .join('');
  el.innerHTML = `<div class="ph-ask-q">${esc(ask.q || 'Allow this?')}${ask.why ? `<div class="ph-ask-why">${esc(ask.why)}</div>` : ''}</div>${cmdHtml}${filesHtml}<div class="ph-ask-opts">${optsHtml}</div>${inline ? '<div class="ph-ask-foot"><button type="button" class="ph-ask-open" data-ask-open>Open chat</button></div>' : ''}`;
  el.append(errEl);

  el.addEventListener('click', (e) => {
    e.stopPropagation();
    const b = (e.target as HTMLElement).closest('button');
    if (!b || busy) return;
    if (b.dataset.askOpen != null) {
      opts.onOpenChat?.();
      return;
    }
    if (b.dataset.askDiff != null) {
      const i = +b.dataset.askDiff;
      const d = diffs[i];
      const pre = b.closest('.ph-ask-file')?.querySelector<HTMLElement>('.pc-diff');
      if (d && pre) {
        pre.hidden = !pre.hidden;
        if (!pre.hidden && !pre.dataset.ready) {
          pre.innerHTML = diffText(d.oldText, d.newText);
          pre.dataset.ready = '1';
        }
        b.textContent = pre.hidden ? 'diff' : 'hide';
      }
      return;
    }
    if (b.dataset.askOpt) {
      if (danger && b.dataset.rej !== '1') {
        if (b !== armed) {
          disarm();
          b.dataset.orig = b.textContent || '';
          b.textContent = 'Tap again to run';
          b.classList.add('arm');
          armed = b;
          if (inIosApp()) postIos('haptic', { kind: 'warning' });
          armT = window.setTimeout(disarm, 3000);
          return;
        }
        disarm();
      }
      submit({ optionId: b.dataset.askOpt });
    }
  });

  return el;
}

type ToolItem = {
  id: string;
  thought?: string;
  data: Record<string, any>;
  out?: string;
  live?: string;
};

type Block =
  | { kind: 'you'; text: string; images: string[]; qid?: string }
  | { kind: 'ai'; text: string }
  | { kind: 'tools'; items: ToolItem[] }
  | { kind: 'note'; cls: string; text: string };

type PendingImg = { path: string; preview: string; name: string };
type QueuedItem = { qid: string; text: string };

export type PhoneChatCallbacks = {
  onBack: () => void;
  onTitle: (id: string, title: string) => void;
  onAnswered: (chatId: string) => void;
  onOpenNext: (id: string) => void;
  onLightbox: (src: string) => void;
};

async function canvasJpeg(file: Blob): Promise<{ mimeType: string; data: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => {
      const el = new Image();
      el.onload = () => ok(el);
      el.onerror = () => fail(new Error('Could not read image'));
      el.src = url;
    });
    const max = 2048;
    const scale = Math.min(1, max / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    canvas.height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Image conversion unavailable');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.88));
    if (!blob) throw new Error('Image conversion failed');
    return { mimeType: 'image/jpeg', data: await readB64(blob) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function normalizeImage(file: File): Promise<{ name: string; mimeType: string; data: string }> {
  const name = file.name || `paste-${Date.now()}.jpg`;
  if (IMG_TYPES.has(file.type) && file.size <= 4.5 * 1024 * 1024) {
    return { name, mimeType: file.type, data: await readB64(file) };
  }
  const conv = await canvasJpeg(file);
  return { name: name.replace(/\.[^.]*$/, '') + '.jpg', ...conv };
}

function summarizeTools(items: ToolItem[]): string {
  let reads = 0;
  let edits = 0;
  let runs = 0;
  let thoughts = 0;
  let other = 0;
  for (const it of items) {
    if (it.thought != null) thoughts++;
    else if (it.data.kind === 'read' || it.data.kind === 'search') reads++;
    else if (it.data.kind === 'edit' || it.data.kind === 'delete' || it.data.kind === 'move') edits++;
    else if (it.data.kind === 'execute') runs++;
    else other++;
  }
  const parts: string[] = [];
  if (reads) parts.push(`Read ${reads} ${reads === 1 ? 'file' : 'files'}`);
  if (edits) parts.push(`Edited ${edits} ${edits === 1 ? 'file' : 'files'}`);
  if (runs) parts.push(`Ran ${runs} ${runs === 1 ? 'command' : 'commands'}`);
  if (other) parts.push(`${other} ${other === 1 ? 'step' : 'steps'}`);
  if (!parts.length && thoughts) return 'Thinking';
  return parts.join(', ') || 'Activity';
}

function stepLabel(it: ToolItem): string {
  const d = it.data;
  if (d.kind === 'execute') return String(d.rawInput?.description || d.rawInput?.command || d.title || 'command');
  const loc = d.locations?.[0]?.path || (d.content || []).find((c: any) => c?.type === 'diff')?.path || '';
  if (loc) return String(loc).split(/[\\/]/).pop() || String(loc);
  return String(d.title || d.name || '');
}

function stepOut(it: ToolItem): string {
  const raw = it.out ?? it.live ?? (it.data.content || [])
    .filter((c: any) => c?.type === 'content' && c.content?.type === 'text')
    .map((c: any) => String(c.content.text || '').replace(/^```\w*\n([\s\S]*?)\n?```\s*$/, '$1'))
    .join('\n');
  return String(raw || '').trim().slice(-4000);
}

export function createPhoneChat(host: HTMLElement, cb: PhoneChatCallbacks) {
  host.innerHTML = `
    <header class="ph-head">
      <button type="button" class="ph-back" data-pc-back aria-label="back to chats">${BACK}</button>
      <div class="ph-tt"><b></b><span></span></div>
      <span class="ph-ag"></span>
    </header>
    <div class="pc-wrap">
      <div class="pc-feed"></div>
      <button type="button" class="pc-jump" data-pc-jump hidden>${icon('down')}<span>Latest</span></button>
    </div>
    <div class="pc-dock">
      <div class="pc-queue" hidden></div>
      <div class="pc-dock-ask" hidden></div>
      <div class="ph-triage" hidden></div>
    </div>
    <div class="pc-comp">
      <div class="pc-err" hidden></div>
      <div class="pc-pillbox">
        <div class="pc-previews" hidden></div>
        <textarea class="pc-ta" rows="1" placeholder="Message…" enterkeyhint="send"></textarea>
        <div class="pc-bar">
          <input type="file" class="pc-file" accept="image/*" multiple hidden>
          <button type="button" class="pc-attach" data-pc-attach aria-label="attach image">${icon('image')}</button>
          <span class="pc-spacer"></span>
          <button type="button" class="pc-mic" data-pc-mic aria-label="voice input">${icon('mic')}</button>
          <button type="button" class="pc-stop" data-pc-stop aria-label="stop" hidden>${icon('stop')}</button>
          <button type="button" class="pc-send" data-pc-send aria-label="send" disabled>${icon('send')}</button>
        </div>
      </div>
    </div>`;

  const headTitle = host.querySelector<HTMLElement>('.ph-tt b')!;
  const headSub = host.querySelector<HTMLElement>('.ph-tt > span')!;
  const headAg = host.querySelector<HTMLElement>('.ph-ag')!;
  const feedEl = host.querySelector<HTMLElement>('.pc-feed')!;
  const jumpBtn = host.querySelector<HTMLButtonElement>('[data-pc-jump]')!;
  const queueEl = host.querySelector<HTMLElement>('.pc-queue')!;
  const askEl = host.querySelector<HTMLElement>('.pc-dock-ask')!;
  const triageEl = host.querySelector<HTMLElement>('.ph-triage')!;
  const errEl = host.querySelector<HTMLElement>('.pc-err')!;
  const previewsEl = host.querySelector<HTMLElement>('.pc-previews')!;
  const ta = host.querySelector<HTMLTextAreaElement>('.pc-ta')!;
  const fileIn = host.querySelector<HTMLInputElement>('.pc-file')!;
  const stopBtn = host.querySelector<HTMLButtonElement>('[data-pc-stop]')!;
  const sendBtn = host.querySelector<HTMLButtonElement>('[data-pc-send]')!;

  let chatId = '';
  let pid = '';
  let wid = '';
  let blocks: Block[] = [];
  let toolMap = new Map<string, ToolItem>();
  let pendingAsks = new Map<string, { ask: AskCard; diffs: DiffPart[] }>();
  let queue: QueuedItem[] = [];
  let busy = false;
  let ended = false;
  let loaded = false;
  let activeYou = false;
  let uploading = 0;
  let sending = false;
  let stopFollow: (() => void) | null = null;
  let paintRaf = 0;
  let forceStick = true;
  let openGroups = new Set<number>();
  let mountedAskKey = '';
  let micOn = false;
  let voiceBase = '';
  let triageOthers: Agent[] = [];
  let triageFlash = false;

  const drafts = new Map<string, string>();
  const images = new Map<string, PendingImg[]>();

  const curImgs = () => images.get(chatId) || [];
  const nearBottom = () => feedEl.scrollHeight - feedEl.scrollTop - feedEl.clientHeight < 96;

  const setErr = (msg: string) => {
    errEl.textContent = msg;
    errEl.hidden = !msg;
  };

  const sizeTa = () => {
    ta.style.height = 'auto';
    ta.style.height = Math.min(136, Math.max(24, ta.scrollHeight)) + 'px';
  };

  const syncControls = () => {
    const hasContent = !!(ta.value.trim() || curImgs().length);
    stopBtn.hidden = !busy;
    sendBtn.disabled = ended || sending || uploading > 0 || !hasContent;
    if (chatId) drafts.set(chatId, ta.value);
  };

  const renderPreviews = () => {
    const list = curImgs();
    previewsEl.hidden = !list.length && !uploading;
    const chips = list
      .map(
        (im, i) =>
          `<div class="pc-pv"><img src="${esc(im.preview)}" alt=""><button type="button" class="pc-pv-x" data-pv-rm="${i}" aria-label="remove">${icon('close')}</button></div>`,
      )
      .join('');
    previewsEl.innerHTML = chips + (uploading ? '<div class="pc-pv" style="display:grid;place-items:center;font-size:var(--fs-xs);color:var(--text-dim)">...</div>' : '');
  };

  const renderMd = (text: string) =>
    markdown(text, {
      image: (src) => {
        const u = phoneImgUrl(src, pid, wid);
        return u ? `<img class="pc-img" src="${esc(u)}" alt="">` : null;
      },
      imgPath: (rel) => {
        const u = phoneImgUrl(rel, pid, wid);
        return u ? `<img class="pc-img" src="${esc(u)}" alt="">` : esc(rel);
      },
    });

  const renderYou = (b: Extract<Block, { kind: 'you' }>) => {
    const imgs = b.images.length
      ? `<div class="pc-imgs">${b.images
          .map((src) => {
            const url = src.startsWith('data:') ? src : phoneImgUrl(src, pid, wid);
            return url ? `<img class="pc-img" src="${esc(url)}" alt="">` : '';
          })
          .join('')}</div>`
      : '';
    const clean = b.text.replace(IMG_MD, '').trim();
    const tx = clean ? `<div>${esc(clean)}</div>` : '';
    return `<div class="pc-you">${imgs}${tx}</div>`;
  };

  const renderTools = (b: Extract<Block, { kind: 'tools' }>, idx: number) => {
    const open = openGroups.has(idx);
    const stepsHtml = b.items
      .map((it) => {
        if (it.thought != null) {
          return `<div class="pc-step"><div class="pc-step-h"><span class="pc-step-v">Thought</span></div><div class="pc-thought">${esc(it.thought.slice(-1600))}</div></div>`;
        }
        const verb = VERB[it.data.kind] || VERB.other;
        const label = stepLabel(it);
        const st = it.data.status || '';
        const stWord = st === 'failed' ? 'failed' : st === 'in_progress' || st === 'pending' ? '...' : '';
        const diffs: DiffPart[] = (it.data.content || []).filter((c: any) => c?.type === 'diff');
        const diffHtml = diffs
          .map(
            (d) =>
              `<div class="ph-ask-frow" style="margin-top:4px"><span class="ph-ask-fpath">${esc(d.path)}</span><button type="button" class="ph-diff-btn" data-step-diff="${esc(it.id)}" data-diff-i="${diffs.indexOf(d)}">diff</button></div><pre class="pc-diff" hidden></pre>`,
          )
          .join('');
        const out = diffs.length ? '' : stepOut(it);
        const cmd = it.data.kind === 'execute' ? String(it.data.rawInput?.command || '') : '';
        const outHtml = out || cmd ? `<pre class="pc-out">${esc([cmd && `$ ${cmd}`, out].filter(Boolean).join('\n'))}</pre>` : '';
        return `<div class="pc-step${st === 'failed' ? ' fail' : ''}"><div class="pc-step-h"><span class="pc-step-v">${esc(verb)}</span><span class="pc-step-t">${esc(label)}</span><span class="pc-step-st">${esc(stWord)}</span></div>${diffHtml}${outHtml}</div>`;
      })
      .join('');
    return `<details class="pc-tools" data-grp="${idx}"${open ? ' open' : ''}><summary><span>${esc(summarizeTools(b.items))}</span>${CHEV}</summary><div class="pc-steps">${stepsHtml}</div></details>`;
  };

  const renderQueue = () => {
    queueEl.hidden = !queue.length;
    queueEl.innerHTML = queue
      .map(
        (q) =>
          `<div class="pc-q"><span class="pc-q-k">Queued</span><span class="pc-q-t">${esc(q.text || 'Message')}</span><button type="button" data-q-now="${esc(q.qid)}">Now</button><button type="button" data-q-unq="${esc(q.qid)}">Undo</button></div>`,
      )
      .join('');
  };

  const renderAsk = () => {
    const first = [...pendingAsks.values()][0];
    if (!first) {
      askEl.hidden = true;
      askEl.innerHTML = '';
      mountedAskKey = '';
      return;
    }
    const key = `${chatId} ${first.ask.id}`;
    askEl.hidden = false;
    if (mountedAskKey === key) return;
    mountedAskKey = key;
    askEl.innerHTML = '';
    askEl.append(
      renderAskCard({
        chatId,
        pid,
        wid,
        ask: first.ask,
        diffs: first.diffs,
        onAnswered: () => cb.onAnswered(chatId),
      }),
    );
  };

  const renderTriage = () => {
    const next = triageOthers[0];
    if (next) {
      triageEl.hidden = false;
      triageEl.dataset.mode = triageFlash ? 'ok' : 'wait';
      triageEl.innerHTML = triageFlash
        ? `<i class="ph-tr-ok">${icon('check')}</i><span class="ph-tr-l"><b>Answered</b><span>${esc(next.title || 'Next chat')}</span></span><button type="button" class="ph-tr-go" data-tr-next="${esc(next.id)}">Next</button>`
        : `<i class="ph-dot-ask"></i><span class="ph-tr-l"><b>${triageOthers.length} more waiting</b><span>${esc(next.title || 'Next chat')}</span></span><button type="button" class="ph-tr-go" data-tr-next="${esc(next.id)}">Next</button>`;
    } else if (triageFlash) {
      triageEl.hidden = false;
      triageEl.dataset.mode = 'ok';
      triageEl.innerHTML = `<i class="ph-tr-ok">${icon('check')}</i><span class="ph-tr-l"><b>All caught up</b><span>No other chats waiting</span></span><button type="button" class="ph-tr-go" data-tr-back>Inbox</button>`;
    } else {
      triageEl.hidden = true;
    }
  };

  const paintNow = (snap = false) => {
    paintRaf = 0;
    const stick = snap || forceStick || nearBottom();
    forceStick = false;
    const html = blocks.length
      ? blocks
          .map((b, i) => {
            if (b.kind === 'you') return renderYou(b);
            if (b.kind === 'ai') return `<div class="pc-ai">${renderMd(b.text)}</div>`;
            if (b.kind === 'tools') return renderTools(b, i);
            return `<div class="pc-note${b.cls ? ' ' + b.cls : ''}">${esc(b.text)}</div>`;
          })
          .join('') + (busy ? `<div class="pc-work">${workGem()}<span>Working…</span></div>` : '')
      : loaded
        ? '<p class="pc-empty">Send a message to start.</p>'
        : `<p class="pc-empty">${workGem()}</p>`;
    feedEl.innerHTML = html;
    renderQueue();
    renderAsk();
    renderTriage();
    syncControls();
    if (stick) {
      feedEl.scrollTop = feedEl.scrollHeight;
      jumpBtn.hidden = true;
    } else {
      jumpBtn.hidden = false;
    }
  };

  const schedulePaint = () => {
    if (paintRaf) return;
    paintRaf = requestAnimationFrame(() => paintNow(false));
  };

  const ensureToolsGroup = () => {
    const last = blocks.at(-1);
    if (last && last.kind === 'tools') return last;
    const g: Extract<Block, { kind: 'tools' }> = { kind: 'tools', items: [] };
    blocks.push(g);
    return g;
  };

  const applyEvent = (ev: ChatEvent) => {
    if (ev.type === 'you') {
      activeYou = false;
      queue = queue.filter((q) => q.qid !== ev.qid);
      const imgs = (ev.images || []).map((i: { path?: string }) => i.path || '').filter(Boolean);
      blocks.push({ kind: 'you', text: String(ev.text || ''), images: imgs, qid: ev.qid });
      busy = true;
    } else if (ev.type === 'own') {
      activeYou = false;
      busy = true;
    } else if (ev.type === 'renamed') {
      if (ev.title) {
        headTitle.textContent = ev.title;
        cb.onTitle(chatId, ev.title);
      }
    } else if (ev.type === 'status') {
      if (ev.state === 'error' && ev.text) blocks.push({ kind: 'note', cls: 'err', text: String(ev.text) });
    } else if (ev.type === 'queued') {
      queue.push({ qid: ev.qid, text: String(ev.text || '').replace(IMG_MD, '').trim() });
    } else if (ev.type === 'unqueued') {
      const drop = new Set(ev.qids || []);
      queue = queue.filter((q) => !drop.has(q.qid));
    } else if (ev.type === 'unsent') {
      blocks = blocks.filter((b) => !(b.kind === 'you' && b.qid === ev.qid));
    } else if (ev.type === 'update') {
      const u = ev.update || {};
      const kind = u.sessionUpdate;
      if (kind === 'agent_message_chunk' && u.content?.type === 'text') {
        activeYou = false;
        const last = blocks.at(-1);
        if (last && last.kind === 'ai') last.text += u.content.text;
        else blocks.push({ kind: 'ai', text: String(u.content.text) });
      } else if (kind === 'agent_thought_chunk' && u.content?.type === 'text') {
        activeYou = false;
        const g = ensureToolsGroup();
        const last = g.items.at(-1);
        if (last && last.thought != null) last.thought += u.content.text;
        else g.items.push({ id: `th-${Date.now()}-${g.items.length}`, thought: String(u.content.text), data: {} });
      } else if (kind === 'user_message_chunk' && u.content?.type === 'text') {
        const last = blocks.at(-1);
        if (activeYou && last && last.kind === 'you') last.text += u.content.text;
        else {
          activeYou = true;
          blocks.push({ kind: 'you', text: String(u.content.text), images: [] });
        }
      } else if (kind === 'user_message_chunk' && u.content?.type === 'image' && u.content.data) {
        const url = `data:${u.content.mimeType};base64,${u.content.data}`;
        const last = blocks.at(-1);
        if (activeYou && last && last.kind === 'you') last.images.push(url);
        else {
          activeYou = true;
          blocks.push({ kind: 'you', text: '', images: [url] });
        }
      } else if (kind === 'tool_call' || kind === 'tool_call_update') {
        activeYou = false;
        const id = String(u.toolCallId || '');
        if (!id) return;
        let it = toolMap.get(id);
        if (!it) {
          it = { id, data: {} };
          toolMap.set(id, it);
          ensureToolsGroup().items.push(it);
        }
        const meta = u._meta || {};
        if (meta.terminal_output?.data != null) it.out = String(meta.terminal_output.data);
        if (meta.liveOutput?.data != null) it.live = String(meta.liveOutput.data);
        for (const [k, v] of Object.entries(u)) if (v != null && k !== '_meta') it.data[k] = v;
      } else if (kind === 'session_info_update' && u.title) {
        headTitle.textContent = u.title;
        cb.onTitle(chatId, u.title);
      }
    } else if (ev.type === 'ask') {
      const tc = ev.toolCall || {};
      const tool = toolMap.get(tc.toolCallId);
      const card = askCard(ev, tool?.data) as AskCard;
      const diffs: DiffPart[] = (tc.content || []).filter((c: any) => c?.type === 'diff');
      pendingAsks.set(String(ev.ask), { ask: card, diffs });
    } else if (ev.type === 'answered') {
      pendingAsks.delete(String(ev.ask));
    } else if (ev.type === 'turn') {
      activeYou = false;
      busy = false;
      if (ev.stopReason === 'cancelled') blocks.push({ kind: 'note', cls: '', text: 'Stopped' });
      else if (ev.stopReason === 'interrupted') blocks.push({ kind: 'note', cls: '', text: 'Stopped when Amethyst closed' });
      else if (ev.stopReason === 'refusal') blocks.push({ kind: 'note', cls: 'warn', text: 'Declined to continue' });
      else if (ev.stopReason === 'error') blocks.push({ kind: 'note', cls: 'err', text: String(ev.text || 'Something went wrong') });
    } else if (ev.type === 'end') {
      activeYou = false;
      busy = false;
      ended = true;
      blocks.push({ kind: 'note', cls: '', text: 'This chat has ended' });
    }
  };

  const onEvent = (ev: any) => {
    if (ev.type === 'history') {
      blocks = [];
      toolMap = new Map();
      pendingAsks = new Map();
      queue = [];
      busy = false;
      ended = false;
      activeYou = false;
      openGroups = new Set();
      mountedAskKey = '';
      for (const one of ev.events || []) applyEvent(one);
      loaded = true;
      forceStick = true;
      paintNow(true);
      return;
    }
    applyEvent(ev);
    schedulePaint();
  };

  const uploadFiles = async (files: File[]) => {
    if (!files.length || !chatId) return;
    setErr('');
    const targetId = chatId;
    const targetPid = pid;
    const targetWid = wid;
    uploading += files.length;
    renderPreviews();
    syncControls();
    for (const file of files) {
      try {
        const payload = await normalizeImage(file);
        const res = await api('POST', '/api/image', payload, targetPid, targetWid);
        if (res?.path) {
          const list = images.get(targetId) || [];
          list.push({ path: res.path, preview: phoneImgUrl(res.path, targetPid, targetWid), name: payload.name });
          images.set(targetId, list);
        }
      } catch (e) {
        setErr((e as Error)?.message || 'Could not upload image.');
      } finally {
        uploading = Math.max(0, uploading - 1);
      }
    }
    if (chatId === targetId) {
      renderPreviews();
      syncControls();
    }
  };

  const sendMessage = async () => {
    if (!chatId || ended || sending || uploading > 0) return;
    const text = ta.value.trim();
    const imgs = curImgs();
    if (!text && !imgs.length) return;
    const sentId = chatId;
    const sentText = text;
    const sentImgs = [...imgs];
    sending = true;
    setErr('');
    ta.value = '';
    drafts.set(sentId, '');
    images.set(sentId, []);
    sizeTa();
    renderPreviews();
    syncControls();
    forceStick = true;
    try {
      await api(
        'POST',
        '/api/agent/prompt',
        { id: sentId, prompt: sentText || 'See attached image', images: sentImgs.map((i) => ({ path: i.path })) },
        pid,
        wid,
      );
      if (inIosApp()) postIos('haptic', { kind: 'light' });
    } catch (e) {
      if (chatId === sentId) {
        ta.value = sentText;
        drafts.set(sentId, sentText);
        images.set(sentId, sentImgs);
        sizeTa();
        renderPreviews();
        setErr((e as Error)?.message || 'Message could not be sent.');
      }
    } finally {
      sending = false;
      syncControls();
    }
  };

  feedEl.addEventListener('scroll', () => {
    jumpBtn.hidden = nearBottom();
  });

  feedEl.addEventListener('toggle', (e) => {
    const det = e.target as HTMLDetailsElement;
    if (!det.matches?.('.pc-tools')) return;
    const idx = +(det.dataset.grp || -1);
    if (idx >= 0) {
      if (det.open) openGroups.add(idx);
      else openGroups.delete(idx);
    }
  }, true);

  feedEl.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const copyBtn = t.closest<HTMLButtonElement>('[data-copy]');
    if (copyBtn) {
      const code = copyBtn.closest('.md-code')?.querySelector('pre')?.textContent || '';
      void copy(code, copyBtn);
      return;
    }
    const img = t.closest<HTMLImageElement>('.pc-img');
    if (img?.src) {
      cb.onLightbox(img.src);
      return;
    }
    const diffBtn = t.closest<HTMLButtonElement>('[data-step-diff]');
    if (diffBtn) {
      const it = toolMap.get(diffBtn.dataset.stepDiff || '');
      const i = +(diffBtn.dataset.diffI || 0);
      const d = (it?.data.content || []).filter((c: any) => c?.type === 'diff')[i];
      const pre = diffBtn.closest('.ph-ask-frow')?.nextElementSibling as HTMLElement | null;
      if (d && pre) {
        pre.hidden = !pre.hidden;
        if (!pre.hidden && !pre.dataset.ready) {
          pre.innerHTML = diffText(d.oldText, d.newText);
          pre.dataset.ready = '1';
        }
        diffBtn.textContent = pre.hidden ? 'diff' : 'hide';
      }
    }
  });

  host.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-pc-back]') || t.closest('[data-tr-back]')) {
      cb.onBack();
      return;
    }
    const next = t.closest<HTMLElement>('[data-tr-next]');
    if (next) {
      if (inIosApp()) postIos('haptic', { kind: 'light' });
      cb.onOpenNext(next.dataset.trNext!);
      return;
    }
    if (t.closest('[data-pc-jump]')) {
      forceStick = true;
      feedEl.scrollTo({ top: feedEl.scrollHeight, behavior: 'smooth' });
      jumpBtn.hidden = true;
      return;
    }
    if (t.closest('[data-pc-attach]')) {
      fileIn.click();
      return;
    }
    const rm = t.closest<HTMLElement>('[data-pv-rm]');
    if (rm) {
      const list = curImgs();
      list.splice(+rm.dataset.pvRm!, 1);
      images.set(chatId, list);
      renderPreviews();
      syncControls();
      return;
    }
    if (t.closest('[data-pc-send]')) {
      void sendMessage();
      return;
    }
    if (t.closest('[data-pc-stop]')) {
      if (chatId) api('POST', '/api/agent/cancel', { id: chatId }, pid, wid).catch((err) => setErr((err as Error)?.message || 'Could not stop.'));
      return;
    }
    if (t.closest('[data-pc-mic]')) {
      if (micOn) {
        micOn = false;
        iosMicStop();
      } else {
        voiceBase = ta.value ? ta.value.trimEnd() + ' ' : '';
        micOn = true;
        iosMicStart({ model: 'small', lang: '', live: true });
      }
      return;
    }
    const qNow = t.closest<HTMLElement>('[data-q-now]');
    if (qNow) {
      api('POST', '/api/agent/now', { id: chatId, qid: qNow.dataset.qNow }, pid, wid).catch((err) => setErr((err as Error)?.message || 'Could not send now.'));
      return;
    }
    const qUnq = t.closest<HTMLElement>('[data-q-unq]');
    if (qUnq) {
      api('POST', '/api/agent/unqueue', { id: chatId, qid: qUnq.dataset.qUnq, back: true }, pid, wid).catch((err) => setErr((err as Error)?.message || 'Could not remove.'));
    }
  });

  ta.addEventListener('input', () => {
    sizeTa();
    syncControls();
  });

  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void sendMessage();
    }
  });

  ta.addEventListener('paste', (e) => {
    const dt = e.clipboardData;
    if (!dt) return;
    const found: File[] = [];
    for (const item of [...(dt.items || [])]) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) found.push(f);
      }
    }
    if (!found.length) {
      for (const f of [...(dt.files || [])]) {
        if (f.type.startsWith('image/')) found.push(f);
      }
    }
    if (!found.length) return;
    if (!dt.getData('text/plain')) e.preventDefault();
    void uploadFiles(found);
  });

  fileIn.addEventListener('change', () => {
    const list = [...(fileIn.files || [])];
    fileIn.value = '';
    if (list.length) void uploadFiles(list);
  });

  onIosVoice((ev) => {
    if (!chatId) return;
    if (ev.kind === 'partial' && ev.text != null) {
      ta.value = voiceBase + ev.text;
      sizeTa();
      syncControls();
    } else if (ev.kind === 'final' && ev.text != null) {
      ta.value = voiceBase + ev.text;
      sizeTa();
      syncControls();
    } else if (ev.kind === 'error') {
      micOn = false;
      setErr(ev.error || 'Voice input failed.');
    } else if (ev.kind === 'end') {
      micOn = false;
    }
  });

  return {
    open(agent: Agent, nextWid: string, projectName: string, projectColor: string) {
      stopFollow?.();
      stopFollow = null;
      if (micOn) {
        micOn = false;
        iosMicCancel();
      }
      chatId = agent.id;
      pid = agent.pid || '';
      wid = nextWid;
      blocks = [];
      toolMap = new Map();
      pendingAsks = new Map();
      queue = [];
      busy = agent.status === 'working' || agent.status === 'starting';
      ended = agent.status === 'ended';
      loaded = false;
      activeYou = false;
      openGroups = new Set();
      mountedAskKey = '';
      forceStick = true;
      setErr('');

      const prog = toolOf(agent.program);
      headTitle.textContent = agent.title || 'New chat';
      headSub.innerHTML = `<span class="ph-pj" style="--pc:${esc(projectColor)}">${pjMark()}<span>${esc(projectName)}</span></span>`;
      headAg.innerHTML = TOOL_IC[prog];
      headAg.setAttribute('aria-label', agentShort(prog));

      ta.value = drafts.get(chatId) || '';
      sizeTa();
      renderPreviews();
      paintNow(true);

      stopFollow = follow({ chat: agent.id, tools: true }, onEvent, { wid, pid });
      quietly(api('POST', '/api/agents/seen', { id: agent.id }, pid, wid));
    },
    close() {
      stopFollow?.();
      stopFollow = null;
      if (chatId) drafts.set(chatId, ta.value);
      if (micOn) {
        micOn = false;
        iosMicCancel();
      }
      chatId = '';
      mountedAskKey = '';
    },
    setTriage(others: Agent[], flash: boolean) {
      triageOthers = others;
      triageFlash = flash;
      renderTriage();
    },
    sendExternal(targetId: string, targetPid: string, targetWid: string, text: string) {
      const prompt = text.trim();
      if (!targetId || !prompt) return;
      api('POST', '/api/agent/prompt', { id: targetId, prompt }, targetPid, targetWid).catch((err) => {
        if (targetId === chatId) setErr((err as Error)?.message || 'Message could not be sent.');
      });
    },
    id: () => chatId,
  };
}
