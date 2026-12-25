import { bound, modelSlot, show } from '../base/binds.ts';
import { icon } from '../base/icon.ts';
import { land, lift, onOutside } from '../base/lift.ts';
import { refuse } from '../base/notify.ts';
import { onPref, pref, PREFS, registerPrefList } from '../base/prefs.ts';
import { setSave, showErr, store } from '../base/util.ts';
import { AGENTS, perAgent } from '../base/agents.ts';
import { esc } from '../base/text.ts';
import { upFirst } from '../base/words.ts';

type Opt = { value: string; name: string; description?: string; group?: string };
export type Picker = { key: string; name: string; category?: string; description?: string; value: any; options: Opt[]; at?: number; kind?: string };
type PickerOpts = {
  agent: string;
  input: { focus(): void };
  switches: () => Picker[];
  onSwitch: (key: string, value: any) => Promise<unknown>;
  live: () => boolean;
  busy: () => boolean;
  shrink?: () => boolean | null;
  onShrink?: (on: boolean) => unknown;
};

const chipName = (n: string): string => (n === 'Ultracode' ? n : n.toLowerCase());
const chipsOf = (from: Element | null): HTMLElement[] => [...((from?.closest('.ch-row') || document.querySelector('.ch-row'))?.querySelectorAll<HTMLElement>('.ch-opts [data-pick]') || [])];
registerPrefList(
  'chrow:chips',
  (from) => chipsOf(from).map((b) => [b.dataset.pick!, PREFS['chrow:chips'].each?.[b.dataset.pick!]?.label.toLowerCase() || chipName(b.dataset.name || b.dataset.pick!)]),
  (id, from) => chipsOf(from).find((b) => b.dataset.pick === id)?.querySelector('svg')?.outerHTML || '',
);

