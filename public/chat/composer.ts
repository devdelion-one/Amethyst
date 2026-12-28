import { is } from '../base/binds.ts';
import { quoteIn, quoteOut, quoteToken } from '../base/chattext.ts';
import { setupHits } from '../app/setupfiles.ts';
import type { SetupFile } from '../app/setupfiles.ts';
import { agentMark, agentsOn } from '../app/treesel.ts';
import { IMG_TYPES, notPicture, readB64 } from '../base/chips.ts';
import { icon } from '../base/icon.ts';
import { dirIcon, fileIcon } from '../base/filelook.ts';
import { isLifted, land, lift, onOutside } from '../base/lift.ts';
import { attach } from '../base/fmt.ts';
import { span } from '../base/hitch.ts';
import { fileLinks, imgLink, imgsIn } from '../base/links.ts';
import { refuse } from '../base/notify.ts';
import { onPref, pref } from '../base/prefs.ts';
import { mention } from '../base/model.ts';
import { setSave, showErr, folderName, baseName } from '../base/util.ts';
import { esc } from '../base/text.ts';
import { onSize } from '../base/measure.ts';
import { micClick, micHtml } from './voice.ts';
import type { FmtBox } from '../base/fmt.ts';
import { litOnHover } from '../base/roving.ts';
import { agentsHere, chatsHere, looksLikeCode } from '../base/drive.ts';
import { agentShort, createPickers } from './pickers.ts';
import type { Picker } from './pickers.ts';
import { createFanout, createPlaybookManager, fanoutHtml, filterPlaybooks, launchFanout } from './playbooks.ts';

type Pick = { text: string; label?: string; title?: string };
type Chip = { key: string; path?: string; label?: string; title?: string; text?: string };
type Caret = { from: number; to: number; text: string };
type SugItem = { insert: string; label: string; desc: string; run?: string | false; mark?: string; other?: boolean; icon?: string; path?: string; color?: string; agent?: string; prefix?: boolean; playbook?: string };
type ComposerInput = HTMLElement & {
  value: string;
  placeholder: string;
  disabled: boolean;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly selectionDirection: string;
  setSelectionRange(a: number, b: number, dir?: string): void;
  setRangeText(t: string, a: number, b: number): void;
  posAt(x: number, y: number): number | null;
  takes: ((e: DragEvent) => boolean) | null;
  fmt: FmtBox;
};
type ComposerOpts = {
  agent: string;
  input: ComposerInput;
  switches: () => Picker[];
  commands: () => { name: string; description?: string; run?: boolean }[];
  files: () => string[];
  setupFiles: (agent: string, came: () => void) => SetupFile[];
  sent: () => (string | undefined)[];
  dragLink: () => string | null;
  dragLinks?: () => (string | null)[];
  windowLink: (e: DragEvent) => { rel: string | null; rels: string[] } | null;
  isLink: (rel: string) => unknown;
  live: () => boolean;
  busy: () => boolean;
  canStop: () => boolean;
  sendTip?: () => string;
  onSend: (t: string, images: { path: string }[], go: boolean) => Promise<unknown>;
  onDraft?: () => void;
  imgHere: (rel: string) => Promise<boolean>;
  imgUrl: (rel: string) => string;
  imgKeep: (img: { name: string; mimeType: string; data: string }) => Promise<string>;
  onSwitch: (key: string, value: any) => Promise<unknown>;
  shrink?: () => boolean | null;
  onShrink?: (on: boolean) => unknown;
  onStop: () => unknown;
  onCommand?: (name: string) => boolean | undefined;
  onOpen: (path: string) => unknown;
  self?: () => string | null;
};

