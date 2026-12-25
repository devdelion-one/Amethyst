import { discordAsk } from './discord.ts';

const THEMES = ['ink', 'ink-light', 'paper'] as const;
type Theme = (typeof THEMES)[number];
const THEME_NAMES: Record<Theme, string> = { ink: 'Ink', 'ink-light': 'Ink Light', paper: 'Paper' };
const THEME_COLORS: Record<Theme, string> = { ink: '#111113', 'ink-light': '#f5f4f0', paper: '#ede6d6' };
const isTheme = (v: string | null): v is Theme => v === 'ink' || v === 'ink-light' || v === 'paper';

const metaColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
const themeBtn = document.querySelector<HTMLButtonElement>('.doc-theme-btn');

const applyTheme = (name: Theme) => {
  document.documentElement.setAttribute('data-theme', name);
  if (metaColor) metaColor.content = THEME_COLORS[name];
  if (themeBtn) {
    const label = `Switch theme (current: ${THEME_NAMES[name]})`;
    themeBtn.title = label;
    themeBtn.setAttribute('aria-label', label);
  }
};

let currentTheme: Theme = 'ink';
const initialAttr = document.documentElement.getAttribute('data-theme');
if (isTheme(initialAttr)) currentTheme = initialAttr;
try {
  const saved = localStorage.getItem('amethyst-site-theme');
  if (isTheme(saved)) currentTheme = saved;
} catch {}
applyTheme(currentTheme);

themeBtn?.addEventListener('click', () => {
  currentTheme = THEMES[(THEMES.indexOf(currentTheme) + 1) % THEMES.length];
  applyTheme(currentTheme);
  try {
    localStorage.setItem('amethyst-site-theme', currentTheme);
  } catch {}
});

discordAsk();
for (const a of document.querySelectorAll('.site-download')) a.addEventListener('click', () => navigator.sendBeacon('/hit?e=download'));

const box = document.querySelector<HTMLDialogElement>('.doc-modal');
if (box) {
  document.querySelector('.doc-open')?.addEventListener('click', () => box.showModal());
  box.querySelector('.doc-close')?.addEventListener('click', () => box.close());
  box.addEventListener('click', (e) => { if (e.target === box) box.close(); });
}

const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const WORDS = ['every agent', 'every terminal', 'every file', 'every project', 'every idea'];
const word = document.querySelector<HTMLElement>('.doc-foot-words span');
let n = 0;
if (word) {
  setInterval(() => {
    if (still || document.hidden || !document.body.contains(word)) return;
    n = (n + 1) % WORDS.length;
    word.textContent = WORDS[n];
    word.animate([{ transform: 'translateY(100%)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 500, easing: 'cubic-bezier(.2,.7,.2,1)' });
  }, 2600);
}

const mark = document.querySelector<HTMLElement>('.doc-foot-mark > span');
if (mark) {
  const fit = () => {
    mark.style.fontSize = '100px';
    mark.style.fontSize = `min(${(100 * 100) / mark.scrollWidth}cqw, 22vh)`;
  };
  document.fonts.ready.then(fit);
  addEventListener('resize', fit);
}
