import { quietly } from './util.ts';

type Area = { x: number; y: number; width: number; height: number };
const NAME = 'amethyst-layer', EDGE = 8;
const LOOK = `html, body { background: transparent !important; margin: 0; width: 100vw; height: 100vh; overflow: hidden; }
#modal:not([hidden]) { background: none; pointer-events: none; display: block; }
#modal .box { pointer-events: auto; position: fixed; }`;

let kid: Window | null = null, area: Area = { x: 0, y: 0, width: 0, height: 0 }, fromKid = false, shown = false, through: boolean | null = null;
const kept = new Set<HTMLElement>(), hooks: ((d: Document) => void)[] = [];
const desk = () => window.amethyst?.popLayer;
const live = (): Document | null => (kid && !kid.closed ? kid.document : null);
const send = (o: Parameters<NonNullable<ReturnType<typeof desk>>>[0]) => void quietly(desk()?.(o) || Promise.resolve(false), false);
const deskArea = (): Area => {
  const s = screen as Screen & { availLeft?: number; availTop?: number };
  return { x: s.availLeft ?? 0, y: s.availTop ?? 0, width: s.availWidth, height: s.availHeight };
};

function fitArea() {
  const a = deskArea();
  if (a.x === area.x && a.y === area.y && a.width === area.width && a.height === area.height) return;
  area = a;
  if (desk()) return send({ area: a });
  kid?.moveTo(a.x, a.y);
  kid?.resizeTo(a.width, a.height);
}
function copyLook(d: Document) {
  for (const [from, to] of [[document.documentElement, d.documentElement], [document.body, d.body]]) {
    for (const a of [...to.attributes]) to.removeAttribute(a.name);
    for (const a of from.attributes) to.setAttribute(a.name, a.value);
  }
}
function copySheets(d: Document) {
  d.head.querySelectorAll('[data-copied]').forEach((n) => n.remove());
  for (const n of document.head.querySelectorAll<HTMLElement>('link[rel="stylesheet"], style')) {
    const c = d.importNode(n, true) as HTMLElement;
    if (c instanceof HTMLLinkElement) c.href = (n as HTMLLinkElement).href;
    c.dataset.copied = '';
    d.head.insertBefore(c, d.head.lastElementChild);
  }
}
const isBack = (d: Document, t: EventTarget | null) => t === d.documentElement || t === d.body || (t as Element | null)?.id === 'modal';
function pass(on: boolean) {
  if (on === through) return;
  through = on;
  send({ through: on });
}
function refresh() {
  const on = [...kept].some((e) => !e.hidden && e.ownerDocument === live());
  if (on === shown) return;
  shown = on;
  through = null;
  if (on) pass(true);
  send({ show: on });
  if (on && !desk()) kid?.focus();
}

export function popLayer() {
  if (live()) return;
  fitArea();
  kid = window.open('about:blank', NAME, `popup,left=${area.x},top=${area.y},width=${area.width},height=${area.height}`);
  const d = live();
  if (!d) {
    for (const t of ['pointerdown', 'keydown']) document.addEventListener(t, popLayer, { once: true, capture: true });
    return;
  }
  d.open();
  d.write('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
  d.close();
  const look = d.createElement('style');
  look.textContent = LOOK;
  d.head.append(look);
  copySheets(d);
  copyLook(d);
  new MutationObserver(() => copyLook(d)).observe(document.documentElement, { attributes: true });
  new MutationObserver(() => copyLook(d)).observe(document.body, { attributes: true });
  new MutationObserver(() => copySheets(d)).observe(document.head, { childList: true, subtree: true, characterData: true });
  for (const [doc, mine] of [[document, false], [d, true]] as const)
    for (const t of ['pointerdown', 'keydown', 'contextmenu']) doc.addEventListener(t, () => (fromKid = mine), true);
  d.addEventListener('pointermove', (e) => pass(isBack(d, e.target)), true);
  d.addEventListener('pointerdown', (e) => isBack(d, e.target) && pass(true), true);
  kid!.addEventListener('blur', () => shown && d.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
  window.addEventListener('pagehide', () => kid?.close());
  hooks.forEach((fn) => fn(d));
}

export function onLayer(fn: (d: Document) => void) {
  hooks.push(fn);
  const d = live();
  if (d) fn(d);
}

export function lift(el: HTMLElement): boolean {
  const d = live();
  if (!d) return false;
  fitArea();
  if (el.ownerDocument !== d) {
    d.body.append(el);
    kept.add(el);
    new MutationObserver(refresh).observe(el, { attributes: true, attributeFilter: ['hidden'] });
  }
  return true;
}

export const inLayer = (el: Element): boolean => !!live() && el.ownerDocument === live();

export function room(el: Element): { w: number; h: number } {
  if (inLayer(el)) return { w: area.width, h: area.height };
  const v = el.ownerDocument.defaultView || window;
  return { w: v.innerWidth, h: v.innerHeight };
}

export function pointIn(el: Element, x: number, y: number): [number, number] {
  if (!inLayer(el) || fromKid) return [x, y];
  return [x + screenX - area.x, y + screenY - area.y];
}

export function centreOver(box: HTMLElement) {
  if (!inLayer(box)) return;
  const r = box.getBoundingClientRect();
  const fit = (v: number, size: number, max: number) => Math.max(EDGE, Math.min(v - size / 2, max - size - EDGE));
  box.style.left = fit(screenX - area.x + innerWidth / 2, r.width, area.width) + 'px';
  box.style.top = fit(screenY - area.y + innerHeight / 2, r.height, area.height) + 'px';
}