const KEY_DEFAULTS = {
  claude: [{ model: 'opus', effort: 'medium' }, { model: 'opus', effort: 'high' }, { model: 'sonnet', effort: 'medium' }, { model: 'haiku', effort: '' }, { model: '', effort: '' }],
  codex: [{ model: 'luna', effort: 'medium' }, { model: 'luna', effort: 'high' }, { model: 'terra', effort: 'medium' }, { model: 'terra', effort: 'high' }, { model: '', effort: '' }],
  antigravity: [{ model: 'neon', effort: 'high' }, { model: 'neon', effort: 'medium' }, { model: 'carbon', effort: 'high' }, { model: 'hydrogen', effort: 'high' }, { model: '', effort: '' }],
  cursor: [{ model: 'auto', effort: '' }, { model: 'sonnet', effort: '' }, { model: 'opus', effort: '' }, { model: 'gpt', effort: '' }, { model: '', effort: '' }],
  copilot: [{ model: 'auto', effort: '' }, { model: 'sonnet', effort: 'medium' }, { model: 'opus', effort: 'high' }, { model: 'gpt', effort: 'high' }, { model: '', effort: '' }],
  grok: [{ model: 'grok-4.6', effort: 'high' }, { model: 'grok-4.6', effort: 'xhigh' }, { model: 'grok-4.6', effort: 'medium' }, { model: 'grok-4.5', effort: 'high' }, { model: '', effort: '' }],
};
const INLINE_ABOUT = ['mode', 'model', 'thought_level'];
const firstLine = (s: string) => {
  const t = s.replace(/\s+/g, ' ').trim(), m = /^.{20,200}?[.!?](?=\s|$)/.exec(t);
  return m ? m[0] : t.length > 200 ? t.slice(0, 199) + '…' : t;
};
export const modelKeys = (agent = 'claude'): { model: string; effort: string }[] => {
  const mine = store.get(perAgent('modelKeys', agent), []);
  return (KEY_DEFAULTS[agent as keyof typeof KEY_DEFAULTS] || []).map((d, i) => ({ ...d, ...mine[i] }));
};
export function setModelKey(agent: string, i: number, part: string, value: string) {
  const keys = modelKeys(agent);
  (keys[i] as Record<string, string>)[part] = value;
  store.set(perAgent('modelKeys', agent), keys);
}
export const seenModels = (agent = 'claude'): { model: Opt[]; effort: Opt[]; mode?: Opt[] } => store.get(perAgent('models', agent), { model: [], effort: [] });
export function keepModels(agent: string, switches: Picker[]) {
  const seen = seenModels(agent);
  const opts = (cat: string) => switches.find((p) => p.category === cat)?.options.map(({ value, name }) => ({ value, name })) || [];
  const model = opts('model').filter((o) => o.value !== 'nano-banana-3'), effort = opts('thought_level').filter((o) => o.value !== 'default'), mode = opts('mode');
  if (model.length) seen.model = model;
  if (mode.length) seen.mode = agent === 'claude' ? mode.map((o) => ({ ...o, ...(MODE_TEXT[o.value]?.name ? { name: MODE_TEXT[o.value].name! } : {}) })) : mode;
  seen.effort = [...effort, ...seen.effort.filter((x) => !effort.some((o) => o.value === x.value))];
  store.set(perAgent('models', agent), seen);
}
const chipCss = document.head.appendChild(document.createElement('style'));
const hideChips = () => (chipCss.textContent = (pref('chrow:chips') as string[]).map((k) => `.ch-opts [data-pick="${CSS.escape(k)}"]:not(.hr-keep)`).join(',') + (pref('chrow:chips').length ? ' { display: none !important; }' : ''));
hideChips();
onPref('chrow:chips', hideChips);
const REDRAW = new WeakMap<Element, () => void>();
const redrawAll = () => document.querySelectorAll('.ch-input').forEach((f) => REDRAW.get(f)?.());
onPref('effort:look', redrawAll);
onPref('chat:shrinkRow', redrawAll);
const LV_SLOTS: Record<string, number> = Object.fromEntries(AGENTS.map((a) => [a.id, a.effortSlots])), LV_WORDS = ['Default', 'Low', 'Medium', 'High', 'Xhigh', 'Max', 'none'];
const CR_W = 8, CR_H = 14, CR_LOW = 7;
const crystal = (i: number, n: number) => {
  if (pref('effort:look') !== 'crystals') {
    const h = +(6 + (CR_H - 6) * i / Math.max(1, n - 1)).toFixed(2);
    return `<svg class="cr-bar" width="7" height="${CR_H}" viewBox="0 0 7 ${CR_H}" aria-hidden="true"><rect y="${CR_H - h}" width="7" height="${h}" rx="1"/></svg>`;
  }
  const top = +(CR_H - (CR_LOW + (CR_H - CR_LOW) * i / Math.max(1, n - 1))).toFixed(2), eave = top + CR_W / 2;
  return `<svg width="${CR_W}" height="${CR_H}" viewBox="0 0 ${CR_W} ${CR_H}" aria-hidden="true"><path d="M0 ${CR_H}V${eave}L${CR_W / 2} ${top}L${CR_W} ${eave}V${CR_H}z"/><path class="cr-shine" d="M0 ${CR_H}V${eave}L${CR_W / 2} ${top}V${CR_H}z"/></svg>`;
};
const crystals = (gems: string[], slots: number) => `<span class="ch-cr">${Array.from({ length: slots }, (_, i) => gems[i] || '<i class="gone"></i>').join('')}</span>`;
const lvWord = (word: string, options: Opt[] = []) => `<b class="ch-val"><span>${esc(word)}</span>${[...LV_WORDS, ...options.map(short)].map((w) => `<span aria-hidden="true">${esc(w)}</span>`).join('')}</b>`;
export const optFor = (options: Opt[], want: string) => want && (options.find((o) => o.value === want) || options.find((o) => `${o.value} ${o.name}`.toLowerCase().includes(want.toLowerCase())));

