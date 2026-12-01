import { api } from '../base/model.ts';
import { setSave } from '../base/util.ts';
import { esc } from '../base/text.ts';
import { agentPrograms } from '../base/stream.ts';
import { agentOf, tabAgent } from '../base/agents.ts';
import type { Agent, KeyScreen } from '../base/agents.ts';

type SignInCtx = {
  el: HTMLElement;
  tab: () => { type: string; chat?: string | null };
  name: () => string;
  line: (cls: string, html: string) => HTMLElement;
  state: (s: string, cls?: string) => void;
  ended: () => boolean;
  end: () => void;
  close: () => void;
  reset: () => void;
  restart: () => Promise<void>;
};

const KEYS_URL = 'https://console.anthropic.com/settings/keys';
const CC_URL = 'https://code.claude.com/docs/en/getting-started';

const WAYS: Record<string, { title: string; sub: string; text: string; login?: boolean; fields?: [string, string, string, boolean?][] }> = {
  claude: { title: 'Claude Code', sub: 'Use the Claude Code installed on this PC', text: 'Runs your own Claude Code with its own sign-in. Amethyst never sees that sign-in.' },
  console: { title: 'Anthropic Console account', sub: 'Pay per use, billed to your Console account', login: true, text: 'Uses the Console account this PC is signed in with. Not signed in yet? "Sign in" opens a window where the Console sign-in runs in your browser.' },
  key: { title: 'Anthropic API key', sub: 'Paste a key from the Claude Console', fields: [['apiKey', 'API key', 'sk-ant-…', true]], text: `<a href="${KEYS_URL}" target="_blank" rel="noopener noreferrer">Get a key in the Claude Console ↗</a>` },
  bedrock: { title: 'Amazon Bedrock', sub: 'Claude through your AWS account', fields: [['region', 'AWS region', 'us-east-1'], ['profile', 'AWS profile (optional)', 'default'], ['apiKey', 'Bedrock API key (optional)', '', true]], text: 'Without a Bedrock API key it uses your AWS sign-in on this PC (aws configure, aws sso login or aws login).' },
  aws: { title: 'Claude Platform on AWS', sub: 'Anthropic’s API, billed through AWS', fields: [['workspaceId', 'Workspace ID', 'wrkspc_…'], ['region', 'AWS region (optional)', 'us-east-1'], ['profile', 'AWS profile (optional)', 'default'], ['apiKey', 'Workspace API key (optional)', 'sk-ant-…', true]], text: 'Without a workspace API key it uses your AWS sign-in on this PC.' },
  vertex: { title: 'Google Cloud', sub: 'Claude through your Google Cloud project', fields: [['project', 'Project ID', 'my-project'], ['region', 'Region (optional)', 'global']], text: 'Uses your Google Cloud sign-in on this PC: gcloud auth application-default login.' },
  foundry: { title: 'Microsoft Foundry', sub: 'Claude through your Azure resource', fields: [['resource', 'Resource name', 'my-resource'], ['apiKey', 'API key (optional)', '', true]], text: 'Without an API key it uses your Azure sign-in on this PC: az login.' },
};

