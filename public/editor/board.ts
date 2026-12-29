import { store } from '../base/util.ts';
import { esc } from '../base/text.ts';
import { onSize } from '../base/measure.ts';
import { hideMenu, ICONS, rowIcons } from '../base/controls.ts';
import { EDIT_ICONS, editHead, editMenu } from '../base/editmenu.ts';
import { readB64 } from '../base/chips.ts';
import { tell } from '../base/notify.ts';
import { isOff, onPref } from '../base/prefs.ts';
import { createCanvas, createHistory, grow, H, NS, PAD, picture, r1, readBoard, union, W } from './boardfile.ts';
import type { Box, Camera, Drawn } from './boardfile.ts';
import { takePics, type Pic } from './boardimages.ts';
import { createSelect, isPhoto, putAttrs, shifted, type Change } from './boardselect.ts';

type Tool = { glyph: string; label: string; width?: number; opacity?: number; title?: string };
type Gone = [Element, ChildNode | null];
type Op = { add?: Element[]; del?: Gone[]; set?: Change[]; bg?: string[] };

const ZMIN = 0.0001;
const ZMAX = 16;
const FILE_MAX = 4096;
const FULL = 15e6;
const CLIP = 'application/x-pm-board';
const OVERLAYS = '.bd-rail, .bd-zoom';

const BACKGROUNDS = [
  { name: 'paper', hex: '#fbf8f1' },
  { name: 'white', hex: '#ffffff' },
  { name: 'slate', hex: '#252a33' },
  { name: 'chalk', hex: '#24332b' },
  { name: 'night', hex: '#0d0d14' },
];
const INKS = ['#1d1f24', '#ffffff', '#d0474f', '#e8873a', '#e6b450', '#4caf6a', '#3f8fd0', '#8a5cd0', '#e070b0', '#8a6a4a'];
const TOOLS: Record<string, Tool> = {
  select: { glyph: '↖\ufe0e', label: 'select', title: 'Select\nClick something or drag a box around it to move, copy or delete it.' },
  pen: { glyph: '✎', label: 'pen', title: 'Pen\nDraws thin, solid lines.', width: 4, opacity: 1 },
  brush: { glyph: '▬', label: 'brush', title: 'Brush\nPaints wide, see-through strokes.', width: 22, opacity: 0.55 },
  eraser: { glyph: '⌫', label: 'eraser', title: 'Eraser\nRubs out what you drew.', width: 24 },
  hand: { glyph: '✥', label: 'move', title: 'Move\nDrag to move around the board.\n\nYou can also drag with the right or middle mouse button.' },
};
const TOOL_KEYS: Record<string, string> = { select: '=v:select', hand: '=space:hold to move around' };
const ARROWS: Record<string, number[]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const SIZES = [0.25, 0.5, 1, 2, 4, 8];

const toolBtn = (k: string, on: boolean) => `<button class="tl ${on ? 'on' : ''}" data-tool="${k}" title="${esc(TOOLS[k].title || TOOLS[k].label)}"${TOOL_KEYS[k] ? ` data-tip-keys="${TOOL_KEYS[k]}"` : ''}${isOff('board:off', k) ? ' hidden' : ''}>${TOOLS[k].glyph}</button>`;
export const boardToolsPic = () => `<div class="bd-rail">${Object.keys(TOOLS).map((k) => toolBtn(k, k === 'pen').replace(' hidden>', '>')).join('')}</div>`;
rowIcons(Object.fromEntries(Object.entries(TOOLS).map(([k, t]) => [`board:off:${k}`, () => t.glyph])));

export const emptyBoard = (bg = BACKGROUNDS[0].hex) =>
  `<svg xmlns="${NS}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" data-mind="board">\n<rect class="bg" width="${W}" height="${H}" fill="${bg}"/>\n<g class="ink"></g>\n</svg>\n`;

const lum = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return (0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)) / 255;
};