export const HINT_LONG = 'Message, @ to add a file, / for commands';
const HINT_SHORT = 'Message…';
const HINT_FROM = 360;
const REFIT = new WeakMap<Element, () => void>();
onPref('chat:hint', () => document.querySelectorAll('.ch-input').forEach((f) => REFIT.get(f)?.()));
const WT_OFF_TIP = "Worktree off\nThis chat works in the project's own folder instead, with your uncommitted changes.";
export const wtStripOn = (label: string, note = '') => `${icon('branch')}<span class="wts-k">Worktree on:</span><span class="wts-t">new branch from</span><button type="button" class="wts-pk" data-wt="from" aria-haspopup="menu"><span>${esc(label)}</span>${icon('chev')}</button><span class="grow"></span><span class="wts-n">${esc(note)}</span><button type="button" class="wts-x" data-wt="off" title="${esc(WT_OFF_TIP)}" aria-label="worktree off">${icon('close')}</button>`;
export const wtStripLive = (branch: string, base: string, note = '') => `${icon('branch')}<span class="wts-k">Worktree</span><span class="wts-v wts-b">${esc(branch)}</span><span class="wts-t">from</span><span class="wts-v">${esc(base)}</span><span class="grow"></span><span class="wts-n">${esc(note)}</span>`;
export const composerHtml = ({ chat = false }: { chat?: boolean } = {}) => `<form class="ch-input">
      ${chat ? `<button type="button" class="ch-jump" data-ch="jump" hidden>${icon('down')}<span>new</span></button>
      <div class="ch-queue" hidden></div><div class="ch-wtstrip" hidden></div><div class="ch-quota" hidden></div>` : ''}
      <div class="ch-voicestrip" hidden></div>
      <div class="ch-box">
      <div class="ch-sug" hidden></div><div class="ch-pop" role="listbox" hidden></div><div class="ch-fopop" role="dialog" aria-label="Fan-out launcher" hidden></div><div class="ch-pbpop" role="dialog" aria-label="Prompt playbooks" hidden></div>
      <div class="ch-refs" hidden></div>
      <div class="ch-ta"></div>
      <input type="file" class="ch-file-in" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden>
      <div class="ch-row"><button type="button" class="ch-chip ch-attach" data-ch="attach" title="Add an image\nPicks an image from your disk and puts it in your message where the cursor is.\n\nYou can also paste an image, or drop one onto the box." aria-label="add an image">${icon('image')}</button><span class="ch-opts"></span>
        <span class="grow"></span>${chat ? '<span class="ch-usage" data-tip-icon="ring" hidden></span>' : ''}${chat ? `<button type="button" class="ch-chip ch-wt" data-ch="wt" aria-label="worktree">${icon('branch')}</button>` : ''}${chat ? fanoutHtml() : ''}<span class="ch-mode"></span>${micHtml()}
        <button type="button" class="ch-send ch-stop" data-ch="stop" title="Stop\nStops the agent right away. Everything it did so far stays in the chat.\n\nThen tell it what to do differently, and it carries on from there." data-tip-keys="=escape:stop" aria-label="stop" hidden>${icon('stop')}</button>
        <button class="ch-send" data-ch="send" title="Send" data-tip-keys="=enter:send;=shift+enter:new line" aria-label="send" disabled>${icon('send')}</button></div>
    </div></form>`;