const keyScreen = (a: Agent, k: KeyScreen, info: any, why: string, back: string, name: string) => {
  const signedIn = k.ready && !!info?.signedIn;
  const title = signedIn ? `${a.name} is ready` : k.ready || why ? `Sign in to use ${a.name}` : `Connect ${name}`;
  const says = signedIn ? `Signed in with ${esc(info.line)}.` : k.defaultLine && info?.line && info.line !== k.defaultLine ? `Uses ${esc(info.line)}.` : k.lead;
  return {
    signedIn,
    html: `${back}<b class="si-title">${title}</b>
        <p>${says}${info?.saved ? ` <button class="outline" data-si-out>${k.forget}</button>` : ''}</p>
        ${why ? `<p class="err">${esc(why)}</p>` : ''}
        <div class="si-list">
          <details class="si-way" data-way="login" ${info?.saved ? '' : 'open'}><summary><b>${k.login}</b></summary><div class="si-body"><p class="dim">${k.loginText}</p><div class="row"><button class="primary" data-si-login="${a.id}">Sign in in a terminal…</button></div></div></details>
          <details class="si-way" data-way="${k.way}" ${info?.saved ? 'open' : ''}><summary><b>${k.title}</b>${info?.saved ? '<em>in use</em>' : ''}</summary><div class="si-body"><p class="dim">${k.text}</p><div class="si-fields"><label><span>${k.label}</span><input name="${k.field}" type="password" placeholder="${k.placeholder}" autocomplete="off" spellcheck="false"></label></div><div class="row"><button class="primary" data-si-save="${k.way}">${k.use}</button></div></div></details>
        </div>
        <p class="dim si-foot">${k.cli} keeps its own sign-in, and Amethyst never reads it. A ${k.thing} you enter stays on this PC, in your workspace folder, and goes only to ${name}.</p>`,
  };
};

