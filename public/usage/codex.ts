import { icon } from '../base/icon.ts';
import { allLimits, clearLimits, limitsOf } from '../base/limits.ts';
import { onOutside } from '../base/lift.ts';
import { api } from '../base/model.ts';
import { pref } from '../base/prefs.ts';
import { esc } from '../base/text.ts';
import { setSave } from '../base/util.ts';
import { plural, upFirst } from '../base/words.ts';
import { CHECK, CHEVRON } from './agy.ts';

type Lim = { key: string; name: string; pct: number; resets?: number; at: number; agent: string; [k: string]: any };
type Acct = { id: string; signedIn?: boolean; email?: string; plan?: string; dir?: string };

const PLUS = icon('plus');
const planOf = (a: Acct) => (a.plan ? upFirst(a.plan) : 'Codex');
const userOf = (a: Acct) => (!a.signedIn ? 'sign in…' : a.email ? a.email.split('@')[0] : planOf(a));
const nameOf = (a: Acct) => `${planOf(a)}${a.email ? ', ' + a.email.split('@')[0] : ''}`;
const nowPct = (l: Lim) => (l.resets && l.resets < Date.now() ? 0 : l.pct);

type CodexHost = {
  reading: () => { codex: any };
  draw: () => void;
  closeOthers: () => void;
  read: (fresh?: boolean) => void;
  bumpRead: () => void;
  waitForSignIn: () => void;
  limitName: (l: Lim) => string;
  resetLine: (ms: number) => string;
  fail: (what: string) => (err: Error) => unknown;
};

