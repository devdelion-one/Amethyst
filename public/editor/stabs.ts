import { hideMenu } from '../base/controls.ts';
import { esc } from '../base/text.ts';

export type STab = { id: string; name: string; first: string };
type Hooks = { pick(id: string): void; add(): void; remove(id: string): void; rename(id: string, name: string): void };

const PLUS = '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 0v10M0 5h10"/></svg>';
const X = '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1 1l8 8M9 1L1 9"/></svg>';

export const stabLabel = (t: STab) => t.name.trim() || t.first || 'scratch';

export function createStrip(el: HTMLElement, h: Hooks) {
  let editing = '';
  function draw(tabs: STab[], on: string) {
    if (editing) return;
    const one = tabs.length < 2;
    el.innerHTML = tabs.map((t) => {
      const nm = esc(stabLabel(t));
      return `<span class="st-tab${t.id === on ? ' on' : ''}" role="tab" aria-selected="${t.id === on}" data-stab="${t.id}" title="${nm}&#10;Click to open this scratch, double-click to rename it."><span class="st-nm">${nm}</span>${one ? '' : `<button class="st-x" data-stabx="${t.id}" aria-label="remove this scratch">${X}</button>`}</span>`;
    }).join('') + `<button class="st-add" title="New scratch&#10;Adds an empty scratch pad and opens it." aria-label="new scratch">${PLUS}</button>`;
  }
  function rename(tab: HTMLElement, t: STab) {
    const nm = tab.querySelector<HTMLElement>('.st-nm')!;
    editing = t.id;
    const input = document.createElement('input');
    input.className = 'st-in';
    input.value = t.name;
    input.placeholder = t.first || 'scratch';
    input.spellcheck = false;
    nm.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const end = (keep: boolean) => {
      if (done) return;
      done = true;
      editing = '';
      if (keep) h.rename(t.id, input.value.trim());
      else h.rename(t.id, t.name);
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') (e.preventDefault(), end(true));
      else if (e.key === 'Escape') (e.preventDefault(), end(false));
    });
    input.addEventListener('blur', () => end(true));
  }
  let tabsOf: () => STab[] = () => [];
  el.addEventListener('click', (e) => {
    const t = e.target as Element;
    if (t.closest('.st-in')) return;
    const x = t.closest<HTMLElement>('[data-stabx]');
    if (x) return h.remove(x.dataset.stabx!);
    if (t.closest('.st-add')) return h.add();
    const tab = t.closest<HTMLElement>('[data-stab]');
    if (tab) h.pick(tab.dataset.stab!);
  });
  el.addEventListener('dblclick', (e) => {
    const tab = (e.target as Element).closest<HTMLElement>('[data-stab]'), t = tab && tabsOf().find((n) => n.id === tab.dataset.stab);
    if (!t || (e.target as Element).closest('.st-x, .st-in')) return;
    rename(tab!, t);
  });
  el.addEventListener('mousedown', (e) => !(e.target as Element).closest('.st-in') && e.preventDefault());
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    hideMenu(e.clientX, e.clientY, 'stabs');
  });
  return {
    draw(tabs: STab[], on: string) {
      tabsOf = () => tabs;
      draw(tabs, on);
    },
  };
}