export function createBoard(host: HTMLElement, { onChange, onPress }: { onChange?: () => void; onPress?: () => void }) {
  host.innerHTML = `
    <div class="bd-stage" tabindex="0"><svg xmlns="${NS}">
      <defs><pattern id="bd-dots" patternUnits="userSpaceOnUse"><circle/></pattern></defs>
      <rect class="bg"/><rect class="grid" fill="url(#bd-dots)"/><g class="under"></g><g class="ink"></g></svg>
      <div class="bd-rail"></div>
      <div class="bd-zoom"><button data-zout>−</button><button data-z100></button><button data-zin>+</button><button data-fit title="Fit\nShows the whole drawing." data-tip-keys="=f:fit">fit</button></div></div>`;
  const tools = host.querySelector('.bd-rail') as HTMLElement;
  const stage = host.querySelector('.bd-stage') as HTMLElement;
  const svg = stage.querySelector('svg')!;
  const bg = svg.querySelector('.bg') as SVGRectElement;
  const grid = svg.querySelector('.grid') as SVGRectElement;
  const pat = svg.querySelector('pattern')!;
  const dot = pat.querySelector('circle')!;
  const under = svg.querySelector('.under') as SVGGElement;
  const ink = svg.querySelector('.ink') as SVGGElement;
  const zoomLbl = stage.querySelector('[data-z100]') as HTMLElement;

  const st = { tool: 'pen', ink: INKS[0], size: 1, fill: BACKGROUNDS[0].hex, rail: store.get('boardRail', true) as boolean };

  function view(cam: Camera) {
    const vw = cam.w / cam.z, vh = cam.h / cam.z;
    svg.setAttribute('viewBox', `${cam.x} ${cam.y} ${vw} ${vh}`);
    for (const r of [bg, grid]) {
      r.setAttribute('x', cam.x as unknown as string);
      r.setAttribute('y', cam.y as unknown as string);
      r.setAttribute('width', vw as unknown as string);
      r.setAttribute('height', vh as unknown as string);
    }
    bg.setAttribute('fill', st.fill);
    let step = 24;
    while (step * cam.z < 24) step *= 5;
    while (step * cam.z > 120) step /= 5;
    pat.setAttribute('width', step as unknown as string);
    pat.setAttribute('height', step as unknown as string);
    dot.setAttribute('cx', (step / 2) as unknown as string);
    dot.setAttribute('cy', (step / 2) as unknown as string);
    dot.setAttribute('r', (1.1 / cam.z) as unknown as string);
    dot.setAttribute('fill', lum(st.fill) > 0.5 ? 'rgba(0,0,0,.16)' : 'rgba(255,255,255,.14)');
    zoomLbl.textContent = cam.zoomText();
    select.zoomed();
  }

  const canvas = createCanvas({ stage, ink, zMin: ZMIN, zMax: ZMAX, smooth: true, minDist: 1.5, panClass: 'panning', spaceClass: 'can-pan', onView: view });
  const { cam } = canvas;
  canvas.bindPinch();
  canvas.bindWheel({ ignore: '.bd-rail', smartPan: true });
  const select = createSelect({ svg, ink, canvas, onChange: (set) => (set.forEach((c) => putAttrs(c.el, c.to)), history.push({ set }), select.refresh()) });
  const pics = takePics(stage, canvas, { ignore: OVERLAYS, add: addPics });

  function bounds() {
    const boxes: Box[] = [];
    if (ink.children.length) {
      const b = ink.getBBox(), fat = Math.max(0, ...[...ink.children].map((el) => Number(el.getAttribute('stroke-width')) || 0)) / 2;
      boxes.push(grow({ x: b.x, y: b.y, w: b.width, h: b.height }, fat));
    }
    if (under.children.length) {
      const b = under.getBBox();
      boxes.push(grow({ x: b.x, y: b.y, w: b.width, h: b.height }, -Math.min(PAD, b.width / 2, b.height / 2)));
    }
    return boxes.length ? boxes.reduce(union) : null;
  }

  const fit = () => cam.fit(bounds(), PAD, { center: true, fallback: { x: 0, y: 0, w: W, h: H } });

  let fitPending = true;
  onSize(stage, { name: 'board.size', live: true, write: () => {
    const r = stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    cam.setSize(r.width, r.height, true);
    if (fitPending) {
      fitPending = false;
      fit();
    } else cam.render();
  } });

  function renderTools() {
    stage.dataset.tool = st.tool;
    tools.classList.toggle('folded', !st.rail);
    if (!st.rail) {
      tools.innerHTML = `<button data-unfold>${TOOLS[st.tool].glyph}<i style="--c:${st.ink}"></i></button>`;
      return;
    }
    tools.innerHTML =
      `<button class="fold" data-fold>‹</button>` +
      Object.keys(TOOLS).map((k) => toolBtn(k, st.tool === k)).join('') +
      `<span class="sep"></span>` +
      SIZES.map((s, i) => `<button class="sz ${st.size === s ? 'on' : ''}" data-size="${s}"><i style="--d:${3 + i * 2.6}px"></i></button>`).join('') +
      `<span class="sep"></span>` +
      INKS.map((c) => `<button class="sw ${st.ink === c ? 'on' : ''}" data-ink="${c}" style="--c:${c}" aria-label="${c}"></button>`).join('') +
      `<label class="sw pick ${INKS.includes(st.ink) ? '' : 'on'}" style="--c:${st.ink}"><input type="color" value="${st.ink}"></label>` +
      `<span class="sep"></span>` +
      `<button data-undo title="Undo\nTakes back the last change." data-tip-keys="=ctrl+z:undo" ${history.canUndo() ? '' : 'disabled'}>↶</button>` +
      `<button data-redo title="Redo\nBrings back what you took back." data-tip-keys="=ctrl+y:redo;=ctrl+shift+z:redo" ${history.canRedo() ? '' : 'disabled'}>↷</button>` +
      `<button class="wide" data-clear>clear</button>` +
      `<span class="sep"></span>` +
      BACKGROUNDS.map((b) => `<button class="sw bgc ${st.fill === b.hex ? 'on' : ''}" data-bg="${b.hex}" style="--c:${b.hex}" aria-label="background: ${b.name}"></button>`).join('');
  }

  const changed = () => {
    renderTools();
    onChange?.();
  };

  function setTool(tool: string) {
    st.tool = tool;
    if (tool !== 'select') select.clear();
    renderTools();
  }

  function apply(op: Op, back: boolean) {
    if (op.add) for (const el of op.add) back ? el.remove() : ink.append(el);
    if (op.del) {
      if (back) for (const [el, next] of [...op.del].reverse()) ink.insertBefore(el, next?.parentNode === ink ? next : null);
      else for (const [el] of op.del) el.remove();
    }
    if (op.set) for (const c of op.set) putAttrs(c.el, back ? c.from : c.to);
    if (op.bg) {
      st.fill = op.bg[back ? 0 : 1];
      cam.render();
    }
    const shown = op.set?.map((c) => c.el) || (back ? op.del?.map(([el]) => el) : op.add);
    select.refresh(st.tool === 'select' ? shown : undefined);
  }

  const history = createHistory<Op>({ limit: 200, apply, onChange: changed });

  const locked = () => host.classList.contains('locked');
  const weight = (els: Iterable<Element>) => [...els].reduce((n, el) => n + 200 + (el.getAttribute(isPhoto(el) ? 'href' : 'd') || '').length, 0);
  function put(els: Element[]) {
    if (!els.length || locked()) return;
    if (weight([...ink.children, ...under.children, ...els]) > FULL) return tell(stage, { title: 'This board is full', line: `A board holds up to ${FULL / 1e6} MB, pictures included`, ms: 2500 });
    ink.append(...els);
    setTool('select');
    select.choose(els);
    history.push({ add: els });
  }
  async function addPics(got: Pic[], live: () => boolean) {
    const els = await Promise.all(got.map(async ({ file, box }) => picture(`data:${file.type};base64,${await readB64(file)}`, box)));
    if (live()) put(els);
  }
  function remove(els: Element[]) {
    if (!els.length || locked()) return;
    const del = els.map((el): Gone => [el, el.nextSibling]);
    for (const el of els) el.remove();
    select.refresh();
    history.push({ del });
  }
  const copyOf = (els: Element[], dx: number, dy: number) =>
    els.map((el) => {
      const c = el.cloneNode() as Element;
      putAttrs(c, shifted(el, dx, dy).to);
      return c;
    });
  const duplicate = () => put(copyOf(select.list(), r1(20 / cam.z), r1(20 / cam.z)));
  let nudged: { op: Op; at: number } | null = null;
  function nudge([x, y]: number[], far: boolean) {
    if (locked()) return;
    const by = Math.max(0.1, r1((far ? 10 : 1) / cam.z)), els = select.list(), last = nudged && history.last() === nudged.op && performance.now() - nudged.at < 800 ? nudged.op.set! : null;
    const set = els.map((el) => shifted(el, x * by, y * by)), same = last?.length === set.length && last.every((c, i) => c.el === set[i].el);
    for (const c of set) putAttrs(c.el, c.to);
    select.refresh();
    if (same) last!.forEach((c, i) => (c.to = set[i].to));
    const op = same ? nudged!.op : { set };
    nudged = { op, at: performance.now() };
    if (same) changed();
    else history.push(op);
  }

  function eraseAt(e: PointerEvent, del: Gone[]) {
    const r = (TOOLS.eraser.width! * st.size) / 2;
    const hit = new Set<Element>();
    for (let k = 0; k <= 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const [x, y] = k === 8 ? [e.clientX, e.clientY] : [e.clientX + Math.cos(a) * r, e.clientY + Math.sin(a) * r];
      for (const el of document.elementsFromPoint(x, y)) if (el.parentNode === ink && !isPhoto(el)) hit.add(el);
    }
    for (const el of hit) {
      del.push([el, el.nextSibling]);
      el.remove();
    }
  }

  let rightAt: number[] | null = null;
  stage.addEventListener('pointerdown', (e) => {
    if ((e.target as Element).closest(OVERLAYS)) return;
    rightAt = e.button === 2 ? [e.clientX, e.clientY] : null;
    onPress?.();
    e.preventDefault();
    stage.focus();
    if (canvas.touchDown(e)) return;
    if (st.tool === 'hand' || canvas.space() || e.button === 1 || e.button === 2) return void canvas.pan(e);
    if (e.button !== 0) return;
    if (st.tool === 'select') return select.down(e);
    if (st.tool === 'eraser') {
      const del: Gone[] = [];
      return void canvas.erase(e, { onAt: (ev) => eraseAt(ev, del), onEnd: () => del.length && history.push({ del }) });
    }
    const t = TOOLS[st.tool];
    canvas.draw(e, {
      color: st.ink,
      width: r1(Math.max(0.1, t.width! * st.size)),
      opacity: t.opacity ?? 1,
      onEnd: (el) => history.push({ add: [el] }),
    });
  });
  stage.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if ((e.target as Element).closest('.bd-rail')) return hideMenu(e.clientX, e.clientY, 'board');
    if ((e.target as Element).closest('.bd-zoom') || (rightAt && Math.hypot(e.clientX - rightAt[0], e.clientY - rightAt[1]) > 4)) return;
    const el = select.itemAt(e);
    if (!el) return;
    canvas.cancel();
    if (st.tool !== 'select') setTool('select');
    if (!select.has(el)) select.choose([el]);
    const n = select.size();
    editMenu(e.clientX, e.clientY, editHead(n > 1 ? `${n} selected` : isPhoto(el) ? 'image' : 'drawing'), [
      [
        { icon: EDIT_ICONS.cut, label: 'cut', key: 'ctrl x', run: () => clip('cut') },
        { icon: EDIT_ICONS.copy, label: 'copy', key: 'ctrl c', run: () => clip('copy') },
        { icon: EDIT_ICONS.add, label: 'duplicate', key: 'ctrl d', run: duplicate },
      ],
      [{ icon: ICONS.bin, label: 'delete', key: 'delete', run: () => remove(select.list()) }],
    ]);
  });

  stage.addEventListener('copy', (e) => copyOut(e));
  stage.addEventListener('cut', (e) => copyOut(e) && remove(select.list()));
  function copyOut(e: ClipboardEvent) {
    const els = select.list();
    if (!els.length || !e.clipboardData) return false;
    e.preventDefault();
    e.clipboardData.setData(CLIP, markup(els));
    return true;
  }
  function clip(what: 'copy' | 'cut') {
    const take = (e: ClipboardEvent) => (e.stopPropagation(), copyOut(e) && what === 'cut' && remove(select.list()));
    document.addEventListener(what, take, true);
    stage.focus();
    document.execCommand(what);
    document.removeEventListener(what, take, true);
  }
  function pasteIn(e: ClipboardEvent) {
    if (locked()) return false;
    const text = e.clipboardData?.getData(CLIP);
    if (!text && !pics.paste(e)) return false;
    stage.focus();
    if (!text) return true;
    e.preventDefault();
    const { items } = readBoard(`<svg xmlns="${NS}" data-mind="board"><g class="ink">${text}</g></svg>`);
    if (!items.length) return true;
    ink.append(...items);
    select.refresh(items);
    const b = select.box()!, [x, y] = pics.spot();
    for (const el of items) el.remove();
    for (const el of items) putAttrs(el, shifted(el, r1(x - b.x - b.w / 2), r1(y - b.y - b.h / 2)).to);
    select.refresh();
    put(items);
    return true;
  }
  stage.addEventListener('paste', pasteIn);

  stage.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey, some = select.size() > 0;
    if (canvas.busy() && k !== ' ' && k !== 'escape') return void (e.preventDefault(), e.stopPropagation());
    if (e.key === ' ') canvas.setSpace(true);
    else if (ctrl) {
      if (k === 'z' && !e.shiftKey) locked() || history.undo();
      else if (k === 'y' || (k === 'z' && e.shiftKey)) locked() || history.redo();
      else if (k === '0') fit();
      else if (k === 'a') (setTool('select'), select.choose([...ink.children]));
      else if (k === 'd' && some) duplicate();
      else return;
    } else if (k === 'delete' || k === 'backspace') remove(select.list());
    else if (k === 'escape' && some) select.clear();
    else if (ARROWS[e.key] && some) nudge(ARROWS[e.key], e.shiftKey);
    else if (k === 'v' && !e.altKey) setTool('select');
    else if (k === '+' || k === '=') cam.zoomAt(1.25);
    else if (k === '-') cam.zoomAt(0.8);
    else if (k === 'f') fit();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  stage.addEventListener('keyup', (e) => e.key === ' ' && canvas.setSpace(false));
  stage.addEventListener('blur', () => canvas.setSpace(false));

  stage.querySelector('.bd-zoom')!.addEventListener('click', (e) => {
    const d = (e.target as Element).closest('button')?.dataset;
    if (!d) return;
    if ('zin' in d) cam.zoomAt(1.25);
    else if ('zout' in d) cam.zoomAt(0.8);
    else if ('z100' in d) cam.zoomAt(1 / cam.z);
    else if ('fit' in d) fit();
  });

  tools.addEventListener('click', (e) => {
    const b = (e.target as Element).closest('button');
    if (!b) return;
    const d = b.dataset;
    if ('fold' in d || 'unfold' in d) {
      st.rail = 'unfold' in d;
      store.set('boardRail', st.rail);
    } else if (d.tool) return setTool(d.tool);
    else if (d.size) st.size = Number(d.size);
    else if (d.ink) {
      st.ink = d.ink;
      if (!TOOLS[st.tool].opacity) return setTool('pen');
    } else if ('undo' in d) return void history.undo();
    else if ('redo' in d) return void history.redo();
    else if ('clear' in d) {
      if (!ink.children.length) return;
      const op = { del: [...ink.children].map((el): Gone => [el, el.nextSibling]) };
      ink.replaceChildren();
      select.refresh();
      return history.push(op);
    } else if (d.bg) {
      const from = st.fill;
      if (from === d.bg) return;
      st.fill = d.bg;
      cam.render();
      return history.push({ bg: [from, d.bg] });
    }
    renderTools();
  });
  tools.addEventListener('input', (e) => {
    if ((e.target as HTMLInputElement).type !== 'color') return;
    st.ink = (e.target as HTMLInputElement).value;
    if (!TOOLS[st.tool].opacity) (st.tool = 'pen'), select.clear();
    ((e.target as HTMLInputElement).parentNode as HTMLElement).style.setProperty('--c', st.ink);
  });
  onPref('board:off', renderTools);
  tools.addEventListener('change', (e) => (e.target as HTMLInputElement).type === 'color' && renderTools());

  const ser = new XMLSerializer();
  const markup = (els: Element[]) =>
    els.map((el) => '  ' + (isPhoto(el) ? `<image ${['x', 'y', 'width', 'height', 'href'].map((k) => `${k}="${esc(el.getAttribute(k) || '')}"`).join(' ')}/>` : ser.serializeToString(el).replace(/ xmlns="[^"]*"/, ''))).join('\n');
  function withOld(items: Drawn[]) {
    const old = new Map([...ink.children].filter(isPhoto).map((el) => [el.getAttribute('href'), el]));
    return items.map((el) => {
      const href = isPhoto(el) ? el.getAttribute('href') : null, had = href && old.get(href);
      if (!had) return el;
      old.delete(href);
      for (const { name, value } of el.attributes) if (name !== 'href') had.setAttribute(name, value);
      return had;
    });
  }

  return {
    load(text: string, keep = false) {
      canvas.cancel();
      history.clear();
      if (!keep) pics.forget();
      const { fill, items, pic } = readBoard(text || emptyBoard());
      st.fill = fill || BACKGROUNDS[0].hex;
      ink.replaceChildren(...withOld(items));
      select.refresh([]);
      if (!pic) under.replaceChildren();
      else if (!under.firstChild?.isEqualNode(pic)) under.replaceChildren(pic);
      renderTools();
      if (keep) return;
      if (cam.w > 1 && stage.getBoundingClientRect().width) fit();
      else fitPending = true;
    },
    serialize() {
      const u = under.children.length ? `<g class="under">\n${markup([...under.children])}\n</g>\n` : '';
      const b = bounds();
      const [x, y, w, h] = b ? [b.x - PAD, b.y - PAD, b.w + 2 * PAD, b.h + 2 * PAD].map((v) => Math.round(v)) : [0, 0, W, H];
      const k = Math.min(1, FILE_MAX / Math.max(w, h));
      return `<svg xmlns="${NS}" viewBox="${x} ${y} ${w} ${h}" width="${Math.round(w * k)}" height="${Math.round(h * k)}" data-mind="board">\n<rect class="bg" x="${x}" y="${y}" width="${w}" height="${h}" fill="${st.fill}"/>\n${u}<g class="ink">\n${markup([...ink.children])}\n</g>\n</svg>\n`;
    },
    focus: () => stage.focus(),
    paste: pasteIn,
  };
}
