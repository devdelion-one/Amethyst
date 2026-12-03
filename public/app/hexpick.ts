import { land, lift, onOutside } from '../base/lift.ts';
import { track } from '../base/util.ts';

export const HEX = /^#[0-9a-f]{6}$/i;

const toHex = (h: number, s: number, v: number) => '#' + [5, 3, 1].map((n) => {
  const k = (n + h / 60) % 6;
  return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255).toString(16).padStart(2, '0');
}).join('');
function toHsv(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255), M = Math.max(r, g, b), d = M - Math.min(r, g, b);
  const h = !d ? 0 : M === r ? ((g - b) / d) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, M ? d / M : 0, M];
}
const clamp = (x: number) => Math.min(1, Math.max(0, x));

let shut: (() => void) | null = null, last: { from: Node | null; at: number } = { from: null, at: 0 };

export function pickHex(from: Element | null, now: string, put: (hex: string) => void, ok = 'Use') {
  const again = !!from && Date.now() - last.at < 400 && from.isEqualNode(last.from);
  last = { from: null, at: 0 };
  shut?.();
  if (again) return;
  const doc = from?.ownerDocument || document, start = HEX.test(now) ? now.toLowerCase() : '#888888';
  let [h, s, v] = toHsv(start);
  const p = doc.createElement('div');
  p.className = 'hx-pop';
  p.innerHTML = '<div class="hx-sv" tabindex="0" role="slider" aria-label="Shade"><i class="hx-knob"></i></div><div class="hx-hue" tabindex="0" role="slider" aria-label="Hue"><i class="hx-hk"></i></div>' +
    `<div class="hx-foot"><i class="hx-dot"></i><input class="hx-hex" spellcheck="false" aria-label="Colour code"><span class="hx-gap"></span><button class="chip hx-no">Cancel</button><button class="chip on hx-ok">${ok}</button></div>`;
  const q = <T extends HTMLElement>(c: string) => p.querySelector(c) as T;
  const sv = q('.hx-sv'), hue = q('.hx-hue'), hex = q<HTMLInputElement>('.hx-hex'), okBtn = q<HTMLButtonElement>('.hx-ok');
  const draw = (typed = false) => {
    const c = toHex(h, s, v);
    sv.style.setProperty('--hx-hue', toHex(h, 1, 1));
    Object.assign(q('.hx-knob').style, { left: s * 100 + '%', top: (1 - v) * 100 + '%', background: c });
    q('.hx-hk').style.left = (h / 360) * 100 + '%';
    q('.hx-dot').style.background = c;
    if (!typed) hex.value = c;
    hex.classList.toggle('bad', !HEX.test(hex.value.trim()));
    okBtn.disabled = hex.classList.contains('bad');
  };
  const at = from?.getBoundingClientRect();
  const close = () => {
    if (shut !== close) return;
    shut = null;
    off();
    land(p);
    p.remove();
  };
  const done = () => {
    const c = hex.value.trim().toLowerCase();
    if (!HEX.test(c)) return;
    close();
    put(c);
  };
  const drag = (el: HTMLElement, set: (x: number, y: number) => void) => el.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    e.preventDefault();
    el.focus();
    const go = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      set(clamp((ev.clientX - r.left) / r.width), clamp((ev.clientY - r.top) / r.height));
      draw();
    };
    go(e);
    track(e, { move: go, capture: el });
  });
  drag(sv, (x, y) => ((s = x), (v = 1 - y)));
  drag(hue, (x) => (h = x * 359.9));
  const keys: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
  sv.addEventListener('keydown', (e) => {
    const k = keys[e.key];
    if (!k) return;
    e.preventDefault();
    s = clamp(s + k[0] * 0.02);
    v = clamp(v + k[1] * 0.02);
    draw();
  });
  hue.addEventListener('keydown', (e) => {
    const k = keys[e.key];
    if (!k) return;
    e.preventDefault();
    h = Math.min(359.9, Math.max(0, h + (k[0] || k[1]) * 3));
    draw();
  });
  hex.addEventListener('input', () => {
    const c = '#' + hex.value.trim().replace(/^#/, '');
    if (HEX.test(c)) [h, s, v] = toHsv(c.toLowerCase());
    draw(true);
  });
  p.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') (e.preventDefault(), done());
  });
  q('.hx-no').addEventListener('click', close);
  okBtn.addEventListener('click', done);
  doc.body.append(p);
  draw();
  const mark = from?.cloneNode(true) || null;
  const off = onOutside([p], (e) => {
    if (e.type === 'pointerdown') last = { from: mark, at: Date.now() };
    close();
  }, { esc: true });
  shut = close;
  lift(p, () => (from?.isConnected ? from : at || new DOMRect(innerWidth / 2 - p.offsetWidth / 2, innerHeight / 2 - p.offsetHeight / 2, 0, 0)), { side: 'down', gap: 4, away: close });
  hex.focus();
  hex.select();
}