export function createComposer(form: HTMLElement, { agent: first, switches, commands, files, setupFiles, sent, dragLink, dragLinks, windowLink, isLink, live, busy, canStop, sendTip, onSend, onDraft, imgHere, imgUrl, imgKeep, onSwitch, shrink, onShrink, onStop, onCommand, onOpen, input, self }: ComposerOpts) {
  const $ = <T extends HTMLElement = HTMLElement>(s: string) => form.querySelector<T>(s);
  const sug = $('.ch-sug')!;
  const pk = createPickers(form, { agent: first, input, switches, onSwitch, live, busy, shrink, onShrink });
  form.dataset.agent = first;
  let wantFocus = false;
  let rc = -1;
  let refs: string[] = [];
  let picks: Pick[] = [];
  let refsOpen = false;
  let reading = 0, read: Promise<unknown> = Promise.resolve();

  const hasDraft = () => !!(input.value.trim() || refs.length || picks.length || reading);
  const pbMgr = createPlaybookManager(form, {
    onInsert(prompt) {
      const a = input.selectionStart, b = input.selectionEnd, v = input.value;
      input.value = v.slice(0, a) + prompt + v.slice(b);
      const at = a + prompt.length;
      input.setSelectionRange(at, at);
      input.focus();
      input.dispatchEvent(new Event('input'));
      onDraft?.();
    },
    onChanged: () => !sug.hidden && showSug(),
    onFocus: () => input.focus(),
  });
  const fanout = createFanout(form, {
    currentAgent: () => pk.agent(),
    hasDraft,
    onLaunch: () => sendText(true),
    onState: () => canSend(),
    onFocus: () => input.focus(),
  });
  const refText = () => picks.map((p) => p.text + '\n\n').join('') + refs.map((r) => mention(r) + ' ').join('');
  const canSend = () => {
    const armed = fanout.isArmed(), isBusy = busy(), draft = hasDraft(), s = $<HTMLButtonElement>('[data-ch="send"]')!;
    $('[data-ch="stop"]')!.hidden = armed || !isBusy;
    s.hidden = !armed && isBusy && !draft;
    s.disabled = !live() || !draft;
    const who = agentShort(pk.agent()), queue = isBusy && !sendTip?.();
    s.title = reading ? 'Reading the picture\nSend comes on once the picture you added is read.' : armed ? `Fan-out (${fanout.config().targets.length} chats)\nLaunches ${fanout.config().targets.length} parallel sibling chats with this prompt.` : sendTip?.() || (queue ? `Queue\nYour message waits, and goes to ${who} when it finishes what it is doing.\n\nTo give it to ${who} right away instead, click send now on the queued message.` : `Send\nSends your message to ${who}.\n\nType @ to add a file or another chat, and / for the agent's own commands.`);
    s.dataset.tipKeys = `=enter:${armed ? 'fan-out' : queue ? 'queue' : 'send'};=shift+enter:new line`;
    fanout.sync();
  };
  function update() {
    canSend();
    input.disabled = !live();
    for (const b of form.querySelectorAll('.ch-opts, .ch-mode')) b.classList.toggle('off', input.disabled);
    if (wantFocus && !input.disabled) {
      wantFocus = false;
      input.focus();
    }
  }


  function emptyBox() {
    input.value = '';
    rc = -1;
    hideSug();
    canSend();
  }
  async function sendText(go = false) {
    if (!hasDraft() || !live()) return;
    while (reading) await read;
    if (!hasDraft() || !live()) return;
    const text = input.value.trim(), t = quoteOut((refText() + text).trim());
    const cmd = !refs.length && !picks.length && /^\/(\w[\w-]*)$/.exec(input.value);
    if (cmd && onCommand?.(cmd[1])) return emptyBox();
    const images = [...new Set(imgsIn(input.value).map((i) => i.rel))].map((path) => ({ path }));
    const was = { value: input.value, refs, picks };
    const useFanout = fanout.isArmed();
    const fanCfg = useFanout ? fanout.config() : null;
    input.value = '';
    refs = [];
    picks = [];
    rc = -1;
    renderRefs();
    hideSug();
    if (useFanout) fanout.disarm();
    canSend();
    try {
      if (fanCfg) {
        const launched = await launchFanout({ prompt: t, targets: fanCfg.targets, worktrees: fanCfg.worktrees, images });
        setSave(`Launched ${launched.length} fan-out chats`);
      } else {
        await onSend(t, images, go);
      }
    } catch (e) {
      input.value = was.value;
      refs = was.refs;
      picks = was.picks;
      renderRefs();
      canSend();
      onDraft?.();
      showErr(e);
    }
  }

  const caret = (): Caret => ({ from: input.selectionStart, to: input.selectionEnd, text: input.value });
  function putChips(paths: string[], at: Caret | null) {
    if (!paths.length) return;
    const v = input.value, same = at?.text === v, a = same ? at.from : input.selectionStart, b = same ? at.to : input.selectionEnd;
    const pre = a && !/\s$/.test(v.slice(0, a)) ? ' ' : '';
    input.setRangeText(pre + paths.map(imgLink).join(' ') + ' ', a, b);
    if (form.isConnected) input.focus();
    canSend();
    onDraft?.();
  }
  function addImages(files: (File | null | undefined)[], at: Caret | null = caret()) {
    reading++;
    canSend();
    const p = addAll(files as File[], at).finally(() => {
      reading--;
      canSend();
    });
    read = Promise.all([read, p]).catch(() => {});
    return p;
  }
  async function addAll(files: File[], at: Caret | null) {
    const paths: string[] = [];
    for (const f of files) {
      const no = notPicture(f);
      if (no) {
        refuse(form, no);
        continue;
      }
      try {
        paths.push(await imgKeep({ name: /^image\.\w+$/i.test(f.name) ? '' : f.name, mimeType: f.type, data: await readB64(f) }));
      } catch (e) {
        showErr(e);
      }
    }
    putChips(paths, at);
  }
  const imagesIn = (list: DataTransferItemList | undefined) => [...(list || [])].filter((f) => f.kind === 'file' && f.type.startsWith('image/')).map((f) => f.getAsFile()).filter(Boolean);

  const chips = () => [...refs.map((path) => ({ key: 'ref', path, label: folderName(path), title: path })), ...picks.map((p) => ({ key: 'pick', ...p }))];
  const nameOf = (c: Chip) => (c.path ? `<button type="button" class="ch-rl" data-ropen="${esc(c.path)}" title="${esc(`${c.title}\nClick to open it.`)}" data-tip-mono>${esc(c.label)}</button>` : `<span class="ch-rl${c.key === 'pick' ? ' ch-pk' : ''}" title="${esc(c.title)}"${c.key === 'pick' ? ' data-tip-mono' : ''}>${esc(c.label)}</span>`);
  function renderRefs() {
    const box = $('.ch-refs')!, all = chips();
    box.hidden = !all.length;
    if (!all.length) refsOpen = false;
    const x = (i: number) => `<button type="button" class="ch-rx" data-rx="${i}" aria-label="remove">✕</button>`;
    const old = $('.ch-rlist');
    if (old) land(old);
    box.innerHTML = `<div class="ch-rs">${all.map((c, i) => `<span class="ch-ref">${nameOf(c)}${x(i)}</span>`).join('')}</div><button type="button" class="ch-refn" data-ch="refs" title="Files: ${all.length}\nThe files added to this message. Click for the list, where you can take one out." aria-label="the files in this message" aria-expanded="${refsOpen}">${icon('folder')}<b>${all.length}</b></button><div class="ch-rlist">${all.map((c, i) => `<span class="ch-ref">${nameOf(c)}${x(i)}</span>`).join('')}</div>`;
    fitRefs();
  }
  function fitRefs() {
    const box = $('.ch-refs')!, rs = box.firstElementChild;
    if (box.hidden || !rs) return liftRefs();
    box.classList.remove('fold');
    box.classList.toggle('fold', rs.scrollWidth > rs.clientWidth + 1);
    box.classList.toggle('open', refsOpen);
    liftRefs();
  }
  function liftRefs() {
    const box = $('.ch-refs')!, list = $('.ch-rlist');
    if (!list) return;
    if (!box.hidden && box.classList.contains('fold') && refsOpen) {
      if (!isLifted(list)) lift(list, () => $('.ch-refn'), { side: 'up', keep: () => box, away: () => showRefs(false) });
    } else land(list);
  }
  let offRefs = () => {};
  function showRefs(on: boolean) {
    refsOpen = on;
    $('.ch-refs')!.classList.toggle('open', on);
    $('.ch-refn')?.setAttribute('aria-expanded', String(on));
    liftRefs();
    offRefs();
    offRefs = on ? onOutside([$('.ch-refs')], () => showRefs(false)) : () => {};
  }
  onSize($('.ch-box')!, { name: 'chat.refs', write: fitRefs });
  function addRef(rel: string) {
    if (!refs.includes(rel)) refs.push(rel);
    renderRefs();
    canSend();
    onDraft?.();
    input.focus();
  }

  let sugItems: SugItem[] = [], sugAt = 0, sugFrom = 0, sugWord = '', sugOpen = false;
  function hideSug() {
    land(sug);
    sug.hidden = true;
    sugItems = [];
    sugWord = '';
    sugOpen = false;
  }
  function setupCame() {
    if (!sugOpen || !form.isConnected) return;
    sugWord = '';
    showSug();
  }
  function showSug() {
    const before = input.value.slice(0, input.selectionStart);
    const m = /(?:^|\s)([/$@])([^\s@]*)$/.exec(before), word = m && before.length + m[1] + m[2];
    if (word && word === sugWord && !sug.hidden) return lightSug(Math.min(sugAt, sugItems.length - 1));
    let pbFoot = false;
    if ((m?.[1] === '/' || m?.[1] === '$') && /^[\w:-]*$/.test(m[2])) {
      const q = m[2].toLowerCase();
      const cmds: SugItem[] = commands().filter((c) => c.name.toLowerCase().startsWith(q)).slice(0, 12).map((c) => ({ insert: '/' + c.name + ' ', label: '/' + c.name, desc: c.description || '', run: c.run && c.name }));
      const atLineStart = m[1] === '/' && /(?:^|\n)\/[\w:-]*$/.test(before);
      const pbs: SugItem[] = atLineStart
        ? filterPlaybooks(q)
            .filter((p) => !cmds.some((c) => c.label === '/' + p.name))
            .slice(0, 12)
            .map((p) => ({ insert: p.prompt, label: '/' + p.name, desc: p.description, run: false, playbook: p.scope }))
        : [];
      pbFoot = atLineStart;
      sugItems = [...cmds, ...pbs];
    } else if (m?.[1] === '@') {
      const q = m[2].toLowerCase();
      const used = [...new Set(sent().flatMap((t) => fileLinks(t, isLink).map((l) => l.rel).reverse()))], isUsed = new Set(used);
      const all = files(), known = new Set(all), has = (p: string) => p.toLowerCase().includes(q);
      const rest = all.filter((p) => !isUsed.has(p) && has(p)), named = (p: string) => folderName(p).toLowerCase().startsWith(q);
      const mine: string[] = [], others: string[] = [];
      for (const p of [...used.filter((p) => known.has(p) && has(p)), ...rest.filter(named), ...rest.filter((p) => !named(p))]) {
        const ags = agentsOn(p);
        (ags.length > 0 && !ags.includes(pk.agent()) ? others : mine).push(p);
        if (mine.length === 200) break;
      }
      const item = (other: boolean) => (p: string) => {
        const dir = p.endsWith('/'), bare = dir ? p.slice(0, -1) : p, k = bare.lastIndexOf('/'), name = bare.slice(k + 1);
        return { insert: mention(p) + ' ', path: p, label: name + (dir ? '/' : ''), desc: bare.slice(0, k + 1), mark: agentMark(p), other, icon: dir ? `<i class="ch-sic">${dirIcon(false)}</i>` : `<i class="ch-sic">${fileIcon()}</i>` };
      };
      const usedMine = mine.filter((p) => isUsed.has(p)).map(item(false));
      const freshMine = mine.filter((p) => !isUsed.has(p)).map(item(false));
      const setups: SugItem[] = setupHits(setupFiles(pk.agent(), setupCame), q, known).slice(0, 50).map((f) => ({ insert: mention(f.path) + ' ', path: f.path, label: f.name, desc: f.what, mark: `<span class="ag-mk">${esc(f.tag)}</span>`, icon: `<i class="ch-sic">${fileIcon()}</i>` }));
      const otherFiles = others.slice(0, 200 - mine.length).map(item(true));
      const ags: SugItem[] = agentsHere(m[2]);
      const agPre = ags.filter((a) => a.prefix), agSub = ags.filter((a) => !a.prefix);
      const chats: SugItem[] = chatsHere(self?.() ?? null, m[2]).map((c) => ({ insert: '@' + c.code + ' ', label: c.code, desc: `${c.title || 'a chat'}, ${c.status}`, color: c.color }));
      sugItems = looksLikeCode(m[2])
        ? [...chats, ...usedMine, ...agPre, ...freshMine, ...setups, ...agSub, ...otherFiles]
        : !q
          ? [...usedMine, ...ags, ...freshMine, ...chats, ...otherFiles]
          : [...usedMine, ...agPre, ...freshMine, ...setups, ...chats, ...agSub, ...otherFiles];
    } else return hideSug();
    sugFrom = before.length - m![2].length - 1;
    if (!sugItems.length) return hideSug(), void (sugOpen = true);
    sugOpen = true;
    sugWord = word!;
    sug.innerHTML = sugItems.map((s, i) => s.color
      ? `<button type="button" class="ch-schat" data-sug="${i}" style="--gem-c:${esc(s.color)}"><span class="dk-code">${esc(s.label)}</span><b>${esc(s.desc)}</b></button>`
      : s.agent
        ? `<button type="button" class="ch-sagent" data-sug="${i}" data-agent="${esc(s.agent)}" data-path="${esc(s.path!)}">${s.icon}<b>${esc(s.label)}</b>${s.desc ? `<span class="ch-sad">${esc(s.desc)}</span>` : ''}</button>`
        : s.playbook
          ? `<button type="button" class="ch-spb" data-sug="${i}"><b>${esc(s.label)}</b><span class="ch-spb-sc ${esc(s.playbook)}">${esc(s.playbook === 'builtin' ? 'starter' : s.playbook)}</span>${s.desc ? `<span class="ch-spb-d">${esc(s.desc)}</span>` : ''}</button>`
          : s.icon != null
            ? `<button type="button" class="ch-sf${s.other ? ' other' : ''}" data-sug="${i}" data-path="${esc(s.path!)}">${s.icon}<b>${esc(s.label)}</b>${s.desc ? `<span class="ch-sd"><bdi>${esc(s.desc)}</bdi></span>` : ''}${s.mark || ''}</button>`
            : `<button type="button" class="${s.other ? 'other' : ''}" data-sug="${i}"><b>${esc(s.label)}</b>${s.desc ? `<span>${esc(s.desc)}</span>` : ''}${s.mark || ''}</button>`).join('') + (pbFoot ? `<div class="ch-sug-foot"><button type="button" class="ch-spb-mgr" data-pb-manage>Manage playbooks…</button></div>` : '');
    sug.hidden = false;
    if (!isLifted(sug)) lift(sug, () => box, { side: 'up', match: true, away: hideSug });
    lightSug(Math.min(sugAt, sugItems.length - 1));
  }
  function lightSug(i: number) {
    sug.querySelector('.on')?.classList.remove('on');
    sugAt = i;
    const b = sug.children[i] as HTMLElement;
    if (!b) return;
    b.classList.add('on');
    if (b.offsetTop < sug.scrollTop) sug.scrollTop = b.offsetTop;
    else if (b.offsetTop + b.offsetHeight > sug.scrollTop + sug.clientHeight) sug.scrollTop = b.offsetTop + b.offsetHeight - sug.clientHeight;
  }
  function pickSug(i: number, run: boolean) {
    const s = sugItems[i];
    if (!s) return;
    if (run && s.run && live() && onCommand?.(s.run)) return emptyBox();
    const v = input.value, caret = input.selectionStart;
    input.value = v.slice(0, sugFrom) + s.insert + v.slice(caret);
    const at = sugFrom + s.insert.length;
    input.setSelectionRange(at, at);
    input.focus();
    input.dispatchEvent(new Event('input'));
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    sendText();
  });
  input.addEventListener('input', () => {
    sugAt = 0;
    rc = -1;
    showSug();
    canSend();
  });
  const PICS = 'application/x-pm-pics';
  const fullUrl = (rel: string) => new URL(imgUrl(rel), location.href).href;
  const markPics = (e: ClipboardEvent) => {
    const links = imgsIn(e.clipboardData?.getData('text/plain') || '');
    if (links.length) e.clipboardData!.setData(PICS, JSON.stringify(Object.fromEntries(links.map((l) => [l.rel, fullUrl(l.rel)]))));
  };
  input.addEventListener('copy', markPics);
  input.addEventListener('cut', markPics);
  async function bringPics(text: string, from: Record<string, string>, at: Caret) {
    reading++;
    canSend();
    try {
      for (const rel of new Set(imgsIn(text).map((l) => String(l.rel)).filter((r) => from[r] && from[r] !== fullUrl(r)))) {
        const pic = await fetch(from[rel]).then((r) => (r.ok ? r.blob() : null)).catch(() => null);
        if (!pic) continue;
        const now = await imgKeep({ name: baseName(rel), mimeType: pic.type, data: await readB64(pic) }).catch((e) => void showErr(e));
        if (now) text = text.split(rel).join(now);
      }
    } finally {
      reading--;
    }
    const v = input.value, same = at.text === v;
    input.setRangeText(text, same ? at.from : input.selectionStart, same ? at.to : input.selectionEnd);
    if (form.isConnected) input.focus();
    canSend();
    onDraft?.();
  }
  input.addEventListener('paste', (e) => {
    const files = imagesIn(e.clipboardData?.items);
    if (!files.length) {
      const text = e.clipboardData?.getData('text/plain') || '', from = JSON.parse(e.clipboardData?.getData(PICS) || '{}');
      if (!imgsIn(text).some((l) => from[l.rel] && from[l.rel] !== fullUrl(l.rel))) return;
      e.preventDefault();
      return void bringPics(text, from, caret());
    }
    const links = imgsIn(e.clipboardData!.getData('text/plain'));
    e.preventDefault();
    const at = caret();
    if (!links.length) return void addImages(files, at);
    Promise.all(links.map((l) => imgHere(l.rel).catch(() => false))).then((here) => (here.every(Boolean) ? putChips(links.map((l) => l.rel), at) : addImages(files, at)));
  }, true);
  const box = $('.ch-box')!;
  let ownHint: string | null = null, longHint: boolean | null = null;
  const fitHint = () => hintFor(box.clientWidth);
  function hintFor(w: number) {
    if (ownHint != null) return;
    const long = !!pref('chat:hint') && w > HINT_FROM;
    if (long === longHint) return;
    longHint = long;
    input.placeholder = long ? HINT_LONG : HINT_SHORT;
  }
  function placeholder(text?: string) {
    ownHint = text ?? null;
    longHint = null;
    if (ownHint != null) input.placeholder = ownHint;
    else fitHint();
  }
  REFIT.set(form, () => ((longHint = null), fitHint()));
  placeholder();
  onSize(box, { name: 'chat.hint', read: () => box.clientWidth, write: hintFor });
  input.takes = (e) => !!dragLink() || ['Files', 'application/x-pm-file', 'application/x-pm-tab'].some((t) => e.dataTransfer?.types.includes(t));
  const area = form.closest<HTMLElement>('.chat') || box;
  const here = (e: DragEvent) => box.contains(e.target as Node) || !!area.closest('[data-chat-drop]');
  area.addEventListener('dragover', (e) => {
    if (!here(e)) return void box.classList.remove('drop');
    if (windowLink(e)) return void (e.preventDefault(), e.stopPropagation(), box.classList.add('drop'));
    if (dragLink()) return void (e.preventDefault(), box.classList.add('drop'));
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    box.classList.add('drop');
  });
  area.addEventListener('dragleave', (e) => !area.contains(e.relatedTarget as Node | null) && box.classList.remove('drop'));
  area.addEventListener('drop', (e) => {
    box.classList.remove('drop');
    if (here(e)) take(e);
  });
  function take(e: Event) {
    const far = windowLink(e as DragEvent);
    if (far) {
      e.preventDefault();
      e.stopPropagation();
      return void (far.rel && (far.rels || [far.rel]).forEach((p) => addRef(p)));
    }
    const link = dragLink();
    if (link) return void (e.preventDefault(), e.stopPropagation(), (dragLinks?.() || [link]).forEach((p) => addRef(p!)));
    const files = [...((e as DragEvent).dataTransfer?.files || [])];
    if (!files.length) return;
    e.preventDefault();
    e.stopPropagation();
    const pathOf = window.amethyst?.pathOf, others = pathOf ? files.filter((f) => !IMG_TYPES.has(f.type)) : [];
    others.forEach((f) => pathOf!(f) && addRef(pathOf!(f).replace(/\\/g, '/')));
    const at = $('.ch-ta')!.contains(e.target as Node) ? input.posAt((e as DragEvent).clientX, (e as DragEvent).clientY) : null;
    addImages(files.filter((f) => !others.includes(f)), at == null ? caret() : { from: at, to: at, text: input.value });
  }
  $('.ch-file-in')!.addEventListener('change', (e) => {
    addImages([...(e.target as HTMLInputElement).files!]);
    (e.target as HTMLInputElement).value = '';
  });
  function recall(by: number) {
    const mine = sent();
    const at = rc + by;
    if (at < -1 || at >= mine.length) return false;
    rc = at;
    input.value = rc < 0 ? '' : quoteIn(mine[rc]!);
    input.setSelectionRange(input.value.length, input.value.length);
    canSend();
    onDraft?.();
    return true;
  }
  const recalled = () => {
    if (!input.value) return true;
    const mine = sent();
    return rc >= 0 && input.value === mine[rc];
  };
  input.addEventListener('focusout', () => setTimeout(hideSug, 150));
  attach(input.fmt, { keys: false });
  input.addEventListener('keydown', (e) => span('box.key', () => onKey(e)), true);
  function onKey(e: KeyboardEvent) {
    if (!sug.hidden && sugItems.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        return lightSug((sugAt + (e.key === 'ArrowDown' ? 1 : -1) + sugItems.length) % sugItems.length);
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        e.stopPropagation();
        return pickSug(sugAt, e.key === 'Enter');
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        return hideSug();
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendText();
    } else if (e.key === 'Home' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.isComposing) {
      e.preventDefault();
      if (e.shiftKey) input.setSelectionRange(0, input.selectionDirection === 'backward' ? input.selectionEnd : input.selectionStart, 'backward');
      else input.setSelectionRange(0, 0);
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !e.ctrlKey && recalled()) {
      if (recall(e.key === 'ArrowUp' ? 1 : -1)) e.preventDefault();
    } else if (is(e, 'modeKey')) {
      e.preventDefault();
      pk.step('mode', e.shiftKey ? -1 : 1);
    } else if (is(e, 'micKey')) {
      e.preventDefault();
      const m = $('.ch-mic');
      if (m && !m.hidden) micClick(m, input);
    } else if (is(e, 'modelNextKey')) {
      e.preventDefault();
      pk.step('model', 1);
    } else if (is(e, 'modelPrevKey')) {
      e.preventDefault();
      pk.step('model', -1);
    } else if (e.key === 'Tab') {
      e.preventDefault();
    } else if (e.key === 'Escape' && canStop()) {
      e.preventDefault();
      e.stopPropagation();
      onStop();
    }
  }
  sug.addEventListener('mousedown', (e) => {
    const mgr = (e.target as HTMLElement).closest<HTMLElement>('[data-pb-manage]');
    if (mgr) {
      e.preventDefault();
      hideSug();
      return pbMgr.open();
    }
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-sug]');
    if (!b) return;
    e.preventDefault();
    pickSug(+b.dataset.sug!, true);
  });
  litOnHover(sug, 'sug', () => sugAt, (i) => (sugAt = i));
  form.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-ch],[data-pick],.cpo,[data-ropen],[data-rx]');
    if (!b) return;
    const d = b.dataset;
    if (d.ropen != null) return onOpen(d.ropen);
    if (d.rx != null) {
      const c = chips()[+d.rx];
      if (c?.key === 'ref') refs.splice(+d.rx, 1);
      else if (c?.key === 'pick') picks.splice(+d.rx - refs.length, 1);
      renderRefs();
      canSend();
      onDraft?.();
      return input.focus();
    }
    if (d.ch === 'refs') return showRefs(!refsOpen);
    if (d.ch === 'fanout') return fanout.toggle();
    if (d.ch === 'stop') return onStop();
    if (d.ch === 'attach') return $('.ch-file-in')!.click();
    if (d.ch === 'mic') return micClick(b, input);
    pk.click(b, e);
  });

  return {
    update,
    placeholder,
    focus() {
      wantFocus = true;
      update();
    },
    takeKey: pk.takeKey,
    take,
    render: pk.render,
    agentIs(next: string) {
      if (pk.agentIs(next)) form.dataset.agent = next;
    },
    link(rel: string) {
      if (refs.includes(rel) || ` ${input.value} `.includes(` @${rel} `)) return null;
      addRef(rel);
      return () => {
        refs = refs.filter((r) => r !== rel);
        renderRefs();
        canSend();
        onDraft?.();
      };
    },
    value: () => refText() + input.value,
    addImages,
    addPick(p: Pick) {
      picks.push(p);
      renderRefs();
      canSend();
      onDraft?.();
    },
    note(t: string | null, from?: string) {
      const re = /❝«↺ rejected[^»]*»[^❞]*❞ ?/, v = input.value, tok = t ? quoteToken(t, from) + ' ' : '';
      input.value = re.test(v) ? v.replace(re, tok) : tok + v;
      canSend();
      onDraft?.();
    },
    addQuote(t: string, from?: string) {
      const a = input.selectionStart, b = input.selectionEnd, v = input.value, pre = a && !/\s$/.test(v.slice(0, a)) ? ' ' : '';
      input.setRangeText(pre + quoteToken(t, from) + ' ', a, b);
      if (!from) input.focus();
      canSend();
      onDraft?.();
    },
    put(t: string) {
      input.value = quoteIn(t);
      canSend();
      onDraft?.();
    },
    append(t: string) {
      const v = input.value.trimEnd();
      input.value = v ? `${v}\n\n${quoteIn(t)}` : quoteIn(t);
      canSend();
      onDraft?.();
    },
    flush: pk.flush,
    reset() {
      refs = [];
      picks = [];
      renderRefs();
      pk.reset();
    },
    detach() {
      pk.closePop(false);
      showRefs(false);
      fanout.close(false);
      pbMgr.close(false);
    },
    stop() {
      showRefs(false);
      pk.stop();
      fanout.stop();
      pbMgr.stop();
    },
  };
}
