import { codeBox } from './codebox.ts';
import { focusInMenu, inMenu, onMenuClose } from './controls.ts';
import { gem } from './kinds.ts';
import { holdFor } from './settle.ts';
import { esc } from './text.ts';
import { hideTip, hint } from './tips.ts';
import { $, folderName } from './util.ts';
import { centreOver, lift } from './layer.ts';

type AskCheck = { id: string; name: string; group?: string; on?: boolean; busy?: string; mark?: string };
type Choice<V = unknown> = { label: unknown; value: V; main?: boolean };
type Given<K extends keyof AskOpts> = { [P in K]-?: NonNullable<AskOpts[P]> };
type Absent<K extends keyof AskOpts> = { [P in K]?: null };
interface AskOpts {
  title: string;
  text?: string;
  warn?: string;
  safe?: string;
  code?: string;
  value?: string;
  placeholder?: string;
  confirm?: boolean;
  choices?: Choice[] | null;
  pick?: [number, number] | null;
  tick?: string | null;
  tickOn?: boolean;
  tick2?: string | null;
  label?: string;
  about?: string;
  folder?: { follow(name: string): string; note?(path: string): string; about?: string; pick?: ((path: string) => Promise<string | null | undefined>) | null } | null;
  blank?: boolean;
  list?: { kind: string; names: string[] }[] | null;
  checks?: { items: AskCheck[]; label: string; rows?: boolean; open?: boolean } | null;
  ticks?: { items: { id: string; html: string; off?: boolean }[]; say?: (n: number, all: number, ticked: string[]) => string; change?: (id: string, on: boolean, tick: (id: string, on: boolean) => void) => void } | null;
  menu?: { label: string; open: (btn: HTMLElement, pick: (v: unknown) => void, ticked: string[]) => void } | null;
  end?: { label: string; value: unknown } | null;
  main?: { label: string; value: unknown } | null;
  held?: boolean;
  cancelLabel?: string;
  signal?: AbortSignal;
}

const closeWatchers = new Set<() => void>();
let modalRef: HTMLElement | null = null;
const modalEl = (): HTMLElement => (modalRef?.isConnected ? modalRef : (modalRef = $('#modal')));
export const modalOpen = (): boolean => !modalEl().hidden;
export function onModalClose(fn: () => void): () => void {
  closeWatchers.add(fn);
  return () => void closeWatchers.delete(fn);
}

