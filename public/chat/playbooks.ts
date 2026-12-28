import { AGENTS, agentWord } from '../base/agents.ts';
import { preferredModeOf } from '../base/defaultmode.ts';
import { icon } from '../base/icon.ts';
import { isLifted, land, lift, onOutside } from '../base/lift.ts';
import { api, levelKey, S } from '../base/model.ts';
import { chatOn } from '../base/prefs.ts';
import { esc } from '../base/text.ts';
import { setSave, store, uid } from '../base/util.ts';
import { modelKeys, seenModels } from './pickers.ts';

export type PlaybookScope = 'builtin' | 'global' | 'project';
export type Playbook = {
  id: string;
  name: string;
  description: string;
  prompt: string;
  scope: PlaybookScope;
};
export type StoredPlaybook = Omit<Playbook, 'scope'>;
export type FanoutTarget = { agent: string; model?: string };
export type FanoutResult = { id: string; agent: string; model: string };
export type FanoutRequest = (method: string, url: string, body?: unknown, pid?: string, wid?: string) => Promise<any>;
export type FanoutLaunchOpts = {
  prompt: string;
  targets: FanoutTarget[];
  worktrees?: boolean;
  images?: { path: string }[];
  pid?: string;
  wid?: string;
  request?: FanoutRequest;
};

const GLOBAL_KEY = 'playbooks:global';
const FANOUT_KEY = 'chat:fanout';
const projectStoreKey = (projectKey?: string) => `playbooks:project:${projectKey || levelKey() || 'default'}`;

export const BUILTIN_PLAYBOOKS: readonly Playbook[] = [
  {
    id: 'builtin:review',
    name: 'review',
    description: 'Code review for bugs, regressions, and missing tests',
    prompt: 'Review the current changes for bugs, edge cases, regressions, security issues, and missing tests. Prioritize concrete findings with file and line references.',
    scope: 'builtin',
  },
  {
    id: 'builtin:test-fix',
    name: 'test-fix',
    description: 'Run tests, diagnose failures, and apply minimal fixes',
    prompt: 'Run the relevant test suite, diagnose every failure, explain the root cause briefly, and apply minimal fixes until all tests pass.',
    scope: 'builtin',
  },
  {
    id: 'builtin:plan',
    name: 'plan',
    description: 'Draft a concise implementation plan before editing',
    prompt: 'Analyze the relevant code and produce a concise, step-by-step implementation plan listing affected files, edge cases, and verification steps before making edits.',
    scope: 'builtin',
  },
  {
    id: 'builtin:explain',
    name: 'explain',
    description: 'Explain architecture, data flow, and key invariants',
    prompt: 'Explain how this module works, including its architecture, data flow, key invariants, and where to make changes safely.',
    scope: 'builtin',
  },
];