const TONE: Record<string, string> = { acceptEdits: 'accent', 'accept-edits': 'accent', plan: 'ok', sandbox: 'ok', auto: 'accent', bypassPermissions: 'danger', 'skip-permissions': 'danger', force: 'danger', autopilot: 'danger', 'allow-all': 'danger', 'always-approve': 'danger', 'read-only': 'ok', ask: 'accent', 'approve-for-me': 'accent', 'full-access': 'danger' };
const DELIBERATE = new Set(['bypassPermissions', 'skip-permissions', 'sandbox', 'force', 'autopilot', 'allow-all', 'always-approve', 'full-access']);
const SHORT: Record<string, string> = { acceptEdits: 'Edit auto', bypassPermissions: 'Bypass', 'skip-permissions': 'Skip permissions', sandbox: 'Sandbox', 'allow-all': 'Allow all', 'always-approve': 'Always approve', ...Object.fromEntries(AGENTS.map((a) => [a.id, a.word])) };
const MODE_TEXT: Record<string, Partial<Opt>> = {
  default: { description: 'Asks before every change' },
  acceptEdits: { name: 'Edit automatically', description: 'Edits freely, asks before commands' },
  plan: { description: 'Reads and plans, changes nothing' },
  auto: { description: 'Edits and runs; a check stops risks' },
  bypassPermissions: { description: 'Edits and runs anything, no checks' },
};
const modeHint = () => (bound('modeKey') ? `${show(bound('modeKey'))} steps it, shift ${show(bound('modeKey'))} back` : 'pick a key for it in settings');
const MODE_SAY: Record<string, string> = {
  'claude:default': 'The agent asks you before every change it makes.',
  'claude:acceptEdits': 'The agent edits files without asking, and asks before it runs a command.',
  'claude:plan': 'The agent reads and plans, and changes nothing.',
  'claude:auto': 'The agent edits files and runs commands, and a check stops anything risky.',
  'claude:bypassPermissions': 'The agent edits files and runs anything, with no checks.',
  'antigravity:default': 'The agent asks you before it edits a file or runs a command.',
  'antigravity:sandbox': 'Terminal commands run inside a restricted sandbox.',
  'codex:read-only': 'Codex reads files and asks you before any change.',
  'codex:ask': 'Codex edits inside the project and asks you before it works outside it or goes online.',
  'codex:approve-for-me': 'Codex edits inside the project, and a Codex reviewer approves or stops risky steps instead of asking you.',
  'codex:full-access': 'Codex edits files and runs anything, anywhere, with no checks.',
  'grok:default': 'The agent asks you before editing files or running non-read-only commands.',
  'grok:auto': 'A classifier approves safe tool calls and asks you before risky ones.',
  'grok:always-approve': "Grok's --always-approve (--yolo): approves every tool call without asking. Your deny rules and hooks still apply. Use it only where a mistake can be undone.",
};
const LV_SAY: Record<string, string> = { low: 'the quickest answers, with the least thinking', medium: 'a balance of speed and thinking', high: 'more thinking, for harder problems', xhigh: 'even more thinking, for the hardest problems', max: 'the most thinking this model can do, and the slowest answers' };
const sentence = (x: string | undefined) => (x ? upFirst(x.trim()).replace(/([^.!?])$/, '$1.') : '');
const lvTip = (o: Opt) => `${o.name}\nSets the effort to ${o.name}${LV_SAY[o.value] ? ': ' + LV_SAY[o.value] : ''}.`;
const modelAdvice = (agent: string) => {
  const a = show(bound(`model.${agent}.1`)), b = show(bound(`model.${agent}.5`));
  return a && b ? `${upFirst(a)} to ${b} switch to the models you set for this agent in Settings.` : '';
};
export const agentShort = (agent: string) => SHORT[agent] || 'the agent';
const short = (o: Opt) => SHORT[o.value] || String(o.name).replace(/\s*\(([^)]*)\)/g, (_, x) => (/context/i.test(x) ? ' ' + x.replace(/\s*context\s*/i, '') : ''));