export function createSignIn({ el, tab, name, line, state, ended, end, close, reset, restart }: SignInCtx) {
  const infoOf = (all: any) => {
    const a = tabAgent(tab().type);
    return a.signIn.kind === 'ways' ? all.auth : a.signIn.kind === 'cli' ? all : all[a.id];
  };
  let account = 'default';
  function signInScreen(info: any, why = '', keep = false) {
    if (info?.account) account = info.account;
    const ag = tabAgent(tab().type), kind = ag.signIn.kind, codex = kind === 'cli';
    const back = keep ? `<button type="button" class="si-x" data-si-back title="Close&#10;Closes this window." aria-label="close">×</button>` : '';
    const put = keep ? (cls: string, html: string) => {
      const d = document.createElement('div');
      d.className = cls + ' si-win';
      d.innerHTML = html;
      el.append(d);
      return d;
    } : line;
    if (!keep) {
      end();
    }
    if (!keep && (kind === 'ways' || kind === 'cli')) state(codex ? (info?.codex?.signedIn ? 'signed in' : 'not signed in') : (info?.method ? 'signed in' : 'not signed in'), codex ? (info?.codex?.signedIn ? '' : 'warn') : (info?.method ? '' : 'warn'));
    if (codex) {
      const signedIn = !!info?.codex?.signedIn;
      put('ch-signin', `${back}<b class="si-title">${signedIn ? 'Codex Agent is ready' : 'Sign in to use Codex Agent'}</b><p>${signedIn ? 'Signed in with your Codex CLI account.' : 'Codex uses the sign-in managed by the Codex CLI.'}</p>${why ? `<p class="err">${esc(why)}</p>` : ''}${signedIn ? '' : '<div class="row"><button class="primary" data-si-login="codex">Sign in to Codex…</button></div><p class="dim">This opens the Codex CLI sign-in flow. Amethyst does not store your Codex credentials.</p>'}`);
      return;
    }
    if (ag.signIn.key) {
      const k = keyScreen(ag, ag.signIn.key, info, why, back, name());
      if (!keep) state(k.signedIn ? 'signed in' : 'not signed in', k.signedIn ? '' : 'warn');
      put('ch-signin', k.html);
      return;
    }
    if (kind === 'methods') {
      if (!keep) state('not signed in', 'warn');
      const key = 'gemini-api-key';
      const way = (w: { id: string; name: string; description?: string }) => `<details class="si-way" data-way="${esc(w.id)}" ${info?.method === w.id ? 'open' : ''}><summary><b>${esc(w.name)}</b>${info?.method === w.id ? '<em>in use</em>' : ''}</summary><div class="si-body"><p class="dim">${esc(w.description || '')}</p>${
        w.id === key
          ? `<div class="si-fields"><label><span>API key</span><input name="apiKey" type="password" placeholder="your Gemini API key" autocomplete="off" spellcheck="false"></label></div><div class="row"><button class="primary" data-si-save="${key}">Use this key</button></div>`
          : `<div class="row"><button class="primary" data-si-use="${esc(w.id)}">Use this</button>${w.id === 'oauth-personal' ? '<button class="outline" data-si-login="antigravity">Sign in in a terminal…</button>' : ''}</div>`
      }</div></details>`;
      put(
        'ch-signin',
        `${back}<b class="si-title">Connect ${name()}</b>
        <p>${info?.method || info?.email ? 'Signed in with' : 'Uses'} ${esc(info?.email || info?.line || 'your Antigravity CLI sign-in')}.${info?.method ? ' <button class="outline" data-si-out>sign out</button>' : ''}</p>
        ${why ? `<p class="err">${esc(why)}</p>` : ''}
        <div class="si-list">${(info?.ways || []).map(way).join('')}</div>
        <p class="dim si-foot">Antigravity CLI keeps its own sign-in; Amethyst reads only the signed-in email from its log. A key you enter stays on this PC, in your workspace folder, and goes only to ${name()}.</p>`,
      );
      return;
    }
    const field = ([k, label, ph, secret]: [string, string, string, boolean?]) => `<label><span>${esc(label)}</span><input name="${k}" type="${secret ? 'password' : 'text'}" placeholder="${esc(ph || '')}" autocomplete="off" spellcheck="false"></label>`;
    const way = (m: string) => {
      const w = WAYS[m];
      const cc = info?.claudeCode;
      const body = m === 'claude'
        ? cc?.signedIn
          ? `<div class="row"><button class="primary" data-si-use="claude">Use Claude Code</button></div>`
          : cc?.installed
          ? `<p>Sign in opens a terminal that runs <code>claude auth login</code>. Finish there, then check again.</p><div class="row"><button class="primary" data-si-login="claude">Sign in in a terminal…</button><button class="outline" data-si-start>check again</button></div>`
          : `<p><a href="${CC_URL}" target="_blank" rel="noopener noreferrer">Install Claude Code ↗</a>, then run <code>claude auth login</code> in a terminal.</p><div class="row"><button class="outline" data-si-start>check again</button></div>`
        : w.login
        ? `<div class="row"><button class="primary" data-si-use="${m}">Use my ${w.title.toLowerCase()}</button><button class="outline" data-si-login="${m}">Sign in…</button></div>`
        : `<div class="si-fields">${w.fields!.map(field).join('')}</div><div class="row"><button class="primary" data-si-save="${m}">Use ${esc(w.title)}</button></div>`;
      return `<details class="si-way" data-way="${m}" ${info?.method === m || (m === 'claude' && !info?.method) ? 'open' : ''}><summary><b>${w.title}</b><span>${w.sub}</span>${info?.method === m ? '<em>in use</em>' : ''}</summary><div class="si-body"><p class="dim">${w.text}</p>${body}</div></details>`;
    };
    put(
      'ch-signin',
      `${back}<b class="si-title">Connect ${name()}</b>
      ${info?.line ? `<p>Signed in with ${esc(info.line)}. <button class="outline" data-si-out>sign out</button></p>` : `<p>Choose how ${name()} connects to Claude.</p>`}
      ${why ? `<p class="err">${esc(why)}</p>` : ''}
      <div class="si-list">${(info?.methods || Object.keys(WAYS).filter((m) => m !== 'claude')).map(way).join('')}</div>
      <p class="dim si-foot">Whatever you enter stays on this PC, in your workspace folder. Amethyst hands it only to ${name()} and never shows it again.</p>`,
    );
  }
  async function showSignIn(why = '') {
    let info: any = null;
    try {
      const all = await agentPrograms({ fresh: true }).p;
      info = infoOf(all);
    } catch {}
    if (!why && tab().chat && !ended()) {
      el.querySelector('.si-win')?.remove();
      return signInScreen(info, '', true);
    }
    close();
    reset();
    signInScreen(info, why);
  }
  async function useWay(method: string | null, fields = {}) {
    const box = el.querySelector(`.si-way[data-way="${method}"] .si-body`);
    try {
      const ag = tabAgent(tab().type), k = ag.signIn.key;
      if (k) await api('PUT', '/api/agent/auth', { agent: ag.id, [k.field]: method ? (fields as Record<string, string>)[k.field] || '' : null });
      else await api('PUT', '/api/agent/auth', { method, ...fields, ...(ag.signIn.kind === 'methods' ? { agent: ag.id } : {}) });
      setSave(`${name()}: ${k ? `${k.saved} ${method ? 'saved' : 'forgotten'}` : method ? WAYS[method]?.title || 'sign-in chosen' : 'signed out'}`);
      if (ag.signIn.kind !== 'ways' && tab().chat && !ended()) el.querySelector('.si-win')?.remove();
      else await restart();
    } catch (e) {
      if (!box) return setSave((e as Error).message, true);
      box.querySelector('.err')?.remove();
      box.insertAdjacentHTML('beforeend', `<p class="err">${esc((e as Error).message)}</p>`);
    }
  }
  async function login(method: string) {
    const ag = agentOf(method);
    if (ag && ag.signIn.kind !== 'ways') {
      try {
        const r = await api('POST', '/api/agent/login', { agent: method });
        line('ch-signin', `<p>${esc(r.opened ? `${name()} sign-in opened. Finish signing in, then start the chat.` : 'Sign in in a terminal, then start the chat:')}</p><code>${esc(r.cmd)}</code><div class="row"><button class="primary" data-si-start>start</button></div>`);
      } catch (e) { line('ch-signin', `<p class="err">${esc((e as Error).message)}</p>`); }
      return;
    }
    const box = el.querySelector(`.si-way[data-way="${method}"] .si-body`);
    if (method === 'claude') {
      try {
        const r = await api('POST', '/api/agent/account', { id: account });
        setSave(r.opened ? 'Finish the Claude sign-in in the window that opened, then check again.' : `Sign in in a terminal, then check again: ${r.cmd}`);
      } catch (e) {
        setSave(`Couldn't open the Claude sign-in: ${(e as Error).message}`, true);
      }
      return;
    }
    try {
      await api('PUT', '/api/agent/auth', { method });
      const r = await api('POST', '/api/agent/login', { method });
      box!.querySelector('.si-wait')?.remove();
      box!.insertAdjacentHTML(
        'beforeend',
        `<div class="si-wait"><p>${r.opened ? 'A window opened: finish signing in there (your browser opens), then start.' : 'Run this in a terminal and finish signing in, then start:'}</p><code>${esc(r.cmd)}</code><div class="row"><button class="primary" data-si-start>start</button></div></div>`,
      );
    } catch (e) {
      box?.insertAdjacentHTML('beforeend', `<p class="err">${esc((e as Error).message)}</p>`);
    }
  }
  function click(d: DOMStringMap, b: HTMLElement) {
    if (d.siBack != null) return b.closest('.si-win')!.remove(), true;
    if (d.siUse) return useWay(d.siUse), true;
    if (d.siLogin) return login(d.siLogin), true;
    if (d.siStart != null) return (tab().chat && !ended() ? showSignIn() : restart()), true;
    if (d.siOut != null) return useWay(null), true;
    if (d.siSave) {
      const fields = Object.fromEntries([...b.closest('.si-body')!.querySelectorAll('input')].map((i) => [i.name, i.value.trim()]));
      return useWay(d.siSave, fields), true;
    }
    return false;
  }
  function enter(e: KeyboardEvent) {
    const f = e.key === 'Enter' && (e.target as HTMLElement).closest('.si-way input');
    if (!f) return;
    e.preventDefault();
    f.closest('.si-body')!.querySelector<HTMLElement>('[data-si-save]')?.click();
  }
  return { infoOf, screen: signInScreen, show: showSignIn, sel: '[data-si-use],[data-si-login],[data-si-save],[data-si-start],[data-si-back],[data-si-out]', click, enter };
}
