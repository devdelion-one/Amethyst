import '../base/theme.ts';
import { onSize } from '../base/measure.ts';
import { noticeCard } from './card.ts';
import type { Got, Why } from './card.ts';

const desk = window.amethyst?.report;
const q = new URLSearchParams(location.search);
const id = q.get('id') || '';
const why = (['done', 'error', 'asks', 'cold'].includes(q.get('w') || '') ? q.get('w') : 'done') as Why;
const line = q.get('l') || '';
const am = Math.max(1, Number(q.get('am')) || 1);
const until = Number(q.get('u')) || 0;

const act = (what: 'size' | 'close' | 'go', n = 0) => {
  document.body.dataset.act = what === 'size' ? document.body.dataset.act || '' : what;
  desk?.act?.(what, n);
};

async function load(): Promise<Got> {
  try {
    const r = await fetch('/api/chats/report?id=' + encodeURIComponent(id));
    const j = await r.json();
    if (r.ok) return j;
  } catch {}
  return { id, chat: q.get('c') || '', title: q.get('t') || '', status: 'ended', am, pid: '', report: true, text: '', asked: '', asks: [] };
}

const g = await load();
const card = noticeCard(g, why, line, { close: () => act('close'), go: () => act('go', g.am || am) }, until);
document.body.append(card);
document.title = `${g.chat} notice - Amethyst`;
const tall = () => Math.ceil(card.getBoundingClientRect().height);
const fit = () => act('size', tall());
onSize(card, { name: 'notice', read: tall, write: (n: number) => act('size', n) });
fit();
const lit = (on: boolean) => card.classList.toggle('sel', on);
addEventListener('focus', () => {
  lit(true);
  if (!card.contains(document.activeElement)) card.focus();
});
addEventListener('blur', () => lit(false));
document.addEventListener('pointerdown', () => lit(true));