function chipTip(p: Picker, cur: Opt | undefined, agent: string): { text: string; keys?: string; set?: string } {
  const name = cur?.name || p.value || '…';
  if (p.category === 'model') {
    const advice = modelAdvice(agent);
    return { text: `Model: ${name}\nThe model this chat answers with. Click to pick another, or scroll over it to step through the list.${advice ? '\n\n' + advice : ''}`, keys: 'modelPrevKey:previous model;modelNextKey:next model', set: 'keys/models' };
  }
  if (p.kind === 'level') return { text: `${p.name}: ${name}\nHow much the model thinks before it answers. Click a mark to set it, or scroll over it to step.\n\nMore effort takes longer and uses more of your limit.` };
  if (p.category === 'mode') {
    const say = MODE_SAY[`${agent}:${p.value}`] || sentence(cur?.description);
    return { text: `Mode: ${name}\n${say ? say + ' ' : ''}Click to pick another mode.`, keys: `modeKey:next mode${bound('modeKey') ? `;=shift+${bound('modeKey')}:previous mode` : ''}` };
  }
  const say = sentence(cur?.description);
  return { text: `${p.name}: ${name}\n${say ? say + ' ' : ''}Click to pick another, or scroll over it to step through the list.` };
}
const MODEL_DESCS: [RegExp, string][] = [
  [/nano-banana/i, 'Generates or edits images inline'],
  [/orchestrator/i, 'Multi-step planning & delegation'],
  [/\bneon\b/i, 'Flagship reasoning & coding'],
  [/\bcarbon\b/i, 'Balanced speed & depth'],
  [/\bhelium\b/i, 'Fast everyday coding'],
  [/\bhydrogen\b/i, 'Lightest & quickest answers'],
  [/\bopus\b/i, 'Deep architecture & complex edits'],
  [/\bsonnet\b/i, 'Fast, sharp everyday coding'],
  [/\bhaiku\b/i, 'Lightest & quickest answers'],
  [/\b(mini|terra)\b/i, 'Fast, lightweight coding'],
  [/\b(codex|gpt-5|luna)\b/i, 'Flagship coding & reasoning'],
  [/^(default|auto)$/i, 'Recommended default model'],
];
function modelDesc(o: Opt): string | undefined {
  if (o.description) return o.description;
  const hay = `${o.value} ${o.name}`;
  return MODEL_DESCS.find(([re]) => re.test(hay))?.[1];
}
export function shapePicker(p: Picker, agent: string) {
  if (p.category === 'mode' && agent === 'claude') p.options = p.options.map((o) => ({ ...o, ...MODE_TEXT[o.value] }));
  if (p.category === 'model') p.options = p.options.map((o) => (o.description ? o : { ...o, ...(modelDesc(o) ? { description: modelDesc(o) } : {}) }));
  p.at = p.options.findIndex((o) => o.value === p.value);
  p.kind = p.category === 'thought_level' ? 'level' : p.options.length === 2 && p.options.every((o) => o.value === 'on' || o.value === 'off') ? 'toggle' : 'list';
  return p;
}
export function chipHtml(p: Picker, agent: string, open?: string) {
  const slots = LV_SLOTS[agent];
  const cur = p.options[p.at!], name = esc(cur?.name || p.value || '…'), key = esc(p.key);
  const spanOpts = p.value === 'nano-banana-3' ? p.options : p.options.filter((o) => o.value !== 'nano-banana-3');
  const val = `<b class="ch-val"><span>${esc(cur ? short(cur) : p.value || '…')}</span>${spanOpts.map((o) => `<span aria-hidden="true">${esc(short(o))}</span>`).join('')}</b>`;
  if (p.kind === 'toggle') {
    const on = p.value === 'on';
    return `<button type="button" class="ch-chip ch-tg ${on ? 'on' : ''}" data-pick="${key}" data-name="${esc(p.name)}" data-key="${key}" aria-pressed="${on}" aria-label="${esc(p.name)}" title="${esc(`${p.name}: ${on ? 'on' : 'off'}\n${sentence(p.description) ? sentence(p.description) + ' ' : ''}Click to turn it ${on ? 'off' : 'on'}.`)}">${icon(p.key)}</button>`;
  }
  const t = chipTip(p, cur, agent);
  const attrs = `type="button" data-pick="${key}" data-name="${esc(p.name)}" aria-haspopup="listbox" aria-expanded="${open === p.key}" title="${esc(t.text)}"${t.keys ? ` data-tip-keys="${esc(t.keys)}"` : ''}${t.set ? ` data-tip-set="${t.set}"` : ''}`;
  if (p.kind === 'level') {
    const levels = p.options.filter((o) => o.value !== 'default');
    const lit = levels.findIndex((o) => o.value === p.value);
    const gems = levels.slice(0, slots).map((o, i) => `<i data-lv="${esc(o.value)}" class="${i <= lit ? 'on' : ''}${i === lit ? ' at' : ''}" title="${esc(lvTip(o))}">${crystal(i, slots)}</i>`);
    return `<button class="ch-chip ch-lv" ${attrs} aria-label="${esc(p.name)}: ${name}">${crystals(gems, slots)}${lvWord(cur ? short(cur) : p.value || '…', p.options)}</button>`;
  }
  const tone = p.category === 'mode' && TONE[p.value];
  const ic = p.category === 'aspect_ratio' ? '' : icon(p.category === 'mode' ? p.value : p.category === 'model' ? (p.value === 'nano-banana-3' ? 'image' : 'model') : p.key);
  const minor = p.category !== 'mode' && p.category !== 'model' && p.category !== 'aspect_ratio';
  return `<button class="ch-chip${minor ? ' ch-minor' : ''}${p.category === 'model' ? ' ch-pill' : ''}" ${attrs} ${tone ? `data-tone="${tone}"` : ''}>${ic}${val}</button>`;
}
export function shrinkHtml(on: boolean) {
  const tip = `Improved Handoff: ${on ? 'on' : 'off'}
Before changing model or continuing with another agent, summarizes a long chat on the current one so the next starts light. Click to turn it ${on ? 'off' : 'on'}.

A short chat, or one quiet for over an hour, skips the summary.`;
  return `<button type="button" class="ch-chip ch-tg${on ? ' on' : ''}" data-ch="shrink" aria-pressed="${on}" aria-label="Improved Handoff" title="${esc(tip)}">${icon('shrink')}</button>`;
}


