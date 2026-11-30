import { api } from '../base/model.ts';
import { tell } from '../base/notify.ts';
import { pref } from '../base/prefs.ts';
import { esc } from '../base/text.ts';
import { setSave } from '../base/util.ts';
import { plural, tokens } from '../base/words.ts';

export const CHEVRON = '<svg class="ic uw-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>';
export const CHECK = '<svg class="ic uw-chk" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8.4 6.5 11.7 13 4.8"/></svg>';
const WEEK = 7 * 24 * 3600e3;
type AgyTokenEntry = { at: number; total: number; input: number; output: number; cached: number; thinking: number };
type AgyWeek = { total: number; input: number; output: number; cached: number; thinking: number };
type AgyAcct = { id: string; method: string; line: string; inUse: boolean; email?: string | null; tier?: string | null; tokens?: number; tokenLog?: AgyTokenEntry[] };
function agyWeek(log: AgyTokenEntry[] | undefined, since = Date.now() - WEEK): AgyWeek {
  const out: AgyWeek = { total: 0, input: 0, output: 0, cached: 0, thinking: 0 };
  if (!Array.isArray(log)) return out;
  for (const e of log) {
    if (!e || e.at < since) continue;
    out.total += e.total || 0;
    out.input += e.input || 0;
    out.output += e.output || 0;
    out.cached += e.cached || 0;
    out.thinking += e.thinking || 0;
  }
  return out;
}
export function agySummary(agy: any): { sum: string; tip: string; extra: string } {
  if (!agy) return { sum: '', tip: '', extra: '' };
  if (Array.isArray(agy.tokenLog)) {
    const w = agyWeek(agy.tokenLog);
    if (!w.total) return { sum: `uses ${agy.email || agy.line}`, tip: '', extra: '' };
    const tip = `Last 7 days\nInput: ${tokens(w.input)}\nOutput: ${tokens(w.output)}\nCached: ${tokens(w.cached)}\nThinking: ${tokens(w.thinking)}`;
    const extra = `<div class="uw-split" aria-label="antigravity token breakdown"><span>Input <b>${esc(tokens(w.input))}</b></span><span>Output <b>${esc(tokens(w.output))}</b></span><span>Cached <b>${esc(tokens(w.cached))}</b></span><span>Thinking <b>${esc(tokens(w.thinking))}</b></span></div>`;
    return { sum: `${tokens(w.total)} tokens in the last 7 days`, tip, extra };
  }
  if (agy.tokens) return { sum: `${tokens(agy.tokens)} tokens used`, tip: 'Lifetime tokens\nRecorded before 7-day breakdown tracking started.', extra: '' };
  return { sum: `uses ${agy.email || agy.line}`, tip: '', extra: '' };
}
const AGY_GOOGLE = ['oauth-personal', 'oauth-business'];
const AGY_LOGIN = 'Sign in\nOpens a terminal window that signs in to Antigravity CLI. Sign in there and the next message uses it.';
const AGY_WAYS: Record<string, string> = { 'oauth-personal': 'Google sign-in', 'oauth-business': 'Gemini Enterprise', 'gemini-api-key': 'API key', 'agent-platform': 'Agent Platform' };
type AgyHost = { win: HTMLElement; reading: () => { antigravity: any }; draw: () => void; closeClaude: () => void; fail: (what: string) => (err: Error) => unknown };
export function agySignIns({ win, reading, draw, closeClaude, fail }: AgyHost) {
  let agyOpen = false, agyAsk: string | null = null, opening = false;
  function agyAccounts() {
    const g = reading().antigravity;
    if (!g || !pref('usage:accounts')) return '';
    const list: AgyAcct[] = g.accounts || [], cur = list.find((a) => a.inUse), now = cur || (list.length ? null : g);
    const chip = `<button class="chip uw-acct" data-uw-agy-open aria-haspopup="listbox" aria-expanded="${agyOpen}" title="${esc(`Antigravity sign-in\n${cur ? `In use: ${cur.email || cur.line}.` : 'Your Antigravity CLI sign-in.'} Click to switch, add or remove one.`)}"><b>${now?.tier ? `<span class="uw-plan">${esc(now.tier)}</span>` : ''}${esc(now ? now.email || now.line : 'none in use')}</b>${CHEVRON}</button>`;
    if (!agyOpen) return `<span class="uw-sw">${chip}</span>`;
    const row = (a: AgyAcct) => {
      const ask = agyAsk === a.id, google = AGY_GOOGLE.includes(a.method), who = a.email || a.line;
      const login = google ? `<button class="uw-go" data-uw-agy-login="${esc(a.id)}" title="${esc(AGY_LOGIN)}">Sign in…</button>` : '';
      const act = a.inUse ? `<span class="uw-in">${CHECK}<span>In use</span></span>` : `<button class="primary uw-go" data-uw-agy-use="${esc(a.id)}" title="${esc(`Switch\nSwitches Antigravity to ${who}. Open Antigravity chats move at their next message, nothing is closed.`)}">Switch</button>`;
      const rm = `<span class="uw-rm"><button class="${ask ? 'ask' : ''}" data-uw-agy-forget="${esc(a.id)}" title="${esc(ask ? 'Remove?\nClick again to remove it.' : `Remove\nTakes ${who} off Amethyst's list. Antigravity CLI's own sign-in stays as it is.`)}">${ask ? 'Remove?' : 'Remove…'}</button></span>`;
      return `<div class="cpo uw-agy${a.inUse ? ' on' : ''}" role="option" aria-selected="${a.inUse}"><span class="cpo-t"><b>${esc(who)}</b><span>${esc(google && !a.email ? 'signed-in account shows after the first chat' : AGY_WAYS[a.method] || a.method)}</span></span>${rm}${login}${act}</div>`;
    };
    const had = new Set(list.map((a) => a.method));
    const ways = Object.entries(AGY_WAYS).filter(([m]) => m !== 'gemini-api-key' && !had.has(m)).map(([m, n]) => `<button class="uw-add" data-uw-agy-way="${m}" title="${esc(AGY_GOOGLE.includes(m) ? `${n}\nAdds ${n} and uses it, then opens a terminal window that signs in to Antigravity CLI. Sign in there and the next message uses it.` : `${n}\nAdds ${n} as a way to sign in and uses it.`)}">+ ${esc(n)}</button>`).join('');
    const add = `<div class="uw-agy-key"><input type="password" data-uw-agy-key placeholder="add a Gemini API key" autocomplete="off" spellcheck="false" aria-label="a Gemini API key to add"><button class="primary uw-go" data-uw-agy-addkey title="Add\nAdds this key and uses it. It stays on this PC and goes only to Antigravity CLI.">Add</button></div>`;
    const pop = opening;
    opening = false;
    return `<span class="uw-sw">${chip}<div class="uw-menu${pop ? ' pop' : ''}" role="listbox" aria-label="antigravity sign-ins"><div class="cpp-head"><b>Sign-ins</b></div><div class="uw-list">${list.length ? list.map(row).join('') : '<div class="uw-pnone">none added yet: Antigravity uses its own CLI sign-in</div>'}</div>${add}${ways}</div></span>`;
  }
  function agyMenu(open: boolean) {
    if (agyOpen === open) return;
    if (open) closeClaude();
    agyOpen = opening = open;
    agyAsk = null;
    document[open ? 'addEventListener' : 'removeEventListener']('pointerdown', agyAway, true);
    document[open ? 'addEventListener' : 'removeEventListener']('keydown', agyKeys as EventListener, true);
    draw();
  }
  const agyAway = (e: Event) => !(e.target as HTMLElement).closest?.('.uw-sw') && agyMenu(false);
  function agyKeys(e: KeyboardEvent) {
    if (e.key === 'Escape') return e.stopPropagation(), agyMenu(false);
    if (e.key === 'Enter' && (e.target as HTMLElement).matches?.('[data-uw-agy-key]')) return e.preventDefault(), agyAdd();
  }
  function agyTook(r: any, said: string) {
    reading().antigravity = { ...reading().antigravity, ...r };
    draw();
    setSave(`${said}${r.busy ? ` ${plural(r.busy, 'chat')} still answering ${r.busy > 1 ? 'move' : 'moves'} when ${r.busy > 1 ? 'they finish' : 'it finishes'}.` : ''}`);
  }
  async function agyAdd() {
    const box = win.querySelector('[data-uw-agy-key]') as HTMLInputElement | null, key = box?.value.trim() || '';
    if (!key) return tell(box || win, { title: 'Paste a Gemini API key first', line: 'it comes from Google AI Studio', ms: 3000 });
    try {
      const r = await api('PUT', '/api/agent/auth', { agent: 'antigravity', method: 'gemini-api-key', apiKey: key });
      agyTook(r, `Antigravity now uses ${r.line}.`);
    } catch (e) {
      tell(box || win, { title: "The key wasn't added", line: (e as Error).message, ms: 4000 });
    }
  }
  async function agyLogin(id?: string, way?: string) {
    const row = (reading().antigravity?.accounts || []).find((a: AgyAcct) => a.id === id);
    try {
      const r = way ? await api('PUT', '/api/agent/auth', { agent: 'antigravity', method: way }) : row && !row.inUse ? await api('PUT', '/api/agent/account', { agent: 'antigravity', use: id }) : null;
      if (r) reading().antigravity = { ...reading().antigravity, ...r };
      draw();
      const w = await api('POST', '/api/agent/login', { agent: 'antigravity' });
      setSave(w.opened ? 'A terminal window opened. Sign in to Antigravity CLI there and the next message uses it.' : `Sign in to Antigravity CLI in a terminal: ${w.cmd}`);
    } catch (e) {
      tell(win, { title: "The sign-in didn't open", line: (e as Error).message, ms: 4000 });
    }
  }
  function click(t: HTMLElement) {
    if (t.closest('[data-uw-agy-open]')) return agyMenu(!agyOpen), true;
    if (t.closest('[data-uw-agy-addkey]')) return agyAdd(), true;
    const ag = t.closest('[data-uw-agy-use],[data-uw-agy-forget],[data-uw-agy-way],[data-uw-agy-login]') as HTMLElement;
    if (!ag) return false;
    const d = ag.dataset;
    if (d.uwAgyLogin != null || AGY_GOOGLE.includes(d.uwAgyWay || '')) return agyLogin(d.uwAgyLogin, d.uwAgyWay), true;
    if (d.uwAgyForget != null && agyAsk !== d.uwAgyForget) {
      agyAsk = d.uwAgyForget;
      draw();
      setTimeout(() => agyAsk === d.uwAgyForget && ((agyAsk = null), draw()), 3e3);
      return true;
    }
    const body = d.uwAgyUse != null ? { agent: 'antigravity', use: d.uwAgyUse } : d.uwAgyForget != null ? { agent: 'antigravity', forget: d.uwAgyForget } : null;
    const done = body ? api('PUT', '/api/agent/account', body) : api('PUT', '/api/agent/auth', { agent: 'antigravity', method: d.uwAgyWay });
    done.then((r) => agyTook(r, d.uwAgyForget != null ? 'Removed from Amethyst.' : `Antigravity now uses ${r.line}.`), fail("couldn't change the Antigravity sign-in: try again"));
    return true;
  }
  return { accounts: agyAccounts, menu: agyMenu, click };
}