export function normalizePlaybookName(raw: string): string {
  return raw
    .trim()
    .replace(/^\/+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function readScope(scope: 'global' | 'project', projectKey?: string): Playbook[] {
  const key = scope === 'global' ? GLOBAL_KEY : projectStoreKey(projectKey);
  const raw = store.get(key, []);
  if (!Array.isArray(raw)) return [];
  const out: Playbook[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const name = normalizePlaybookName(String(item.name || ''));
    const prompt = String(item.prompt || '').trim();
    if (!name || !prompt) continue;
    out.push({
      id: typeof item.id === 'string' && item.id ? item.id : uid(),
      name,
      description: String(item.description || '').trim(),
      prompt,
      scope,
    });
  }
  return out;
}

function writeScope(scope: 'global' | 'project', list: Playbook[], projectKey?: string) {
  const key = scope === 'global' ? GLOBAL_KEY : projectStoreKey(projectKey);
  const clean: StoredPlaybook[] = list.map(({ id, name, description, prompt }) => ({ id, name, description, prompt }));
  store.set(key, clean);
}

export function listScopePlaybooks(scope: 'global' | 'project', projectKey?: string): Playbook[] {
  return readScope(scope, projectKey);
}

export function listPlaybooks(projectKey?: string): Playbook[] {
  const byName = new Map<string, Playbook>();
  for (const p of readScope('project', projectKey)) byName.set(p.name, p);
  for (const p of readScope('global', projectKey)) if (!byName.has(p.name)) byName.set(p.name, p);
  for (const p of BUILTIN_PLAYBOOKS) if (!byName.has(p.name)) byName.set(p.name, p);
  return [...byName.values()];
}

export function filterPlaybooks(query: string, projectKey?: string): Playbook[] {
  const q = query.trim().replace(/^\/+/, '').toLowerCase();
  const all = listPlaybooks(projectKey);
  if (!q) return all;
  const pre = all.filter((p) => p.name.startsWith(q));
  const sub = all.filter((p) => !p.name.startsWith(q) && (p.name.includes(q) || p.description.toLowerCase().includes(q)));
  return [...pre, ...sub];
}

export function savePlaybook(
  entry: { id?: string; name: string; description?: string; prompt: string; scope: 'global' | 'project' },
  projectKey?: string,
): Playbook {
  const name = normalizePlaybookName(entry.name);
  const prompt = entry.prompt.trim();
  if (!name) throw new Error('Playbook name is required');
  if (!prompt) throw new Error('Playbook prompt is required');
  const list = readScope(entry.scope, projectKey);
  const idx = list.findIndex((p) => (entry.id && p.id === entry.id) || p.name === name);
  const saved: Playbook = {
    id: idx >= 0 ? list[idx].id : entry.id && !entry.id.startsWith('builtin:') ? entry.id : uid(),
    name,
    description: (entry.description || '').trim(),
    prompt,
    scope: entry.scope,
  };
  if (idx >= 0) list[idx] = saved;
  else list.push(saved);
  writeScope(entry.scope, list, projectKey);
  return saved;
}

export function deletePlaybook(idOrName: string, scope: 'global' | 'project', projectKey?: string): boolean {
  const list = readScope(scope, projectKey);
  const norm = normalizePlaybookName(idOrName);
  const next = list.filter((p) => p.id !== idOrName && p.name !== norm);
  if (next.length === list.length) return false;
  writeScope(scope, next, projectKey);
  return true;
}

export async function launchFanout({
  prompt,
  targets,
  worktrees = false,
  images = [],
  pid = S.pid,
  wid = S.wid,
  request = api,
}: FanoutLaunchOpts): Promise<FanoutResult[]> {
  const text = prompt.trim();
  if (!text) throw new Error('Nothing to send');
  if (targets.length < 2 || targets.length > 3) throw new Error('Pick 2 to 3 providers for fan-out');
  return Promise.all(
    targets.map(async (target) => {
      const wantMode = preferredModeOf(target.agent, pid);
      const created = await request('POST', '/api/agent', { agent: target.agent, ...(wantMode ? { mode: wantMode } : {}) }, pid, wid);
      const id = String(created?.id || '');
      if (!id) throw new Error(`Could not start ${agentWord(target.agent)}`);
      if (target.model) {
        await request('POST', '/api/agent/send', { id, config: { id: 'model', value: target.model } }, pid, wid);
      }
      await request(
        'POST',
        '/api/agent/send',
        {
          id,
          prompt: text,
          ...(images.length ? { images } : {}),
          ...(worktrees ? { worktree: true } : {}),
        },
        pid,
        wid,
      );
      return { id, agent: target.agent, model: target.model || '' };
    }),
  );
}

export const fanoutHtml = () =>
  `<button type="button" class="ch-chip ch-fanout" data-ch="fanout" aria-haspopup="dialog" aria-expanded="false" title="Fan-out&#10;Launch 2–3 parallel sibling chats with the same prompt." aria-label="fan-out">${icon('subs')}<span class="ch-fo-n" hidden></span></button>`;

type PlaybookMgrOpts = {
  onInsert: (prompt: string) => void;
  onChanged?: () => void;
  onFocus: () => void;
};

export function createPlaybookManager(form: HTMLElement, { onInsert, onChanged, onFocus }: PlaybookMgrOpts) {
  const box = form.querySelector<HTMLElement>('.ch-box')!;
  let pop = form.querySelector<HTMLElement>('.ch-pbpop');
  if (!pop) {
    pop = document.createElement('div');
    pop.className = 'ch-pbpop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Prompt playbooks');
    pop.hidden = true;
    box.appendChild(pop);
  }
  let shown = false;
  let tab: 'all' | 'project' | 'global' = 'all';
  let editing: { id?: string; name: string; description: string; prompt: string; scope: 'global' | 'project' } | null = null;
  let err = '';
  let off = () => {};

  function visibleList() {
    if (tab === 'all') return listPlaybooks();
    return listScopePlaybooks(tab);
  }

  function render() {
    const list = visibleList();
    const formHtml = editing
      ? `<div class="pb-form">
          <div class="pb-frow">
            <input type="text" class="pb-in" data-pb-f="name" placeholder="name (e.g. audit)" value="${esc(editing.name)}">
            <select class="pb-in pb-sc-in" data-pb-f="scope" aria-label="scope">
              <option value="project"${editing.scope === 'project' ? ' selected' : ''}>project</option>
              <option value="global"${editing.scope === 'global' ? ' selected' : ''}>global</option>
            </select>
          </div>
          <input type="text" class="pb-in" data-pb-f="desc" placeholder="short description" value="${esc(editing.description)}">
          <textarea class="pb-ta" data-pb-f="prompt" rows="3" placeholder="Prompt template…">${esc(editing.prompt)}</textarea>
          ${err ? `<div class="pb-err">${esc(err)}</div>` : ''}
          <div class="pb-fbtns">
            <button type="button" class="pb-btn" data-pb="cancel">Cancel</button>
            <button type="button" class="pb-btn pb-save" data-pb="save">Save</button>
          </div>
        </div>`
      : '';
    const rows = list.length
      ? list
          .map(
            (p) => `<div class="pb-row" data-pb-id="${esc(p.id)}" data-pb-scope="${esc(p.scope)}" data-pb-name="${esc(p.name)}">
              <button type="button" class="pb-use" data-pb="use"><b>/${esc(p.name)}</b><span class="ch-spb-sc ${esc(p.scope)}">${esc(p.scope === 'builtin' ? 'starter' : p.scope)}</span>${p.description ? `<span class="pb-d">${esc(p.description)}</span>` : ''}</button>
              <button type="button" class="pb-act" data-pb="edit" title="Edit playbook" aria-label="edit ${esc(p.name)}">${icon('compose')}</button>
              ${p.scope !== 'builtin' ? `<button type="button" class="pb-act pb-del" data-pb="del" title="Delete playbook" aria-label="delete ${esc(p.name)}">${icon('close')}</button>` : ''}
            </div>`,
          )
          .join('')
      : `<div class="pb-empty">No ${tab === 'all' ? '' : tab + ' '}playbooks yet.</div>`;
    pop!.innerHTML = `
      <div class="pb-head">
        <b>Playbooks</b>
        <div class="pb-tabs">
          <button type="button" class="pb-tab${tab === 'all' ? ' on' : ''}" data-pb-tab="all">All</button>
          <button type="button" class="pb-tab${tab === 'project' ? ' on' : ''}" data-pb-tab="project">Project</button>
          <button type="button" class="pb-tab${tab === 'global' ? ' on' : ''}" data-pb-tab="global">Global</button>
        </div>
        <span class="grow"></span>
        <button type="button" class="pb-btn" data-pb="new">+ New</button>
        <button type="button" class="pb-act" data-pb="close" aria-label="close">${icon('close')}</button>
      </div>
      ${formHtml}
      <div class="pb-list">${rows}</div>`;
  }

  function open() {
    shown = true;
    editing = null;
    err = '';
    render();
    pop!.hidden = false;
    if (!isLifted(pop!)) lift(pop!, () => box, { side: 'up', match: true, away: () => close(false) });
    off();
    off = onOutside([pop!, box], () => !editing && close(false));
  }

  function close(refocus = true) {
    if (!shown) return;
    shown = false;
    editing = null;
    err = '';
    land(pop!);
    pop!.hidden = true;
    off();
    if (refocus) onFocus();
  }

  pop.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-pb],[data-pb-tab]');
    if (!t) return;
    if (t.dataset.pbTab) {
      tab = t.dataset.pbTab as 'all' | 'project' | 'global';
      return render();
    }
    const act = t.dataset.pb;
    if (act === 'close') return close(true);
    if (act === 'new') {
      editing = { name: '', description: '', prompt: '', scope: tab === 'global' ? 'global' : 'project' };
      err = '';
      render();
      return pop!.querySelector<HTMLInputElement>('[data-pb-f="name"]')?.focus();
    }
    if (act === 'cancel') {
      editing = null;
      err = '';
      return render();
    }
    if (act === 'save' && editing) {
      const name = pop!.querySelector<HTMLInputElement>('[data-pb-f="name"]')?.value || '';
      const scope = (pop!.querySelector<HTMLSelectElement>('[data-pb-f="scope"]')?.value || 'project') as 'global' | 'project';
      const description = pop!.querySelector<HTMLInputElement>('[data-pb-f="desc"]')?.value || '';
      const prompt = pop!.querySelector<HTMLTextAreaElement>('[data-pb-f="prompt"]')?.value || '';
      try {
        const saved = savePlaybook({ id: editing.id, name, description, prompt, scope });
        editing = null;
        err = '';
        setSave(`Saved /${saved.name}`);
        render();
        onChanged?.();
      } catch (e2) {
        err = (e2 as Error).message;
        editing = { ...editing, name, description, prompt, scope };
        render();
      }
      return;
    }
    const row = t.closest<HTMLElement>('.pb-row');
    if (!row) return;
    const id = row.dataset.pbId!, scope = row.dataset.pbScope as PlaybookScope, name = row.dataset.pbName!;
    const hit = visibleList().find((p) => p.id === id) || listPlaybooks().find((p) => p.name === name);
    if (!hit) return;
    if (act === 'use') {
      close(false);
      onInsert(hit.prompt);
    } else if (act === 'edit') {
      editing = {
        id: hit.scope === 'builtin' ? undefined : hit.id,
        name: hit.name,
        description: hit.description,
        prompt: hit.prompt,
        scope: hit.scope === 'global' ? 'global' : 'project',
      };
      err = '';
      render();
      pop!.querySelector<HTMLInputElement>('[data-pb-f="name"]')?.focus();
    } else if (act === 'del' && scope !== 'builtin') {
      if (deletePlaybook(id, scope)) {
        setSave(`Deleted /${name}`);
        render();
        onChanged?.();
      }
    }
  });

  pop.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    }
  });

  return {
    open,
    close,
    stop: () => close(false),
  };
}