export function createPickers(form: HTMLElement, { agent: first, input, switches, onSwitch, live, busy, shrink, onShrink }: PickerOpts) {
  const $ = <T extends HTMLElement = HTMLElement>(s: string) => form.querySelector<T>(s);
  const popEl = $('.ch-pop')!;
  let agent = first, slots = LV_SLOTS[agent];
  const pending = new Map<string, any>(), timers = new Map<string, number>();
  let pop: { key: string; options: Opt[] } | null = null;
  const waiters = new Set<{ check: () => void; cancel: () => void }>();
  function waitEcho(key: string, value: string, ms = 3000) {
    let cancel = () => {};
    const p = new Promise<void>((done) => {
      const w = {
        check: () => switches().some((x) => x.key === key && x.value === value) && cancel(),
        cancel: () => {},
      };
      cancel = w.cancel = () => {
        waiters.delete(w);
        clearTimeout(t);
        done();
      };
      const t = setTimeout(cancel, ms);
      waiters.add(w);
    });
    return { p, cancel };
  }
  const notifyWaiters = () => {
    for (const w of [...waiters]) w.check();
  };
  const cancelWaiters = () => {
    for (const w of [...waiters]) w.cancel();
  };

  function pickers() {
    const list = switches();
    for (const p of list) {
      if (pending.has(p.key)) p.value = pending.get(p.key);
      shapePicker(p, agent);
    }
    return list;
  }
  const pickerOf = (key: string) => pickers().find((p) => p.key === key);

  const chip = (p: Picker) => chipHtml(p, agent, pop?.key);
  function shrinkChip() {
    const on = shrink?.();
    return on == null || !pref('chat:shrinkRow') ? '' : shrinkHtml(on);
  }
  function renderOpts(roll: { key: string; dir: number } | null = null) {
    const box = $('.ch-opts')!, modeBox = $('.ch-mode')!;
    const act = $('.ch-row')!.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    const had = act?.dataset.pick, hadShrink = act?.dataset.ch === 'shrink';
    const list = pickers();
    const rest = list.filter((p) => p.category !== 'mode');
    let html = rest.map(chip);
    const m = rest.findIndex((p) => p.category === 'model');
    if (m >= 0 && !rest.some((p) => p.kind === 'level' || p.category === 'aspect_ratio') && seenModels(agent).effort.length) html.splice(m + 1, 0, `<span class="ch-chip ch-lv off" title="Effort: None\nThis model has no effort levels.">${crystals([], slots)}${lvWord('none')}</span>`);
    box.innerHTML = html.join('') + shrinkChip();
    modeBox.innerHTML = list.filter((p) => p.category === 'mode').map(chip).join('');
    $('.ch-box')!.toggleAttribute('data-ultra', list.some((p) => p.key === 'ultracode' && p.value === 'on'));
    const at = (key: string) => $('.ch-row')!.querySelector<HTMLElement>(`[data-pick="${CSS.escape(key)}"]`);
    if (had) at(had)?.focus();
    else if (hadShrink) box.querySelector<HTMLElement>('[data-ch="shrink"]')?.focus();
    if (roll) at(roll.key)?.querySelector('b')?.classList.add(roll.dir > 0 ? 'roll-down' : 'roll-up');
    syncPop();
  }

  function setOpt(key: string, value: any, wait = 0, dir = 0) {
    if (!live()) return;
    pending.set(key, value);
    renderOpts(dir ? { key, dir } : null);
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => commit(key), wait));
  }
  async function commit(key: string) {
    timers.delete(key);
    const value = pending.get(key);
    if (value === undefined) return;
    try {
      if (!(await onSwitch(key, value))) return;
    } catch (e) {
      showErr(e);
      if (pending.get(key) === value) pending.delete(key);
      return renderOpts();
    }
    if (pending.get(key) === value) pending.delete(key);
    renderOpts();
  }
  function stepOpt(key: string, by: number, wrap = false) {
    const p = pickerOf(key);
    if (!p || p.kind === 'toggle') return;
    const ok = p.options.filter((o) => !DELIBERATE.has(o.value) || o.value === p.value);
    let i = ok.findIndex((o) => o.value === p.value) + by;
    if (wrap) i = (i + ok.length) % ok.length;
    else if (i < 0 || i >= ok.length) return;
    setOpt(key, ok[i].value, 400, by);
  }

  function takeKey(e: KeyboardEvent) {
    const n = modelSlot(e, agent);
    if (n) useKey(n);
    return n;
  }

  async function useKey(n: number) {
    if (!live()) return;
    const want = modelKeys(agent)[n - 1], said: string[] = [];
    for (const [cat, part] of [['model', 'model'], ['thought_level', 'effort']] as const) {
      if (!want[part]) continue;
      const p = pickers().find((x) => x.category === cat), o = p && optFor(p.options, want[part]);
      if (!o) {
        said.push(`no ${want[part]} here`);
        continue;
      }
      said.push(o.name);
      if (o.value === p!.value) continue;
      clearTimeout(timers.get(p!.key));
      pending.set(p!.key, o.value);
      renderOpts();
      const echo = cat === 'model' ? waitEcho(p!.key, o.value) : null;
      await commit(p!.key);
      await echo?.p;
    }
    const k = show(bound(`model.${agent}.${n}`)) || `key ${n}`;
    setSave(said.length ? `${k}: ${said.join(', ')}` : `${k} sets nothing: pick its model in settings`);
  }

  function fillPop(p: Picker) {
    const isModel = p.category === 'model';
    const hasDesc = p.options.some((o) => o.description);
    const showDesc = !isModel || store.get('picker:desc', true);
    const headRight = isModel && hasDesc
      ? `<button type="button" class="cpp-desc" data-cpp-desc aria-pressed="${showDesc}" title="${showDesc ? 'Hide model descriptions' : 'Show model descriptions'}">${icon('info')}<span>${showDesc ? 'Hide' : 'Details'}</span></button>`
      : `<span>${p.category === 'mode' ? esc(modeHint()) : 'or scroll'}</span>`;
    let lastGroup = '';
    popEl.innerHTML =
      `<div class="cpp-head"><b>${esc(p.name)}</b>${headRight}</div>` +
      p.options
        .map((o, i) => {
          const tone = p.category === 'mode' && TONE[o.value];
          const inline = (isModel ? showDesc : INLINE_ABOUT.includes(p.category || '')) && !!o.description;
          const tip = !inline && o.description ? ` title="${esc(`${o.name}\n${firstLine(o.description)}`)}"` : '';
          const lead = p.category === 'mode' ? icon(o.value) : o.value === 'nano-banana-3' ? icon('image') : '';
          let sep = '';
          if (o.group && o.group !== lastGroup) {
            sep = `<div class="cpp-sep"></div><div class="cpp-sub">${esc(o.group)}</div>`;
            lastGroup = o.group;
          }
          return `${sep}<button type="button" role="option" class="cpo" data-i="${i}" aria-selected="${i === p.at}" ${tone ? `data-tone="${tone}"` : ''}${tip}>${lead}<span class="cpo-t"><b>${esc(o.name)}</b>${inline ? `<span>${esc(o.description!)}</span>` : ''}</span>${i === p.at ? icon('check', 'tick') : ''}</button>`;
        })
        .join('');
  }
  function openPop(b: HTMLElement) {
    const key = b.dataset.pick!;
    if (pop?.key === key) return closePop();
    const p = pickerOf(key);
    if (!p) return;
    pop = { key, options: p.options };
    popEl.setAttribute('aria-label', p.name);
    fillPop(p);
    popEl.hidden = false;
    const at = () => $(`.ch-row [data-pick="${CSS.escape(key)}"]`) || b;
    const spot = () => {
      const c = at(), x = $('.ch-box')!;
      if (!c.checkVisibility() || !x.checkVisibility() || !c.getClientRects().length || !x.getClientRects().length) return null;
      const r = c.getBoundingClientRect(), B = x.getBoundingClientRect();
      return new DOMRect(r.left, B.top, r.width, B.height);
    };
    lift(popEl, spot, { side: 'up', keep: () => $('.ch-box'), away: () => closePop(false) });
    b.setAttribute('aria-expanded', 'true');
    (popEl.querySelector<HTMLElement>('[aria-selected="true"]') || popEl.querySelector<HTMLElement>('.cpo'))?.focus();
    offPop();
    offPop = onOutside([popEl, $('.ch-row')], () => closePop(false));
  }
  function syncPop() {
    if (!pop) return;
    const p = pickerOf(pop.key);
    if (!p) return closePop(false);
    const items = [...popEl.querySelectorAll<HTMLElement>('.cpo')];
    const inPop = popEl.contains(document.activeElement);
    items.forEach((btn, i) => {
      const on = pop!.options[i]?.value === p.value;
      btn.setAttribute('aria-selected', String(on));
      const tick = btn.querySelector('.tick');
      if (on && !tick) btn.insertAdjacentHTML('beforeend', icon('check', 'tick'));
      else if (!on && tick) tick.remove();
      if (on) {
        btn.scrollIntoView({ block: 'nearest' });
        if (inPop) btn.focus();
      }
    });
  }
  function closePop(refocus = true) {
    if (!pop) return;
    pop = null;
    land(popEl);
    popEl.hidden = true;
    $('.ch-row [aria-expanded="true"]')?.setAttribute('aria-expanded', 'false');
    offPop();
    if (refocus) input.focus();
  }
  let offPop = () => {};
  REDRAW.set(form, () => renderOpts());
  let wheelSum = 0, wheelIdle = 0;
  function onWheel(e: WheelEvent, key: string, target: HTMLElement) {
    e.preventDefault();
    clearTimeout(wheelIdle);
    wheelIdle = setTimeout(() => (wheelSum = 0), 250);
    wheelSum += e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    if (Math.abs(wheelSum) < 50) return;
    const by = Math.sign(wheelSum);
    wheelSum = 0;
    if (busy()) return refuse(target, { title: "Can't change it with the wheel while it answers", line: 'Click it instead' });
    stepOpt(key, by);
  }
  $('.ch-row')!.addEventListener(
    'wheel',
    (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pick]');
      if (!b || b.classList.contains('ch-tg')) return;
      onWheel(e, b.dataset.pick!, b);
    },
    { passive: false },
  );
  popEl.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-cpp-desc]');
    if (!btn || !pop) return;
    e.stopPropagation();
    store.set('picker:desc', !store.get('picker:desc', true));
    const p = pickerOf(pop.key);
    if (p) fillPop(p);
  });
  popEl.addEventListener(
    'wheel',
    (e) => {
      if (!pop) return;
      onWheel(e, pop.key, popEl);
    },
    { passive: false },
  );
  $('.ch-row')!.addEventListener('keydown', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pick]');
    const by = ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>)[e.key];
    if (!b || !by || b.classList.contains('ch-tg')) return;
    e.preventDefault();
    stepOpt(b.dataset.pick!, by);
  });
  popEl.addEventListener('keydown', (e) => {
    const items = [...popEl.querySelectorAll<HTMLElement>('.cpo')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => items[(i + items.length) % items.length]?.focus();
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(items.length - 1);
    else if (e.key === 'Escape' || e.key === 'Tab') closePop();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  form.parentElement!.addEventListener('keydown', (e) => {
    if (!takeKey(e)) return;
    e.preventDefault();
    e.stopPropagation();
  });
  function click(b: HTMLElement, e: MouseEvent) {
    const d = b.dataset;
    if (d.ch === 'shrink') {
      b.focus();
      onShrink?.(b.getAttribute('aria-pressed') !== 'true');
      return renderOpts();
    }
    if (d.pick) {
      const p = pickerOf(d.pick), lv = (e.target as HTMLElement).closest<HTMLElement>('[data-lv]');
      if (!p) return;
      if (p.kind === 'toggle') return setOpt(p.key, p.value === 'on' ? 'off' : 'on');
      if (lv) return setOpt(p.key, lv.dataset.lv);
      return openPop(b);
    }
    if (d.i != null && pop && popEl.contains(b)) {
      setOpt(pop.key, pop.options[+d.i].value);
      return closePop();
    }
  }
  function step(cat: string, by: number) {
    const m = pickers().find((p) => p.category === cat);
    if (m) stepOpt(m.key, by, true);
  }
  return {
    takeKey,
    click,
    step,
    closePop,
    agent: () => agent,
    render() {
      notifyWaiters();
      renderOpts();
    },
    agentIs(next: string) {
      if (next === agent) return false;
      agent = next;
      slots = LV_SLOTS[agent];
      notifyWaiters();
      renderOpts();
      return true;
    },
    flush() {
      return Promise.all([...pending.keys()].map((key) => {
        clearTimeout(timers.get(key));
        return commit(key);
      }));
    },
    reset() {
      timers.forEach(clearTimeout);
      timers.clear();
      pending.clear();
      cancelWaiters();
      closePop(false);
      renderOpts();
    },
    stop() {
      cancelWaiters();
      closePop(false);
      timers.forEach(clearTimeout);
    },
  };
}
