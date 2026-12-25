import { store } from '../base/util.ts';
import { esc } from '../base/text.ts';
import { onSize } from '../base/measure.ts';
import { createCanvas, createHistory, grow, H, NS, PAD, r1, readBoard, union, W } from './boardfile.ts';
import type { Box, Camera } from './boardfile.ts';

type Tool = { glyph: string; label: string; width?: number; opacity?: number; title?: string };
type Gone = [Element, ChildNode | null];
type Op = { add?: Element[]; del?: Gone[]; bg?: string[] };

const ZMIN = 0.0001;
const ZMAX = 16;
const FILE_MAX = 4096;

const BACKGROUNDS = [
  { name: 'paper', hex: '#fbf8f1' },
  { name: 'white', hex: '#ffffff' },
  { name: 'slate', hex: '#252a33' },
  { name: 'chalk', hex: '#24332b' },
  { name: 'night', hex: '#0d0d14' },
];
const INKS = ['#1d1f24', '#ffffff', '#d0474f', '#e8873a', '#e6b450', '#4caf6a', '#3f8fd0', '#8a5cd0', '#e070b0', '#8a6a4a'];
const TOOLS: Record<string, Tool> = {
  pen: { glyph: '✎', label: 'pen', title: 'Pen\nDraws thin, solid lines.', width: 4, opacity: 1 },
  brush: { glyph: '▬', label: 'brush', title: 'Brush\nPaints wide, see-through strokes.', width: 22, opacity: 0.55 },
  eraser: { glyph: '⌫', label: 'eraser', title: 'Eraser\nRubs out what you drew.', width: 24 },
  hand: { glyph: '✥', label: 'move', title: 'Move\nDrag to move around the board.\n\nYou can also drag with the right or middle mouse button.' },
};
const SIZES = [0.25, 0.5, 1, 2, 4, 8];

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
  }

  const canvas = createCanvas({ stage, ink, zMin: ZMIN, zMax: ZMAX, smooth: true, minDist: 1.5, panClass: 'panning', spaceClass: 'can-pan', onView: view });
  const { cam } = canvas;
  canvas.bindPinch();
  canvas.bindWheel({ ignore: '.bd-rail', smartPan: true });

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
      Object.entries(TOOLS)
        .map(([k, t]) => `<button class="tl ${st.tool === k ? 'on' : ''}" data-tool="${k}" title="${esc(t.title || t.label)}"${k === 'hand' ? ' data-tip-keys="=space:hold to move around"' : ''}>${t.glyph}</button>`)
        .join('') +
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

  function apply(op: Op, back: boolean) {
    if (op.add) for (const el of op.add) back ? el.remove() : ink.append(el);
    if (op.del) {
      if (back) for (const [el, next] of [...op.del].reverse()) ink.insertBefore(el, next?.parentNode === ink ? next : null);
      else for (const [el] of op.del) el.remove();
    }
    if (op.bg) {
      st.fill = op.bg[back ? 0 : 1];
      cam.render();
    }
  }

  const history = createHistory<Op>({ limit: 200, apply, onChange: changed });

  function eraseAt(e: PointerEvent, del: Gone[]) {
    const r = (TOOLS.eraser.width! * st.size) / 2;
    const hit = new Set<Element>();
    for (let k = 0; k <= 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const [x, y] = k === 8 ? [e.clientX, e.clientY] : [e.clientX + Math.cos(a) * r, e.clientY + Math.sin(a) * r];
      for (const el of document.elementsFromPoint(x, y)) if (el.parentNode === ink) hit.add(el);
    }
    for (const el of hit) {
      del.push([el, el.nextSibling]);
      el.remove();
    }
  }

  stage.addEventListener('pointerdown', (e) => {
    if ((e.target as Element).closest('.bd-zoom, .bd-rail')) return;
    onPress?.();
    e.preventDefault();
    stage.focus();
    if (canvas.touchDown(e)) return;
    if (st.tool === 'hand' || canvas.space() || e.button === 1 || e.button === 2) return void canvas.pan(e);
    if (e.button !== 0) return;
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
  stage.addEventListener('contextmenu', (e) => e.preventDefault());

  stage.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (e.key === ' ') canvas.setSpace(true);
    else if (e.ctrlKey || e.metaKey) {
      if (k === 'z' && !e.shiftKey) history.undo();
      else if (k === 'y' || (k === 'z' && e.shiftKey)) history.redo();
      else if (k === '0') fit();
      else return;
    } else if (k === '+' || k === '=') cam.zoomAt(1.25);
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
    } else if (d.tool) st.tool = d.tool;
    else if (d.size) st.size = Number(d.size);
    else if (d.ink) {
      st.ink = d.ink;
      if (st.tool === 'eraser' || st.tool === 'hand') st.tool = 'pen';
    } else if ('undo' in d) return void history.undo();
    else if ('redo' in d) return void history.redo();
    else if ('clear' in d) {
      if (!ink.children.length) return;
      const op = { del: [...ink.children].map((el): Gone => [el, el.nextSibling]) };
      ink.replaceChildren();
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
    if (st.tool === 'eraser' || st.tool === 'hand') st.tool = 'pen';
    ((e.target as HTMLInputElement).parentNode as HTMLElement).style.setProperty('--c', st.ink);
  });
  tools.addEventListener('change', (e) => (e.target as HTMLInputElement).type === 'color' && renderTools());

  return {
    load(text: string, keep = false) {
      canvas.cancel();
      history.clear();
      const { fill, strokes, pic } = readBoard(text || emptyBoard());
      st.fill = fill || BACKGROUNDS[0].hex;
      ink.replaceChildren();
      for (const p of strokes) ink.append(p);
      if (!pic) under.replaceChildren();
      else if (!under.firstChild?.isEqualNode(pic)) under.replaceChildren(pic);
      renderTools();
      if (keep) return;
      if (cam.w > 1 && stage.getBoundingClientRect().width) fit();
      else fitPending = true;
    },
    serialize() {
      const ser = new XMLSerializer();
      const inner = (g: Element) => [...g.children].map((el) => '  ' + ser.serializeToString(el).replace(/ xmlns="[^"]*"/, '')).join('\n');
      const u = under.children.length ? `<g class="under">\n${inner(under)}\n</g>\n` : '';
      const b = bounds();
      const [x, y, w, h] = b ? [b.x - PAD, b.y - PAD, b.w + 2 * PAD, b.h + 2 * PAD].map((v) => Math.round(v)) : [0, 0, W, H];
      const k = Math.min(1, FILE_MAX / Math.max(w, h));
      return `<svg xmlns="${NS}" viewBox="${x} ${y} ${w} ${h}" width="${Math.round(w * k)}" height="${Math.round(h * k)}" data-mind="board">\n<rect class="bg" x="${x}" y="${y}" width="${w}" height="${h}" fill="${st.fill}"/>\n${u}<g class="ink">\n${inner(ink)}\n</g>\n</svg>\n`;
    },
    focus: () => stage.focus(),
  };
}