export function codexAccounts({ reading, draw, closeOthers, read, bumpRead, waitForSignIn, limitName, resetLine, fail }: CodexHost) {
  let open = false, sel: string | null = null, asking: string | null = null, opening = false;
  const looks = new Map<string, any>();

  const listOf = (): Acct[] => reading().codex?.accounts || [];
  const inUse = (): Acct | undefined => listOf().find((a) => a.id === reading().codex?.account) || listOf()[0];
  const lookedAt = (): Acct | undefined => listOf().find((a) => a.id === sel) || inUse();

  function look(id: string) {
    sel = id;
    const a = lookedAt(), cur = inUse();
    if (a?.signedIn && cur && a.id !== cur.id && (!looks.has(id) || looks.get(id) === 'failed')) {
      looks.set(id, 'reading');
      api('GET', '/api/agent/account?agent=codex&id=' + encodeURIComponent(id))
        .then((r: any) => looks.set(id, r), () => looks.set(id, 'failed'))
        .then(() => open && draw());
    }
    draw();
  }

  function limsOf(a: Acct, cur = inUse()): Lim[] {
    const got = looks.get(a.id);
    return (a.signedIn && cur && a.id === cur.id ? (allLimits() as any[]).filter((l) => l.agent === 'codex') : got?.limits ? limitsOf('codex', got.limits) : []);
  }

  function moveLine(a: Acct, cur: Acct, r: any) {
    const busy = r?.busy || 0, old = userOf(cur);
    if (!busy) return `Active Codex chats carry a handoff summary into a new thread on ${userOf(a)}. Nothing is closed.`;
    return `${busy === 1 ? '1 chat finishes its' : busy + ' chats finish their'} turn on ${old} first, then continues on ${userOf(a)} via handoff. Nothing is closed.`;
  }

  function removeButton(a: Acct) {
    const main = a.id === 'default';
    if (main && !a.signedIn) return '<span class="uw-rm"></span>';
    const ask = asking === a.id, word = main ? 'Sign out' : 'Remove';
    const tip = ask
      ? (main ? 'Sign out?\nClick again to sign out.' : 'Remove?\nClick again to remove it.')
      : main
        ? `Sign out\nSigns ${userOf(a)} out of Codex CLI. It stays in the list: Sign in signs it in again, as this login or another.`
        : `Remove\nRemoves ${a.signedIn ? userOf(a) : 'this account'} and signs it out. Its folder ${a.dir || ''} stays.`;
    return `<span class="uw-rm"><button class="${ask ? 'ask' : ''}" data-uw-cx-forget="${esc(a.id)}" title="${esc(tip)}">${ask ? `${word}?` : `${word}…`}</button></span>`;
  }

  function pane(a: Acct, cur: Acct) {
    const on = !!a.signedIn && a.id === cur.id, got = looks.get(a.id), wait = !!a.signedIn && !on && (!got || got === 'reading');
    const lims = limsOf(a, cur);
    const none = (t: string) => `<div class="uw-pnone">${t}</div>`;
    const prow = (l: Lim) => {
      const pct = nowPct(l), reset = l.resets ? (l.resets < Date.now() ? 'has reset' : resetLine(l.resets)) : '';
      return `<div class="uw-prow"><span>${esc(limitName(l))}</span><em>${esc(reset)}</em><i>${pct}%</i><b class="uw-bar ${pct >= 100 ? 'full' : pct > 75 ? 'warn' : ''}" style="--p:${pct}"></b></div>`;
    };
    const body = !a.signedIn ? none('its limits show here after the sign-in')
      : wait ? none('reading its limits…') : got === 'failed' ? `<div class="uw-pnone"><span>couldn't read its limits</span><button class="uw-retry" data-uw-cx-retry="${esc(a.id)}">Retry</button></div>` : lims.length ? lims.map(prow).join('') : none('no limits reported');
    const full = !on && lims.find((l) => nowPct(l) >= 100);
    const note = !a.signedIn ? esc(`Sign-in opens in a terminal window. Codex stays on ${userOf(cur)}.`) : on ? ''
      : (full ? `<span class="full">${esc(`${limitName(full)} is full${full.resets ? ', ' + resetLine(full.resets) : ''}.`)}</span> ` : '') + esc(moveLine(a, cur, got));
    const warn = !!a.signedIn && !on && !!got?.busy;
    const relogin = a.signedIn ? `<button class="uw-re" data-uw-cx-relogin="${esc(a.id)}" title="Re-sign in\nSigns this slot out and opens Codex sign-in in a terminal window.">Re-sign in…</button>` : '';
    const act = !a.signedIn
      ? `<button class="primary uw-go" data-uw-cx-go title="Sign in\nSigns in to this account in a terminal window.">Sign in…</button>`
      : on
        ? `<span class="uw-in">${CHECK}<span>In use</span></span>`
        : `<button class="primary uw-go" data-uw-cx-go title="${esc(`Switch\nSwitches Codex to ${userOf(a)}. Active chats continue via handoff, nothing is closed.`)}" data-tip-keys="=enter:switch">Switch</button>`;
    const planBadge = a.signedIn && a.plan ? `<span class="uw-pbadge">${esc(a.plan)}</span>` : '';
    const emailLine = !a.signedIn ? 'Not signed in' : a.email || '';
    return `<div class="uw-pane"><div class="uw-ph"><div class="uw-ph-row"><b>${esc(a.signedIn ? userOf(a) : 'This account')}</b>${planBadge}</div>${emailLine ? `<span class="uw-email">${esc(emailLine)}</span>` : ''}</div><div class="uw-lims">${body}</div>${note ? `<div class="uw-pnote${warn ? ' warn' : ''}">${note}</div>` : ''}<div class="uw-pfoot">${removeButton(a)}${relogin}${act}</div></div>`;
  }

  function accounts() {
    const list = listOf();
    if (!list.length || !pref('usage:accounts')) return '';
    const cur = inUse()!;
    const chip = `<button class="chip uw-acct" data-uw-cx-open aria-haspopup="listbox" aria-expanded="${open}" title="${esc(`${cur.email || userOf(cur)}\nThe Codex account these limits are for. Click to look at, switch or add an account.`)}"><b>${cur.signedIn && cur.plan ? `<span class="uw-plan">${esc(cur.plan)}</span>` : ''}${esc(userOf(cur))}</b>${CHEVRON}</button>`;
    if (!open) return `<span class="uw-sw">${chip}</span>`;
    const shown = lookedAt()!;
    const items = list.map((a) => {
      const on = a.id === cur.id;
      const lims = limsOf(a, cur), first = lims[0];
      const twin = a.signedIn && a.email && list.some((b) => b !== a && b.signedIn && b.email === a.email);
      const sub = twin
        ? `<span class="uw-rsub"><em class="uw-same" title="${esc(`Same login\nAnother account here is signed in as ${a.email} too, so both use the same limits.\n\nRemove one of them.`)}">same login</em></span>`
        : first
          ? `<span class="uw-rbar"><i class="uw-bar ${nowPct(first) >= 100 ? 'full' : nowPct(first) > 75 ? 'warn' : ''}" style="--p:${nowPct(first)}"></i><em>${nowPct(first)}%</em></span>`
          : `<span class="uw-rsub">${esc(!a.signedIn ? 'not signed in' : a.plan ? planOf(a) + ' plan' : 'signed in')}</span>`;
      return `<button class="cpo uw-ritem${on ? ' on' : ''}" role="option" aria-selected="${a.id === shown.id}" data-uw-cx-acct="${esc(a.id)}"><span class="cpo-t"><span class="uw-rtop"><b>${esc(userOf(a))}</b>${on ? `<span class="uw-in uw-rin" title="In use">${CHECK}</span>` : ''}</span>${sub}</span></button>`;
    });
    const pop = opening;
    opening = false;
    return `<span class="uw-sw">${chip}<div class="uw-menu uw-split-menu${pop ? ' pop' : ''}" role="listbox" aria-label="codex accounts"><div class="uw-rail"><div class="cpp-head"><b>Accounts</b></div><div class="uw-list">${items.join('')}</div><div class="uw-rfoot"><button class="uw-add" data-uw-cx-add title="Add account\nAdds a Codex account. You sign in to it in a terminal window.">${PLUS}<span>Add account</span></button></div></div>${pane(shown, cur)}</div></span>`;
  }

  let offMenu = () => {};
  function menu(next: boolean) {
    if (open === next) return;
    if (next) closeOthers();
    open = opening = next;
    asking = sel = null;
    looks.clear();
    offMenu();
    offMenu = next ? onOutside(['.uw-sw'], () => menu(false), { esc: true }) : () => {};
    document[next ? 'addEventListener' : 'removeEventListener']('keydown', keys as EventListener, true);
    draw();
  }

  function keys(e: KeyboardEvent) {
    const step = ({ ArrowDown: 1, ArrowUp: -1 } as Record<string, number>)[e.key], list = listOf();
    if ((!step && e.key !== 'Enter') || !list.length || (e.target as HTMLElement).closest?.('input, textarea, [contenteditable]')) return;
    e.preventDefault();
    e.stopPropagation();
    if (!step) return act();
    const cur = lookedAt();
    look(list[(list.indexOf(cur!) + step + list.length) % list.length].id);
  }

  function took(auth: any) {
    bumpRead();
    reading().codex = { ...reading().codex, accounts: auth.accounts, account: auth.account };
    draw();
  }

  async function signIn(id: string | null, relogin = false) {
    const r = await api('POST', '/api/agent/account', { agent: 'codex', ...(id ? { id } : {}), ...(relogin ? { relogin: true } : {}) });
    if (id) looks.delete(id);
    if (relogin && id === inUse()?.id) clearLimits('codex');
    took(r.auth);
    waitForSignIn();
    setSave(r.opened ? 'Finish the Codex sign-in in the window that opened; the account shows here when it is done.' : `Sign in in a terminal: ${r.cmd}`);
    read(true);
  }

  async function use(id: string) {
    const r = await api('PUT', '/api/agent/account', { agent: 'codex', use: id });
    clearLimits('codex');
    took(r);
    const a = r.accounts.find((x: Acct) => x.id === id);
    setSave(`Codex now uses ${nameOf(a)}.${r.busy ? ` ${plural(r.busy, 'chat')} still answering finish on the account before.` : ''}`);
    read(true);
  }

  async function forget(id: string) {
    asking = null;
    const wasCur = id === inUse()?.id;
    const a = listOf().find((x) => x.id === id), who = a?.signedIn ? userOf(a) : 'the account';
    looks.delete(id);
    if (wasCur) clearLimits('codex');
    took(await api('PUT', '/api/agent/account', { agent: 'codex', forget: id }));
    if (id === 'default') setSave(`${who} is signed out of Codex CLI. Sign in… in its pane signs it in again.`);
    read(true);
  }

  const retry = (what: string) => fail(`couldn't ${what}: try again, or sign in from a chat`);
  function act() {
    const a = lookedAt(), cur = inUse();
    if (!a || (a.signedIn && cur && a.id === cur.id)) return;
    menu(false);
    (a.signedIn ? use(a.id) : signIn(a.id)).catch(retry(a.signedIn ? 'switch the account' : 'sign in'));
  }

  function click(t: HTMLElement) {
    if (t.closest('[data-uw-cx-open]')) return menu(!open), true;
    if (t.closest('[data-uw-cx-go]')) return act(), true;
    const rt = t.closest('[data-uw-cx-retry]') as HTMLElement;
    if (rt) {
      const id = rt.dataset.uwCxRetry!;
      looks.delete(id);
      look(id);
      return true;
    }
    const re = t.closest('[data-uw-cx-relogin]') as HTMLElement;
    if (re) {
      const id = re.dataset.uwCxRelogin!;
      menu(false);
      signIn(id, true).catch(retry('re-sign in'));
      return true;
    }
    const x = t.closest('[data-uw-cx-forget]') as HTMLElement;
    if (x) {
      const id = x.dataset.uwCxForget!;
      if (asking === id) return forget(id).catch(fail(id === 'default' ? "couldn't sign out: try again" : "couldn't remove the account: try again")), true;
      asking = id;
      draw();
      setTimeout(() => asking === id && ((asking = null), draw()), 3e3);
      return true;
    }
    const b = t.closest('[data-uw-cx-acct],[data-uw-cx-add]') as HTMLElement;
    if (!b) return false;
    if (b.dataset.uwCxAcct != null) return look(b.dataset.uwCxAcct), true;
    menu(false);
    signIn(null).catch(retry('add the account'));
    return true;
  }

  return { accounts, menu, click, signIn, isOpen: () => open };
}
