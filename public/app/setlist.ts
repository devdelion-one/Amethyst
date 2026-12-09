import { newBtnHtml, ocHead, ocRow } from './chatlist.ts';
import { HIDE_BTN, SHOW_BTN, TERM_NEW } from '../decks/deck.ts';
import { agentRow } from '../base/agentrow.ts';
import { askHtml } from '../base/answer.ts';
import { boxHtml } from '../base/chatfolders.ts';
import { listKey, pref } from '../base/prefs.ts';
import type { Agent } from '../base/stream.ts';
import { addPart, bigPic, box, mark, pic, rowHtml } from './setstd.ts';
import type { At, Row } from './setstd.ts';

type Sample = Agent & { pos: number; folder?: boolean };

const one = (x: string, more: Partial<Row> = {}): Row => ({ id: listKey('orch', x), key: listKey('orch', x), at: [{ key: listKey('orch', x), place: 'orch' }], ...more });
const lookNow = () => pref(listKey('orch', 'look'));
const calmOrch = () => (lookNow() === 'calm' ? 'Not used while the list is calm: calm rows are one line each.' : '');
const lineOrch = () => calmOrch() || (lookNow() === 'rows' ? 'Not used while the list is in rows: each chat is one line.' : '');
const chatRows = (): Row[] => [one('look', { choice: true }), one('sort', { choice: true }), one('folders'), one('newBtn'), one('code'), one('tools'), one('agName', { blocked: () => (lookNow() !== 'detailed' ? 'Only detailed cards show the name.' : !pref(listKey('orch', 'tools')) ? 'Not used while the tool sign is off.' : '') }), one('wt', { blocked: calmOrch }), one('answer', { blocked: lineOrch }), one('subs')];
const termRows = (): Row[] => ['deck:rowCode', 'deck:title2', 'deck:rowInfo', 'rail:hideBtn', 'rail:showBtn'].map((key) => ({ id: key, key, at: [{ key, place: 'terms' }] }));

const shortOf = (key: string) => (key === 'subagents:list' ? 'subs' : key.replace(/^orch:/, ''));
const SEL: Record<string, string> = {
  folders: '.cf-box', newBtn: '.oc-new', code: '.oc-code', tools: '.oc-tool', agName: '.oc-ag', wt: '.oc-wt', answer: '.dk-ask', subs: '.oc-subs',
  'rail:hideBtn': '.dk-hide', 'rail:showBtn': '.dk-show',
  'deck:rowCode': '.dk-row .dk-r1 > .dk-code', 'deck:title2': '.dk-row.hr-long .dk-topic', 'deck:rowInfo': '.dk-row .dk-r2',
};
const sel = (a: At) => SEL[shortOf(a.key)] || '';

const secsAgo = (s: number) => Date.now() - s * 1000;
const sub = (id: string, name: string, status: string, s: number) => ({ id, name, status, start: secsAgo(s) });
const FORM = (message: string, opts: string[]) => ({ id: 'hr-ask', q: '', why: '', what: '', files: [], options: [], form: { message, schema: { properties: { pick: { type: 'string', enum: opts } } } } });
const ORCH_SAMPLES = (): Sample[] => [
  { id: 'hr-1079-o1', kind: 'chat', program: 'claude', status: 'asks', title: 'Name the new settings page', line: '', ask: FORM('Which name should the page use?', ['Show and hide', 'Look']), at: secsAgo(90), pos: 2 },
  { id: 'hr-1079-o2', kind: 'chat', program: 'claude', status: 'working', title: 'Move the chat list switches', line: 'Reading the settings code', wtBranch: 'task/list-switches', subs: [sub('s7', 'Find every list switch', 'running', 48), sub('s8', 'Check the tooltips', 'done', 200)], at: secsAgo(8), pos: 0 },
  { id: 'hr-1079-o3', kind: 'chat', program: 'claude', status: 'idle', title: 'Draw the preview', line: '', at: secsAgo(7200), pos: 1 },
  { id: 'hr-1079-o4', kind: 'chat', program: 'codex', status: 'done', title: 'Check the menu words', line: '', note: 'Ask about the order', at: secsAgo(300), pos: 3 },
  { id: 'hr-1079-o5', kind: 'chat', program: 'claude', status: 'idle', title: 'Write the change notes', line: '', at: secsAgo(2 * 86400), pos: 4, folder: true },
] as unknown as Sample[];
const ALL_PARTS = ['live', 'all', 'folder'];