type Asked = Omit<AskOpts, 'choices' | 'tick' | 'checks' | 'ticks' | 'folder' | 'menu' | 'confirm'>;
type Picks<V> = Asked & Absent<'folder' | 'menu'> & { choices: readonly Choice<V>[]; confirm?: boolean };
type Plain = Asked & Absent<'folder' | 'menu' | 'choices' | 'checks' | 'ticks'>;
export function ask(o: Asked & Given<'folder'>): Promise<{ name: string; path: string } | null>;
export function ask(o: Asked & Given<'menu'> & Pick<AskOpts, 'ticks'>): Promise<{ value: unknown; ticked: string[] } | null>;
export function ask<const V>(o: Picks<V> & Absent<'tick'> & (Given<'checks'> | Given<'ticks'>)): Promise<{ value: V; ticked: string[] } | null>;
export function ask<const V>(o: Picks<V> & Given<'tick'> & Absent<'checks' | 'ticks'>): Promise<{ value: V; tick: boolean; tick2?: boolean } | null>;
export function ask<const V>(o: Picks<V> & Absent<'tick' | 'checks' | 'ticks'>): Promise<V | null>;
export function ask(o: Plain & Given<'tick'> & { confirm?: boolean }): Promise<{ tick: boolean } | null>;
export function ask(o: Plain & Absent<'tick'> & { confirm: true }): Promise<boolean>;
export function ask(o: Plain & { tick: string | null; confirm: true }): Promise<{ tick: boolean } | boolean | null>;
export function ask(o: Plain & Absent<'tick'> & { confirm?: false }): Promise<string | null>;
export function ask({ title, text = '', warn = '', safe = '', code, value = '', placeholder = '', confirm = false, choices = null, pick = null, tick = null, tickOn = false, tick2 = null, label = '', about = '', folder = null, blank = false, list = null, checks = null, ticks = null, menu = null, end = null, main = null, held = false, cancelLabel, signal }: Omit<AskOpts, 'choices'> & { choices?: readonly Choice[] | null }): Promise<unknown> {
  if (signal?.aborted) return Promise.resolve(choices || tick || menu ? null : confirm ? false : null);
  return new Promise((resolve) => {
    const m = modalEl();
    const fromDoc = lift(m) && m.ownerDocument.hasFocus() ? m.ownerDocument : document, doc = m.ownerDocument;
    const inp = m.querySelector('input')!;
    const row = m.querySelector<HTMLElement>('.row')!;
    const part = <T extends HTMLElement = HTMLElement>(sel: string) => m.querySelector<T>(sel)!;
    const above = () => row.previousElementSibling as HTMLElement;
    const plain = row.innerHTML;
    const top = () => Math.max(0, choices?.findIndex((c) => c.main) ?? 0);
    const back = fromDoc.activeElement as HTMLElement;
    const added: Element[] = [];
    let tks: HTMLInputElement[] = [];
    const mb = (): HTMLButtonElement | null => row.querySelector('[data-mn]') || (tks.length && !menu ? row.querySelector('[data-ok]') : null);
    const said = () => tks.filter((x) => x.checked).map((x) => x.dataset.tk!);
    const sayIt = (s: string) => (part('p').innerHTML = esc(s).replace(/\*(.+?)\*/g, '<b>$1</b>'));
    const reTick = () => {
      const n = said().length, b = mb(), mm = row.querySelector<HTMLButtonElement>('[data-main]');
      if (b) b.disabled = !!tks.length && !n;
      if (mm) mm.disabled = !!tks.length && !n;
      if (ticks?.say) sayIt(ticks.say(n, tks.length, said()));
    };
    const tickOne = (id: string, on: boolean) => tks.forEach((x) => x.dataset.tk === id && (x.checked = on));
    const onTick = (e: Event) => {
      const x = e.target as HTMLInputElement;
      if (x.dataset?.tk) ticks?.change?.(x.dataset.tk, x.checked, tickOne);
      reTick();
    };
    if (ticks?.items.length && (menu || choices)) {
      row.insertAdjacentHTML('beforebegin', `<div class="m-ticks">${ticks.items.map((x) => `<label class="tick m-tk"><input type="checkbox" data-tk="${esc(x.id)}"${x.off ? '' : ' checked'}>${x.html}</label>`).join('')}</div>`);
      added.push(above());
      tks = [...above().querySelectorAll<HTMLInputElement>('[data-tk]')];
      above().addEventListener('change', onTick);
    }
    if (menu) {
      confirm = true;
      row.innerHTML = `<button data-cancel>cancel</button>${end ? `<button class="m-end" data-end>${esc(end.label)}</button>` : ''}<button class="${main ? '' : 'primary '}m-mn" data-mn aria-haspopup="menu">${esc(menu.label)}<span class="m-chev">▾</span></button>${main ? `<button class="primary m-main" data-main>${esc(main.label)}<kbd>↵</kbd></button>` : ''}`;
    }
    let box: HTMLInputElement | null = null, box2: HTMLInputElement | null = null;
    if (tick) {
      confirm = true;
      row.insertAdjacentHTML('beforebegin', `<label class="tick"><input type="checkbox"${tickOn ? ' checked' : ''}> ${esc(tick)}</label>`);
      added.push(above());
      box = above().firstElementChild as HTMLInputElement;
      if (tick2) {
        row.insertAdjacentHTML('beforebegin', `<label class="tick"><input type="checkbox"> ${esc(tick2)}</label>`);
        added.push(above());
        box2 = above().firstElementChild as HTMLInputElement;
        box!.addEventListener('change', () => box!.checked && (box2!.checked = false));
        box2!.addEventListener('change', () => box2!.checked && (box!.checked = false));
      }
    }
    if (choices) {
      confirm = true;
      row.innerHTML = `<button data-cancel>${cancelLabel ? `<kbd>esc</kbd>${esc(cancelLabel)}` : 'cancel<kbd>esc</kbd>'}</button>` + choices.map((c, i) => `<button data-choice="${i}" ${i === top() ? 'data-ok class="primary"' : ''}>${esc(c.label)}${i === top() ? '<kbd>↵</kbd>' : ''}</button>`).join('');
    } else if (cancelLabel) {
      const no = row.querySelector('[data-cancel]');
      if (no) no.innerHTML = `<kbd>esc</kbd>${esc(cancelLabel)}`;
    }
    let ticked: (() => string[]) | null = null;
    if (checks) {
      confirm = true;
      const groups = [...new Set(checks.items.map((x) => x.group))], many = groups.length > 1;
      const item = (x: AskCheck) => `<label class="mc-it"${x.busy ? ` title="${esc(x.busy)}"` : ''}><input type="checkbox" data-mc="${esc(x.id)}"${x.on ? ' checked' : ''}>${x.mark || ''}<span>${esc(x.name)}</span>${x.busy ? '<b class="mc-busy">•</b>' : ''}</label>`;
      const rows = groups.map((g) => `<div class="mc-grp">${many ? `<button type="button" class="mc-g" data-mc-g="${esc(g)}">${esc(g)}</button>` : ''}<span class="mc-items">${checks.items.filter((x) => x.group === g).map(item).join('')}</span></div>`).join('');
      row.insertAdjacentHTML('beforebegin', `<div class="m-checks${checks.rows ? ' mc-rows' : ''}"><div class="mc-top"><label class="tick"><input type="checkbox" data-mc-all> ${esc(checks.label)}</label><button type="button" class="mc-fold" data-mc-fold></button></div><div class="mc-list"${checks.open ? '' : ' hidden'}>${rows}</div></div>`);
      const el = above(), all = el.querySelector<HTMLInputElement>('[data-mc-all]')!, fold = el.querySelector('[data-mc-fold]')!, panel = el.querySelector<HTMLElement>('.mc-list')!;
      const items = [...el.querySelectorAll<HTMLInputElement>('[data-mc]')];
      added.push(el);
      ticked = () => items.filter((x) => x.checked).map((x) => x.dataset.mc as string);
      const paint = () => {
        const n = ticked!().length;
        all.checked = n > 0;
        all.indeterminate = n > 0 && n < items.length;
        fold.textContent = `${panel.hidden && !n ? 'choose' : n === items.length ? 'all' : n ? `${n} of ${items.length}` : 'none'} ${panel.hidden ? '▸' : '▾'}`;
      };
      const set = (xs: HTMLInputElement[], on: boolean) => xs.forEach((x) => (x.checked = on));
      all.addEventListener('change', () => (set(items, all.checked), paint()));
      el.addEventListener('change', (e: Event) => (e.target as Element).matches('[data-mc]') && paint());
      el.addEventListener('click', (e: MouseEvent) => {
        if ((e.target as Element).closest('[data-mc-fold]')) {
          panel.hidden = !panel.hidden;
          if (!panel.hidden && !ticked!().length) set(items, true);
          return paint();
        }
        const g = (e.target as Element).closest('[data-mc-g]');
        if (!g) return;
        const mine = [...g.parentElement!.querySelectorAll<HTMLInputElement>('[data-mc]')];
        set(mine, !mine.every((x) => x.checked));
        paint();
      });
      paint();
    }
    if (label) {
      inp.insertAdjacentHTML('beforebegin', `<span class="m-lbl">${esc(label)}${about ? hint(about) : ''}</span>`);
      added.push(inp.previousElementSibling!);
    }
    let path: HTMLInputElement | null = null, note: HTMLElement | null = null, own = false;
    const follow = () => {
      if (!own) path!.value = folder!.follow(inp.value.trim());
      if (doc.activeElement !== path) path!.scrollLeft = path!.scrollWidth;
      note!.textContent = folder!.note?.(path!.value.trim()) || '';
    };
    if (folder) {
      inp.insertAdjacentHTML('afterend', `<div class="m-folder"><span class="m-lbl">folder${folder.about ? hint(folder.about) : ''}</span><div class="m-frow"><input class="m-path" autocomplete="off" spellcheck="false">${folder.pick ? '<button class="outline" data-browse>browse…</button>' : ''}</div><span class="m-note"></span></div>`);
      const fd = inp.nextElementSibling!;
      added.push(fd);
      path = fd.querySelector('.m-path') as HTMLInputElement;
      note = fd.querySelector('.m-note');
      part('[data-ok]').innerHTML = 'create<kbd>↵</kbd>';
      path.addEventListener('input', () => {
        own = true;
        follow();
      });
      inp.addEventListener('input', follow);
    }
    part('.bt').textContent = title;
    sayIt(text);
    if (menu || tks.length) reTick();
    if (warn) {
      part('p').insertAdjacentHTML('afterend', `<p class="m-warn">${esc(warn)}</p>`);
      added.push(part('.m-warn'));
    }
    if (safe) {
      part('p').insertAdjacentHTML('afterend', `<p class="m-safe">${esc(safe)}</p>`);
      added.push(part('.m-safe'));
    }
    const lines = (list || []).filter((l) => l.names.length);
    if (lines.length) {
      part('p').insertAdjacentHTML('afterend', `<div class="m-list">${lines.map((l) => `<div class="m-li"><i aria-label="${esc(l.kind)}s">${gem(l.kind)}</i><span>${l.names.map(esc).join(', ')}</span></div>`).join('')}</div>`);
      added.push(part('.m-list'));
    }
    if (code != null) {
      part('p').insertAdjacentHTML('afterend', codeBox(code));
      added.push(part('.m-codebox'));
      part('.box').classList.add('m-wide');
    }
    inp.hidden = confirm;
    inp.value = value;
    inp.placeholder = placeholder;
    m.hidden = false;
    if (folder) follow();
    const para = part('p');
    if (ticks?.say && tks.length) {
      const ids = tks.map((x) => x.dataset.tk!), now = para.innerHTML;
      let h = 0;
      for (const on of [ids, ids.slice(1), []]) {
        sayIt(ticks.say(on.length, ids.length, on));
        h = Math.max(h, para.offsetHeight);
      }
      para.innerHTML = now;
      para.style.minHeight = h + 'px';
    }
    centreOver(part('.box'));
    let over = false;
    const opened = performance.now();
    const okBtn = held ? (m.querySelector('[data-ok]') as HTMLElement | null) : null;
    const hold = okBtn ? holdFor(okBtn) : null;
    const onAbort = () => !over && cancel();
    signal?.addEventListener('abort', onAbort, { once: true });
    const done = (v: unknown) => {
      if (over) return;
      over = true;
      signal?.removeEventListener('abort', onAbort);
      hold?.stop();
      m.hidden = true;
      row.innerHTML = plain;
      for (const el of added) el.remove();
      part('.box').classList.remove('m-wide');
      para.style.minHeight = '';
      if (folder) inp.removeEventListener('input', follow);
      hideTip();
      doc.removeEventListener('keydown', onKey, true);
      m.removeEventListener('click', onClick);
      m.removeEventListener('wheel', onWheel);
      if (back?.isConnected) back.focus();
      resolve(v);
      for (const fn of [...closeWatchers]) fn();
    };
    const made = () => {
      const name = inp.value.trim(), at = path!.value.trim();
      if (!name && !own) return inp.focus();
      if (!at) return path!.focus();
      done({ name, path: at });
    };
    const browse = async () => {
      const r = await folder!.pick!(path!.value.trim());
      if (!r || m.hidden) return;
      path!.value = r;
      own = true;
      if (!inp.value.trim()) inp.value = folderName(r);
      follow();
      inp.focus();
    };
    const chose = (v: unknown) => (tks.length && !said().length ? undefined : done(ticked ? { value: v, ticked: ticked() } : tks.length ? { value: v, ticked: said() } : box ? { value: v, tick: box.checked, ...(box2 && { tick2: box2.checked }) } : v));
    const ok = () => (folder ? made() : choices ? chose(choices[top()].value) : done(box ? { tick: box.checked } : confirm ? true : inp.value.trim() || (blank ? '' : null)));
    const cancel = () => done(choices || box || menu ? null : confirm ? false : null);
    const openMenu = () => {
      const b = mb();
      if (!b || b.disabled) return;
      menu!.open(b, (v) => !over && done({ value: v, ticked: said() }), said());
      onMenuClose(() => (shut = performance.now()), { once: true });
      focusInMenu('.set-rows button.mi:not(:disabled)');
    };
    let shut = 0;
    const onKey = (e: KeyboardEvent) => {
      if (inMenu(e.target)) return;
      if (menu && e.key !== 'Escape') {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          ((e.target as HTMLElement).closest?.<HTMLElement>('#modal button') || (main ? (row.querySelector('[data-main]') as HTMLElement) : null))?.click();
        }
        return;
      }
      if (box && e.key === ' ' && e.target !== box && e.target !== box2) {
        e.preventDefault();
        box.checked = !box.checked;
        box.dispatchEvent(new Event('change'));
      } else if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Enter' && hold?.held()) return;
        e.key === 'Escape' ? cancel() : (e.target as Element).matches?.('[data-browse]') ? browse() : ok();
      }
    };
    const onClick = (e: MouseEvent) => {
      const c = (e.target as Element).closest<HTMLElement>('[data-choice]');
      if ((c || (e.target as Element).closest('[data-ok]')) && hold?.held()) return;
      if ((e.target as Element).closest('[data-mn]')) openMenu();
      else if ((e.target as Element).closest('[data-end]')) done({ value: end!.value, ticked: said() });
      else if ((e.target as Element).closest('[data-main]')) !(e.target as Element).closest<HTMLButtonElement>('[data-main]')!.disabled && done({ value: main!.value, ticked: said() });
      else if (c) chose(choices![+c.dataset.choice!].value);
      else if ((e.target as Element).closest('[data-browse]')) browse();
      else if ((e.target as Element).closest('[data-ok]')) ok();
      else if ((e.target as Element).closest('[data-cancel]') || (e.target === m && performance.now() - shut > 500 && performance.now() - opened > 400)) cancel();
    };
    const onWheel = (e: WheelEvent) => {
      if (e.target !== m) return;
      m.style.pointerEvents = 'none';
      let el = doc.elementFromPoint(e.clientX, e.clientY);
      m.style.pointerEvents = '';
      const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? (doc.defaultView || window).innerHeight : 1;
      for (; el; el = el.parentElement) {
        const { overflowY, overflowX } = getComputedStyle(el);
        const y = /auto|scroll/.test(overflowY) && el.scrollHeight > el.clientHeight && e.deltaY;
        const x = /auto|scroll/.test(overflowX) && el.scrollWidth > el.clientWidth && e.deltaX;
        if (y || x) return el.scrollBy(x ? e.deltaX * k : 0, y ? e.deltaY * k : 0);
      }
    };
    doc.addEventListener('keydown', onKey, true);
    m.addEventListener('click', onClick);
    m.addEventListener('wheel', onWheel, { passive: true });
    setTimeout(() => {
      if (over) return;
      (menu ? (main && m.querySelector<HTMLElement>('[data-main]')) || mb() || part('[data-cancel]') : confirm ? part('[data-ok]') : inp).focus();
      if (pick && !confirm) inp.setSelectionRange(...pick);
    }, 0);
  });
}
