import { bands, fileManager, menuHead, popMenu } from './controls.ts';
import { icon } from './icon.ts';
import { esc } from './text.ts';
import { $, baseName, track } from './util.ts';

let hovered: Element | null = null;
const hoverCard = () => {
  let c = $('#img-hover');
  if (!c) {
    c = document.createElement('div');
    c.id = 'img-hover';
    c.innerHTML = '<img alt=""><code></code>';
    document.body.append(c);
  }
  return c;
};
export function imgHover(el: Element | null, url?: string, rel?: string) {
  if (el === hovered) return;
  hovered = el;
  const c = hoverCard();
  c.hidden = !el;
  if (!el) return;
  c.querySelector('img')!.src = url!;
  c.querySelector('code')!.textContent = rel!;
  const r = el.getBoundingClientRect(), up = r.top > innerHeight / 2;
  c.style.left = Math.max(8, Math.min(r.left, innerWidth - 330)) + 'px';
  c.style.top = up ? 'auto' : r.bottom + 6 + 'px';
  c.style.bottom = up ? innerHeight - r.top + 6 + 'px' : 'auto';
}
addEventListener('keydown', () => imgHover(null), true);

export async function copyPicture(src: string, link?: string | null) {
  const png = (async () => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight);
    c.getContext('2d')!.drawImage(img, 0, 0);
    return c.convertToBlob({ type: 'image/png' });
  })();
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png, ...(link ? { 'text/plain': new Blob([link], { type: 'text/plain' }) } : {}) })]);
  } catch (e) {
    if (!link) throw e;
    await navigator.clipboard.writeText(link);
  }
}

const COPY_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.6"/><path d="M10.5 3.8V3.5a1.6 1.6 0 0 0-1.6-1.6H3.5A1.6 1.6 0 0 0 1.9 3.5v5.4a1.6 1.6 0 0 0 1.6 1.6h.3"/></svg>';
const CHECK_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 5"/></svg>';