type FanoutOpts = {
  currentAgent: () => string;
  hasDraft: () => boolean;
  onLaunch: () => Promise<unknown> | unknown;
  onState: () => void;
  onFocus: () => void;
};

function enabledAgents() {
  const on = AGENTS.filter((a) => chatOn(a.id));
  return on.length >= 2 ? on : AGENTS;
}

function modelOptionsFor(agent: string): { value: string; name: string }[] {
  const seen = seenModels(agent).model || [];
  if (seen.length) return seen;
  const out: { value: string; name: string }[] = [];
  for (const k of modelKeys(agent)) {
    if (k.model && !out.some((o) => o.value === k.model)) out.push({ value: k.model, name: k.model });
  }
  return out;
}

export function createFanout(form: HTMLElement, { currentAgent, hasDraft, onLaunch, onState, onFocus }: FanoutOpts) {
  const box = form.querySelector<HTMLElement>('.ch-box')!;
  let pop = form.querySelector<HTMLElement>('.ch-fopop');
  if (!pop) {
    pop = document.createElement('div');
    pop.className = 'ch-fopop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Fan-out launcher');
    pop.hidden = true;
    box.appendChild(pop);
  }
  const saved = store.get(FANOUT_KEY, null) as { targets?: FanoutTarget[]; worktrees?: boolean } | null;
  let targets: FanoutTarget[] = Array.isArray(saved?.targets) && saved.targets.length
    ? saved.targets.slice(0, 3).map((t) => ({ agent: String(t.agent), model: t.model ? String(t.model) : '' }))
    : [];
  let worktrees = !!saved?.worktrees;
  let armed = false;
  let shown = false;
  let off = () => {};

  function ensureDefaults() {
    const avail = enabledAgents();
    targets = targets.filter((t) => avail.some((a) => a.id === t.agent)).slice(0, 3);
    if (targets.length < 2) {
      const cur = currentAgent();
      const order = [avail.find((a) => a.id === cur), ...avail.filter((a) => a.id !== cur)].filter(Boolean);
      for (const a of order) {
        if (targets.length >= 2) break;
        if (!targets.some((t) => t.agent === a!.id)) targets.push({ agent: a!.id, model: '' });
      }
    }
  }

  function persist() {
    store.set(FANOUT_KEY, { targets, worktrees });
  }

  function valid() {
    return targets.length >= 2 && targets.length <= 3;
  }

  function syncChip() {
    const btn = form.querySelector<HTMLElement>('[data-ch="fanout"]');
    if (!btn) return;
    const on = armed && valid();
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-expanded', String(shown));
    const badge = btn.querySelector<HTMLElement>('.ch-fo-n');
    if (badge) {
      badge.hidden = !on;
      badge.textContent = on ? String(targets.length) : '';
    }
    const go = pop!.querySelector<HTMLButtonElement>('[data-fo="go"]');
    if (go) go.disabled = !valid() || !hasDraft();
  }

  function render() {
    const avail = enabledAgents();
    const picked = new Map(targets.map((t) => [t.agent, t]));
    const full = targets.length >= 3;
    const rows = avail
      .map((a) => {
        const hit = picked.get(a.id);
        const models = modelOptionsFor(a.id);
        const opts = [
          `<option value="">Default model</option>`,
          ...models.map((m) => `<option value="${esc(m.value)}"${hit?.model === m.value ? ' selected' : ''}>${esc(m.name)}</option>`),
        ].join('');
        return `<div class="fo-row${hit ? ' on' : ''}">
          <label class="fo-pick">
            <input type="checkbox" data-fo-agent="${esc(a.id)}"${hit ? ' checked' : ''}${!hit && full ? ' disabled' : ''}>
            <span class="fo-ag">${esc(a.word)}</span>
          </label>
          <select class="fo-mod" data-fo-model="${esc(a.id)}" aria-label="${esc(a.word)} model"${hit ? '' : ' disabled'}>${opts}</select>
        </div>`;
      })
      .join('');
    pop!.innerHTML = `
      <div class="fo-head">
        <b>Fan-out</b>
        <span class="fo-cnt">${targets.length}/3 selected (pick 2–3)</span>
        <span class="grow"></span>
        <button type="button" class="pb-act" data-fo="close" aria-label="close">${icon('close')}</button>
      </div>
      <div class="fo-list">${rows}</div>
      <label class="fo-wt">
        <input type="checkbox" data-fo="wt"${worktrees ? ' checked' : ''}>
        <span>Worktrees</span>
        <small>isolated branch per chat</small>
      </label>
      <div class="fo-foot">
        <button type="button" class="pb-btn" data-fo="off">Off</button>
        <span class="grow"></span>
        <button type="button" class="pb-btn fo-arm${armed ? ' on' : ''}" data-fo="arm"${valid() ? '' : ' disabled'}>${armed ? 'Armed' : 'Arm on send'}</button>
        <button type="button" class="pb-btn pb-save fo-go" data-fo="go"${valid() && hasDraft() ? '' : ' disabled'}>Launch now</button>
      </div>`;
  }

  function open() {
    ensureDefaults();
    shown = true;
    render();
    pop!.hidden = false;
    const anchor = () => form.querySelector<HTMLElement>('[data-ch="fanout"]') || box;
    if (!isLifted(pop!)) lift(pop!, anchor, { side: 'up', keep: () => box, away: () => close(false) });
    syncChip();
    off();
    off = onOutside([pop!, box], () => close(false));
  }

  function close(refocus = true) {
    if (!shown) return;
    shown = false;
    land(pop!);
    pop!.hidden = true;
    off();
    syncChip();
    if (refocus) onFocus();
  }

  function toggle() {
    if (shown) close(true);
    else open();
  }

  function disarm() {
    armed = false;
    syncChip();
    onState();
  }

  pop.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    if (el.dataset.foAgent) {
      const ag = el.dataset.foAgent;
      const checked = (el as HTMLInputElement).checked;
      if (checked && targets.length < 3 && !targets.some((t) => t.agent === ag)) {
        const sel = pop!.querySelector<HTMLSelectElement>(`[data-fo-model="${CSS.escape(ag)}"]`);
        targets.push({ agent: ag, model: sel?.value || '' });
      } else if (!checked) {
        targets = targets.filter((t) => t.agent !== ag);
      }
      if (!valid()) armed = false;
      persist();
      render();
      syncChip();
      onState();
    } else if (el.dataset.foModel) {
      const ag = el.dataset.foModel;
      const hit = targets.find((t) => t.agent === ag);
      if (hit) hit.model = el.value;
      persist();
    } else if (el.dataset.fo === 'wt') {
      worktrees = (el as HTMLInputElement).checked;
      persist();
    }
  });

  pop.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-fo]');
    if (!b) return;
    const act = b.dataset.fo;
    if (act === 'close') return close(true);
    if (act === 'off') {
      armed = false;
      close(true);
      onState();
      return;
    }
    if (act === 'arm' && valid()) {
      armed = true;
      persist();
      close(true);
      onState();
      return;
    }
    if (act === 'go' && valid() && hasDraft()) {
      armed = true;
      persist();
      close(false);
      onState();
      onLaunch();
    }
  });

  pop.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    }
  });

  return {
    open,
    close,
    toggle,
    disarm,
    sync: syncChip,
    isArmed: () => armed && valid(),
    config: () => ({ targets: targets.map((t) => ({ ...t })), worktrees }),
    stop: () => close(false),
  };
}