function listPic(parts = ALL_PARTS) {
  const L = ORCH_SAMPLES(), calm = lookNow() === 'calm', rows = lookNow() === 'rows', has = (x: string) => parts.includes(x);
  const live = L.filter((a) => a.status === 'asks' || a.status === 'working').sort((x, y) => (x.status === 'asks' ? -1 : 0) - (y.status === 'asks' ? -1 : 0));
  const ord = (xs: Sample[]) => (pref(listKey('orch', 'sort')) === 'latest' ? xs.sort((x, y) => y.at - x.at) : xs.sort((x, y) => x.pos - y.pos));
  const rest = ord(L.filter((a) => !live.includes(a) && !a.folder));
  const showOf = (a: Sample) => (a.status === 'asks' ? ['code', 'tools', 'wt', 'answer'] : a.status === 'working' ? ['wt', 'subs'] : []);
  const row = (a: Sample, isLive: boolean) => {
    const html = ocRow(a, { list: 'orch', attr: 'data-hr-agent', calm, rows, tight: false, live: isLive, cur: null, show: showOf(a) }).html;
    return a.ask ? html.replace(/<div class="dk-askslot"[^>]*><\/div>/, askHtml(a.ask)) : html;
  };
  let top = true;
  const head = (k: string, label: string) => {
    const add = top && !!pref(listKey('orch', 'newBtn')), h = ocHead(k, label, add).html;
    const out = top && !add ? h.replace('</h4>', newBtnHtml() + '</h4>') : h;
    top = false;
    return out;
  };
  let h = '';
  if (has('live')) h += head('working', 'Live') + live.map((a) => row(a, true)).join('');
  if (has('all')) h += head('done', 'All') + rest.map((a) => row(a, false)).join('');
  if (has('folder')) {
    const kids = L.filter((a) => a.folder);
    h += boxHtml('orch', { id: 'hr-1079-f', name: 'Release', at: '', shut: false, icon: 'folder', ic: '', bg: '' }, kids.map((a) => ({ a }))).replace('<div class="cf-in"></div>', `<div class="cf-in">${kids.map((a) => row(a, false)).join('')}</div>`);
  }
  return `<aside class="oc-rail hr-crail"><div class="oc-list dk-list">${h}</div></aside>`;
}
const edgePic = () => `<div class="deck hr-edge" data-rail="hidden"><div class="hr-edge-in"><i></i><i></i><i></i><i></i></div><aside class="dk-rail"><div class="dk-grip">${SHOW_BTN}</div></aside></div>`;

const TERMS = () => [
  { id: 'hr-1079-t1', kind: 'term', program: 'claude', status: 'done', title: 'Fix the build', line: 'The build passes now.', at: secsAgo(120) },
  { id: 'hr-1079-t2', kind: 'term', program: 'shell', status: 'running', title: 'npm run dev', line: '', at: secsAgo(3) },
  { id: 'hr-1079-t3', kind: 'term', program: 'codex', status: 'idle', title: 'Check the login form on mobile and the sign-up page', line: '', at: secsAgo(3600) },
] as unknown as Agent[];
const termHead = () => `<header class="dk-rhead"><span class="grow"></span>${HIDE_BTN}${TERM_NEW}</header>`;
function termPic(rows = true) {
  const [a, b, c] = TERMS();
  const list = rows ? `<div class="dk-list">${agentRow(a, { attr: 'data-hr-agent', show: ['deck:rowCode', 'deck:rowInfo'] }).html}${agentRow(b, { attr: 'data-hr-agent' }).html}${agentRow(c, { attr: 'data-hr-agent', cls: 'hr-long' }).html}</div>` : '';
  return `<aside class="dk-rail hr-crail hr-trail">${termHead()}${list}</aside>`;
}

const PARTS: Record<string, string[]> = { look: ['live', 'all'], sort: ['all'], folders: ['all', 'folder'], newBtn: ['live'], code: ['live'], tools: ['live'], agName: ['live'], wt: ['live', 'all'], answer: ['live'], subs: ['live', 'all'] };
function picOf(a: At) {
  const k = shortOf(a.key);
  if (k === 'rail:showBtn') return edgePic();
  if (a.place === 'terms') return termPic(k !== 'rail:hideBtn');
  return listPic(PARTS[k]);
}
const example = (a: At) => pic(mark(picOf(a), atsIn([...chatRows(), ...termRows()], a.place), sel, a), a.place, ' hr-ex hr-exlist');


addPart({ rows: () => [...chatRows(), ...termRows()], example, home: 'show/list' });

const atsIn = (rows: Row[], place: string) => rows.filter((r) => !r.choice).flatMap((r) => r.at).filter((a) => a.place === place && sel(a));
const termBig = () => bigPic(`<div class="hr-pair"><figure><figcaption><b>Terminals mode</b></figcaption>${pic(mark(termPic(), atsIn(termRows(), 'terms'), sel), 'terms', ' hr-lpic')}</figure></div>`, 'Three terminals as Terminals mode lists them. Click the code, the line under a title, or the long title to change them.', false, true);

export const LIST_LEAD = 'The list of chats in Orchestration, and of terminals in Terminals mode. Click a switch, or a thing in a picture, to hide or show it.';
export function listHtml() {
  return box('clist', 'Chat list', chatRows().map(rowHtml).join(''), 'The list of chats in Orchestration. Each chat is a row under Live or All. A chat at work or waiting for you is a card.') +
    box('tlist', 'Terminals list', termBig() + termRows().map(rowHtml).join(''), 'Each terminal is a row: its sign, its code and title, and how long ago it last changed.');
}