type ViewOpts = { open?: Record<string, () => unknown>; pics?: string[] };
export function viewImage(first: string, { open, pics = [] }: ViewOpts = {}) {
  const back = document.activeElement as HTMLElement;
  const list = pics.includes(first) ? pics : [first];
  let at = list.indexOf(first), src = first;
  const v = document.createElement('div');
  v.className = 'img-view' + (list.length > 1 ? ' has-strip' : '');
  v.tabIndex = -1;
  v.innerHTML = `<img src="${esc(src)}" alt=""><button type="button" class="img-view-copy" aria-label="copy the image">${COPY_SVG}</button>${open ? `<div class="img-view-open"><button type="button" data-o="tab">open in a tab</button><button type="button" data-o="out">show in ${fileManager()}</button></div>` : ''}${list.length > 1 ? `<div class="img-view-strip">${list.map((p, i) => `<button type="button" data-at="${i}"><img src="${esc(p)}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}`;
  const btn = v.querySelector('.img-view-copy') as HTMLButtonElement & { back?: ReturnType<typeof setTimeout> };
  const doCopy = async () => {
    try {
      await copyPicture(src);
      btn.innerHTML = CHECK_SVG;
      btn.removeAttribute('title');
    } catch {
      btn.title = 'Could not copy\nThe image did not reach the clipboard. Click to try again.';
    }
    clearTimeout(btn.back);
    btn.back = setTimeout(() => {
      btn.innerHTML = COPY_SVG;
      btn.removeAttribute('title');
    }, 1200);
  };
  const close = () => {
    v.remove();
    back?.focus?.();
  };
  const img = v.querySelector('img')!, strip = v.querySelector<HTMLElement>('.img-view-strip');
  let s = 1, x = 0, y = 0, dragged = false;
  const show = (i: number, first = false) => {
    if (i < 0 || i >= list.length || (i === at && !first)) return;
    at = i;
    src = list[i];
    img.src = src;
    s = 1;
    x = y = 0;
    apply();
    strip?.querySelector('.on')?.classList.remove('on');
    const on = strip?.children[i] as HTMLElement | undefined;
    on?.classList.add('on');
    if (strip && on) strip.scrollTo({ left: on.offsetLeft - (strip.clientWidth - on.offsetWidth) / 2, behavior: first ? 'instant' : 'smooth' });
  };
  let spun = 0, spunAt = 0;
  const apply = () => {
    const w = img.clientWidth * s / 2, h = img.clientHeight * s / 2;
    x = Math.max(-w, Math.min(w, x));
    y = Math.max(-h, Math.min(h, y));
    img.style.transform = s === 1 ? '' : `translate(${x}px, ${y}px) scale(${s})`;
    img.style.imageRendering = img.naturalWidth && s * img.clientWidth / img.naturalWidth >= 2 ? 'pixelated' : '';
    v.classList.toggle('zoomed', s > 1);
  };
  const zoomTo = (k: number, px = 0, py = 0) => {
    const max = Math.max(8, img.naturalWidth ? 32 * img.naturalWidth / img.clientWidth : 8), to = Math.max(1, Math.min(max, s * k));
    x = to === 1 ? 0 : px - (px - x) * to / s;
    y = to === 1 ? 0 : py - (py - y) * to / s;
    s = to;
    apply();
  };
  v.addEventListener('wheel', (e) => {
    e.preventDefault();
    const d = e.deltaY * (e.deltaMode === 1 ? 33 : 1);
    if (list.length > 1 && !e.ctrlKey) {
      if (Math.abs(d) >= 50) return show(at + Math.sign(d));
      if (e.timeStamp - spunAt > 200) spun = 0;
      spunAt = e.timeStamp;
      if (Number.isNaN(spun)) return;
      spun += d;
      if (Math.abs(spun) < 60) return;
      show(at + Math.sign(spun));
      spun = NaN;
      return;
    }
    zoomTo(Math.exp(-Math.sign(d) * Math.min(Math.abs(d) * (e.ctrlKey ? 0.01 : 0.0015), 0.5)), e.clientX - innerWidth / 2, e.clientY - innerHeight / 2);
  }, { passive: false });
  img.addEventListener('pointerdown', (e) => {
    dragged = false;
    if (e.button !== 0 || s === 1) return;
    let lx = e.clientX, ly = e.clientY, from = [lx, ly];
    v.classList.add('moving');
    track(e, {
      capture: img,
      move: (m) => {
        if (Math.hypot(m.clientX - from[0], m.clientY - from[1]) > 4) dragged = true;
        x += m.clientX - lx;
        y += m.clientY - ly;
        lx = m.clientX;
        ly = m.clientY;
        apply();
      },
      end: () => v.classList.remove('moving'),
    });
  });
  v.addEventListener('click', (e) => {
    if (dragged) return void (dragged = false);
    const o = (e.target as Element).closest<HTMLElement>('[data-o]');
    if (o) return close(), open![o.dataset.o!]();
    const t = (e.target as Element).closest<HTMLElement>('[data-at]');
    if (t) return show(+t.dataset.at!);
    (e.target as Element).closest('button') ? doCopy() : close();
  });
  img.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const row = (k: string, ic: string, label: string, tip: string) => `<button class="mi" data-k="${k}" title="${label}&#10;${tip}"><i class="tb-ic">${ic}</i><span class="mi-n">${label}</span></button>`;
    const url = new URL(src, location.href), path = url.searchParams.get('path') || '', name = baseName(path) || 'picture';
    const html = menuHead(icon('image'), name) + bands({ actions: row('copy', icon('copy'), 'copy image', 'Copies the picture to paste elsewhere.') + (open ? '<div class="sep"></div>' + row('tab', icon('file'), 'open in a tab', 'Opens the picture as a tab of its own.') + row('out', icon('folder'), `show in ${fileManager()}`, 'Opens the folder that holds the picture, with the picture selected.') : '') });
    popMenu(e.clientX, e.clientY, html, (b) => {
      if (b.dataset.k === 'copy') return doCopy();
      close();
      open?.[b.dataset.k!]?.();
    });
  });
  v.addEventListener('keydown', (e) => {
    const k = e.key;
    if (k === '+' || k === '=') zoomTo(1.25);
    else if (k === '-') zoomTo(0.8);
    else if (k === '0') zoomTo(1 / s);
    else if (k === 'ArrowLeft' || k === 'ArrowRight') show(at + (k === 'ArrowLeft' ? -1 : 1));
    else if (k !== 'Escape') return;
    e.stopPropagation();
    e.preventDefault();
    if (k === 'Escape') close();
  });
  document.body.append(v);
  show(at, true);
  v.focus();
}
