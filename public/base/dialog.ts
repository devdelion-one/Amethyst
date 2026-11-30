import { codeBox } from './codebox.ts';
import { focusInMenu, inMenu, onMenuClose } from './controls.ts';
import { gem } from './kinds.ts';
import { holdFor } from './settle.ts';
import { esc } from './text.ts';
import { hideTip, hint } from './tips.ts';
import { $, folderName } from './util.ts';

type AskCheck = { id: string; name: string; group?: string; on?: boolean; busy?: string; mark?: string };
interface AskOpts {
  title: string;
  text?: string;
  warn?: string;
  safe?: string;
  code?: string;
  value?: string;
  placeholder?: string;
  confirm?: boolean;
  choices?: { label: unknown; value: unknown; main?: boolean }[] | null;
  pick?: [number, number] | null;
  tick?: string | null;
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
export const modalOpen = (): boolean => !$('#modal').hidden;
export function onModalClose(fn: () => void): () => void {
  closeWatchers.add(fn);
  return () => void closeWatchers.delete(fn);
}

export function ask({ title, text = '', warn = '', safe = '', code, value = '', placeholder = '', confirm = false, choices = null, pick = null, tick = null, tick2 = null, label = '', about = '', folder = null, blank = false, list = null, checks = null, ticks = null, menu = null, end = null, main = null, held = false, cancelLabel, signal }: AskOpts) {
  if (signal?.aborted) return Promise.resolve(choices || tick || menu ? null : confirm ? false : null);
  return new Promise<any>((resolve) => {
    const m = $('#modal');
    const inp = m.querySelector('input');
    const row = m.querySelector('.row');
    const plain = row.innerHTML;
    const top = () => Math.max(0, choices?.findIndex((c) => c.main) ?? 0);
    const back = document.activeElement as HTMLElement;
    const added: Element[] = [];
    let tks: HTMLInputElement[] = [];
    const mb = (): HTMLButtonElement | null => row.querySelector('[data-mn]') || (tks.length && !menu ? row.querySelector('[data-ok]') : null);
    const said = () => tks.filter((x) => x.checked).map((x) => x.dataset.tk!);
    const sayIt = (s: string) => (m.querySelector('p').innerHTML = esc(s).replace(/\*(.+?)\*/g, '<b>$1</b>'));
    const reTick = () => {
      const n = said().length, b = mb(), mm = row.querySelector('[data-main]');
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
      added.push(row.previousElementSibling);
      tks = [...row.previousElementSibling.querySelectorAll('[data-tk]')];
      row.previousElementSibling.addEventListener('change', onTick);
    }
    if (menu) {
      confirm = true;
      row.innerHTML = `<button data-cancel>cancel</button>${end ? `<button class="m-end" data-end>${esc(end.label)}</button>` : ''}<button class="${main ? '' : 'primary '}m-mn" data-mn aria-haspopup="menu">${esc(menu.label)}<span class="m-chev">▾</span></button>${main ? `<button class="primary m-main" data-main>${esc(main.label)}<kbd>↵</kbd></button>` : ''}`;
    }
    let box: HTMLInputElement | null = null, box2: HTMLInputElement | null = null;
    if (tick) {
      confirm = true;
      row.insertAdjacentHTML('beforebegin', `<label class="tick"><input type="checkbox"> ${esc(tick)}</label>`);
      added.push(row.previousElementSibling);
      box = row.previousElementSibling.firstElementChild;
      if (tick2) {
        row.insertAdjacentHTML('beforebegin', `<label class="tick"><input type="checkbox"> ${esc(tick2)}</label>`);
        added.push(row.previousElementSibling);
        box2 = row.previousElementSibling.firstElementChild;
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
      const el = row.previousElementSibling, all = el.querySelector('[data-mc-all]'), fold = el.querySelector('[data-mc-fold]'), panel = el.querySelector('.mc-list');
      const items = [...el.querySelectorAll('[data-mc]')];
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
      added.push(inp.previousElementSibling);
    }
    let path: HTMLInputElement | null = null, note: HTMLElement | null = null, own = false;
    const follow = () => {
      if (!own) path!.value = folder!.follow(inp.value.trim());
      if (document.activeElement !== path) path!.scrollLeft = path!.scrollWidth;
      note!.textContent = folder!.note?.(path!.value.trim()) || '';
    };
    if (folder) {
      inp.insertAdjacentHTML('afterend', `<div class="m-folder"><span class="m-lbl">folder${folder.about ? hint(folder.about) : ''}</span><div class="m-frow"><input class="m-path" autocomplete="off" spellcheck="false">${folder.pick ? '<button class="outline" data-browse>browse…</button>' : ''}</div><span class="m-note"></span></div>`);
      const fd = inp.nextElementSibling;
      added.push(fd);
      path = fd.querySelector('.m-path') as HTMLInputElement;
      note = fd.querySelector('.m-note');
      row.querySelector('[data-ok]').innerHTML = 'create<kbd>↵</kbd>';
      path.addEventListener('input', () => {
        own = true;
        follow();
      });
      inp.addEventListener('input', follow);
    }
    m.querySelector('.bt').textContent = title;
    sayIt(text);
    if (menu || tks.length) reTick();
    if (warn) {
      m.querySelector('p').insertAdjacentHTML('afterend', `<p class="m-warn">${esc(warn)}</p>`);
      added.push(m.querySelector('.m-warn'));
    }
    if (safe) {
      m.querySelector('p').insertAdjacentHTML('afterend', `<p class="m-safe">${esc(safe)}</p>`);
      added.push(m.querySelector('.m-safe'));
    }
    const lines = (list || []).filter((l) => l.names.length);
    if (lines.length) {
      m.querySelector('p').insertAdjacentHTML('afterend', `<div class="m-list">${lines.map((l) => `<div class="m-li"><i aria-label="${esc(l.kind)}s">${gem(l.kind)}</i><span>${l.names.map(esc).join(', ')}</span></div>`).join('')}</div>`);
      added.push(m.querySelector('.m-list'));
    }
    if (code != null) {
      m.querySelector('p').insertAdjacentHTML('afterend', codeBox(code));
      added.push(m.querySelector('.m-codebox'));
      m.querySelector('.box').classList.add('m-wide');
    }
    inp.hidden = confirm;
    inp.value = value;
    inp.placeholder = placeholder;
    m.hidden = false;
    if (folder) follow();
    const para = m.querySelector('p') as HTMLElement;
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
      m.querySelector('.box').classList.remove('m-wide');
      para.style.minHeight = '';
      if (folder) inp.removeEventListener('input', follow);
      hideTip();
      document.removeEventListener('keydown', onKey, true);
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
      let el = document.elementFromPoint(e.clientX, e.clientY);
      m.style.pointerEvents = '';
      const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1;
      for (; el; el = el.parentElement) {
        const { overflowY, overflowX } = getComputedStyle(el);
        const y = /auto|scroll/.test(overflowY) && el.scrollHeight > el.clientHeight && e.deltaY;
        const x = /auto|scroll/.test(overflowX) && el.scrollWidth > el.clientWidth && e.deltaX;
        if (y || x) return el.scrollBy(x ? e.deltaX * k : 0, y ? e.deltaY * k : 0);
      }
    };
    document.addEventListener('keydown', onKey, true);
    m.addEventListener('click', onClick);
    m.addEventListener('wheel', onWheel, { passive: true });
    setTimeout(() => {
      if (over) return;
      (menu ? (main && m.querySelector('[data-main]')) || mb() || m.querySelector('[data-cancel]') : confirm ? m.querySelector('[data-ok]') : inp).focus();
      if (pick && !confirm) inp.setSelectionRange(...pick);
    }, 0);
  });
}
