import { tell } from '../base/notify.ts';
import { isOff, keyed, PLACES, pref, PREFS, setAt, setOff, setPref } from '../base/prefs.ts';
import { setSave } from '../base/util.ts';
import { esc } from '../base/text.ts';
import { andList } from '../base/words.ts';

export type At = { place: string; key: string; id?: string; on?: () => boolean; tip?: () => string; set?: (v: boolean) => void; def?: boolean; fix?: boolean; why?: string };
export type Choice = [string, string, string, string?];
export type Pick = { get: () => string; set: (v: string) => void; def: string; choices: () => Choice[]; reset: string };
type Own = { label: string; desc?: string; find?: string };
type Btn = { label: string; tip?: string; run: (el: HTMLElement) => void };
type Told = { title: string; line?: string };
export type Item = {
  id: string; name: string; sub?: string; look?: string;
  on?: boolean; set?: (v: boolean) => void; lock?: string;
  pick?: { get: () => string; set: (v: string) => void; choices: () => Choice[] };
  field?: { get: () => string; set: (v: string) => Told | void; label?: string; ph?: string };
  btn?: Btn; remove?: Btn; grip?: boolean;
};
export type Row = { id: string; key: string; at: At[]; name?: string; linked?: boolean; choice?: boolean; blocked?: () => string; pick?: Pick; prep?: string; tail?: string; note?: () => string; keep?: boolean; adv?: boolean; own?: Own; state?: () => string; alt?: () => string; ctl?: () => string; sw?: 'onoff' | 'none'; plain?: boolean; reset?: () => void; changed?: () => boolean; noReset?: boolean; noPic?: boolean; wide?: boolean; value?: () => string; btn?: Btn; list?: () => Item[]; add?: Btn; move?: (id: string, to: number) => void };
export type Kit = { rsBtn: (tok: string, on: boolean) => string; redraw: () => void };
type StdKit = Kit & { fold: (key: string, rows: string) => { cls: string; more: string } };
type Part = {
  rows: () => Row[];
  example: (a: At) => string;
  extra?: (a: At) => string;
  home: string;
};

const PARTS: Part[] = [];
let selectedRow = '';
let lit = '';
let kit: StdKit | null = null;
export const addPart = (p: Part) => (PARTS.push(p), p);
export const selectRow = (id: string) => { selectedRow = id; };

const fixed = (a: At) => !!a.fix || (!a.id && !!PREFS[a.key]?.fixed);
export const isOn = (a: At) => (a.on ? a.on() : fixed(a) || (a.id ? !isOff(a.key, a.id) : !!pref(a.key, a.place)));
const setOn = (a: At, v: boolean) => (a.set ? (a.set(v), kit?.redraw()) : a.id ? setOff(a.key, a.id, !v) : setAt(a.key, a.place, v));
const defOf = (a: At) => a.def ?? (a.id ? !PREFS[a.key].def.includes(a.id) : PREFS[a.key].def);
const ownWords = (o: Own) => ({ label: o.label, on: '', off: '', fixed: '', desc: o.desc || '', offWhen: undefined, blocked: undefined });
const tokOf = (a: At) => `${a.key}|${a.place}${a.id ? '|' + a.id : ''}`;
const atOfTok = (t: string): At => {
  const [key, place, id] = t.split('|');
  return id ? { key, place, id } : { key, place };
};

export function wordsOf(key: string, id?: string, name?: string) {
  const e = PREFS[key];
  if (!id) return { label: String(e.label || ''), on: keyed(e.on || ''), off: keyed(e.off || ''), fixed: '', desc: keyed(e.desc || ''), offWhen: e.offWhen, blocked: e.blocked };
  const w = e.each?.[id];
  return { label: w?.label || name || id, on: keyed(w?.on || e.on || ''), off: keyed(w?.off || e.off || ''), fixed: keyed(w?.fixed || ''), desc: keyed(e.tips?.[id] || ''), offWhen: w?.offWhen, blocked: w?.blocked };
}
const wordsAt = (a: At, r?: Row) => {
  const o = (r || (PREFS[a.key] ? undefined : rowOfAt(tokOf(a))))?.own;
  return o ? ownWords(o) : wordsOf(a.key, a.id, r?.name);
};

export const tipOf = (a: At, all = false, r?: Row) => a.tip ? a.tip() : `${wordsAt(a, r).label}: ${fixed(a) ? "always shown\nThis one can't be hidden." : all || rowOfAt(tokOf(a))?.linked ? (isOn(a) ? 'shown\nClick to hide it in every place.' : 'hidden\nClick to show it in every place.') : isOn(a) ? `shown ${prepOf(a)} ${PLACES[a.place][0]}\nClick to hide it there.` : `hidden ${prepOf(a)} ${PLACES[a.place][0]}\nClick to show it there.`}`;
export function mark(html: string, ats: At[], sel: (a: At) => string, ring: At | null = null, all = false) {
  const t = document.createElement('template');
  t.innerHTML = html;
  for (const a of ats) {
    const el = t.content.querySelector<HTMLElement>(sel(a));
    if (!el) continue;
    el.dataset.hrAt = tokOf(a);
    el.classList.add('hr-keep');
    el.classList.toggle('hr-off', !isOn(a));
    el.classList.toggle('hr-ring', !!ring && tokOf(ring) === tokOf(a));
    el.hidden = false;
    el.title = tipOf(a, all);
    el.removeAttribute('data-tip');
  }
  for (const b of t.content.querySelectorAll<HTMLElement>('button:not([data-hr-at]), [tabindex="0"]:not([data-hr-at])')) b.tabIndex = -1;
  return t.innerHTML;
}
export function markAll(html: string, ats: At[], sel: (a: At) => string, ring: At) {
  const t = document.createElement('template');
  t.innerHTML = mark(html, ats, sel, ring);
  for (const a of ats) {
    const first = t.content.querySelector<HTMLElement>(`[data-hr-at="${CSS.escape(tokOf(a))}"]`);
    if (!first) continue;
    for (const el of t.content.querySelectorAll<HTMLElement>(sel(a))) {
      if (el === first) continue;
      el.dataset.hrAt = first.dataset.hrAt;
      el.classList.add('hr-keep');
      el.classList.toggle('hr-off', !isOn(a));
      el.classList.toggle('hr-ring', first.classList.contains('hr-ring'));
      el.title = first.title;
    }
  }
  return t.innerHTML;
}
export const pic = (html: string, place: string, cls = '') => `<div class="hr-pic${cls}" data-place="${place}">${html}</div>`;

const prepOf = (a: At) => rowOfAt(tokOf(a))?.prep || 'in';
const partOf = (r: Row) => PARTS.find((p) => p.rows().some((x) => x.id === r.id))!;
const choicesOf = (key: string) => (PREFS[key].choices || []) as [string, string, string][];
const segOf = (cur: string | null, attr: (v: string) => string, tip: (t: string) => string, key: string) =>
  `<span class="seg hr-seg${cur == null ? ' mix' : ''}">${choicesOf(key).map(([v, label, t]) => `<button class="chip${cur === v ? ' on' : ''}" ${attr(v)} aria-pressed="${cur === v}" title="${esc(`${label}\n${tip(t)}`)}">${esc(label)}</button>`).join('')}</span>`;
const placeSeg = (a: At) => `<div class="hr-pseg">${segOf(pref(a.key), (v) => `data-hr-ch="${esc(`${a.key}|${a.place}|${v}`)}"`, (t) => t, a.key)}<span>sets ${esc(PLACES[a.place][0])} only</span></div>`;
const placeSwitch = (a: At, label: string) => {
  const on = isOn(a);
  return `<div class="rail-place"><span>${esc(label)}</span><button class="set-sw${on ? ' on' : ''}" role="switch" aria-checked="${on}" data-hr-place="${esc(tokOf(a))}" aria-label="${esc(label)}"><span class="sw-o">Hidden</span><span class="sw-i">Shown</span></button></div>`;
};
function examples(r: Row, p: Part) {
  const many = !r.linked && !r.choice && !r.pick && r.at.filter((x) => !fixed(x)).length > 1;
  return r.at.map((a) => {
    const [, title, how] = PLACES[a.place];
    const ctl = r.choice ? placeSeg(a) : many && !fixed(a) ? placeSwitch(a, title) : '';
    const extra = p.extra?.(a) || '';
    return `<figure class="rail-fig"><figcaption><b>${esc(title)}</b> ${esc(keyed(how))}${extra}</figcaption>${ctl}<div class="rail-pic-ro">${p.example(a)}</div></figure>`;
  }).join('');
}
const names = (as: At[]) => andList(as.map((a) => PLACES[a.place][0]));
const pickOf = (a: At) => choicesOf(a.key).find(([v]) => v === pref(a.key)) || ['', '', ''];
const same = (r: Row) => r.at.every((a) => pref(a.key) === pref(r.at[0].key));
function choiceState(r: Row) {
  if (same(r)) {
    const [, label, tip] = pickOf(r.at[0]);
    return `${esc(label)}${r.at.length === 2 ? ' in both lists' : r.at.length > 2 ? ' everywhere' : ''}. ${esc(tip)}`;
  }
  return r.at.map((a) => `${esc(pickOf(a)[1])} in ${esc(PLACES[a.place][0])}.`).join(' ');
}
const pickNow = (p: Pick) => p.choices().find(([v]) => v === p.get()) || ['', '', ''];
const pickState = (p: Pick) => (p.get() === 'hid' ? `<span class="h">${esc(pickNow(p)[2])}</span>` : esc(pickNow(p)[2]));
const noteOf = (r: Row) => {
  const n = r.note?.();
  return n ? ` <span class="q">${esc(n)}</span>` : '';
};
function stateOf(r: Row) {
  return (r.state ? esc(r.state()) : stateWords(r)) + noteOf(r);
}
function stateWords(r: Row) {
  const w = wordsAt(r.at[0], r), on = r.at.filter(isOn), off = r.at.filter((a) => !isOn(a));
  if (r.choice) return choiceState(r);
  if (r.pick) return pickState(r.pick);
  if (r.at.every(fixed)) return esc(w.fixed || "Always shown. It can't be hidden.");
  const why = r.blocked?.();
  if (why) return `<span class="h">${esc(why)}</span>`;
  if (w.blocked && pref(w.blocked[0])) return `<span class="h">${esc(w.blocked[1])}</span>`;
  if (!off.length) return esc(w.on);
  if (!on.length) return `<span class="h">${esc(w.offWhen && !pref(w.offWhen[0]) ? w.offWhen[1] : w.off)}</span>`;
  const p = r.prep || 'in';
  return `Shown ${p} ${esc(names(on))}. <span class="h">Hidden ${p} ${esc(names(off))}.${r.tail ? ' ' + esc(r.tail) : ''}</span>`;
}
function resetTok(r: Row) {
  if (r.reset) return `s:${r.id}`;
  if (r.pick) return r.pick.reset;
  const ats = r.at.filter((a) => !fixed(a));
  if (ats.some((a) => a.set)) return `s:${r.id}`;
  if (ats[0]?.id) return ats.map((a) => `i:${a.key}|${a.id}`).join(' ');
  return [...new Set(ats.map((a) => a.key))].map((k) => {
    const mine = r.at.filter((a) => a.key === k).map((a) => a.place), all = PREFS[k].places;
    return !all || all.every((p) => mine.includes(p)) ? `p:${k}` : `a:${k}|${mine.join(',')}`;
  }).join(' ');
}
const changed = (r: Row) => (r.changed ? r.changed() : r.pick ? r.pick.get() !== r.pick.def : r.choice ? r.at.some((a) => pref(a.key) !== PREFS[a.key].def) : r.at.some((a) => !fixed(a) && isOn(a) !== defOf(a)));
export const resetRow = (id: string) => {
  const r = rowById(id);
  if (r?.reset) return r.reset();
  r?.at.forEach((a) => a.set?.(defOf(a)));
};
export const ownChanged = () => allRows().filter((r) => r.reset && changed(r)).map((r) => `s:${r.id}`);
export const resetItem = (tok: string) => {
  const [k, id] = tok.split('|');
  setOff(k, id, PREFS[k].def.includes(id));
};

const wordsOfChoices = (cs: Choice[]) => cs.flatMap(([, label, t]) => [label, t]);
const findOf = (r: Row, w: ReturnType<typeof wordsOf>) => [r.own ? [w.desc, r.own.find] : [w.desc, ...(r.pick ? wordsOfChoices(r.pick.choices()) : [w.on, w.off, w.blocked?.[1], w.offWhen?.[1], ...choicesOf(r.at[0].key).flat()])], ...(r.list?.() || []).map((it) => `${it.name} ${it.sub || ''}`)].flat().filter(Boolean).join(' ');
const chipsOf = (cs: Choice[], cur: string, attr: (v: string) => string) => `<span class="seg hr-seg">${cs.map(([v, label, t, ic]) => `<button class="chip${cur === v ? ' on' : ''}" ${attr(v)} aria-pressed="${cur === v}" title="${esc(`${label}
${t}`)}">${ic ? `<span class="hr-cic" aria-hidden="true">${ic}</span>` : ''}${esc(label)}</button>`).join('')}</span>`;
const pickSeg = (r: Row, p: Pick) => chipsOf(p.choices(), p.get(), (v) => `data-hr-pk="${esc(`${r.id}|${v}`)}"`);
const btnHtml = (b: Btn, attr: string, cls = 'chip') => `<button class="${cls}" ${attr}${b.tip ? ` title="${esc(b.tip)}"` : ''}>${esc(b.label)}</button>`;
export function draftFields(sel: string, keyOf: (f: HTMLInputElement) => string) {
  const d: Record<string, string> = {};
  const mine = (t: EventTarget | null) => ((t as Element | null)?.matches?.(sel) ? (t as HTMLInputElement) : null);
  return {
    typed: (k: string, now: string) => {
      const f = mine(document.activeElement);
      return f && keyOf(f) === k && d[k] != null ? d[k] : now;
    },
    keep: (k: string, v: string) => void (d[k] = v),
    drop: (k: string) => void delete d[k],
    listen(root: Document | HTMLElement, apply: (f: HTMLInputElement) => unknown) {
      document.addEventListener('focusin', (e: FocusEvent) => {
        const f = mine(e.target), k = f && keyOf(f);
        for (const x of Object.keys(d)) if (x !== k) delete d[x];
      });
      root.addEventListener('input', (e: Event) => {
        const f = mine(e.target);
        if (f) d[keyOf(f)] = f.value;
      });
      root.addEventListener('keydown', (e: Event) => {
        const f = mine(e.target);
        if (!f || (e as KeyboardEvent).key !== 'Enter') return;
        e.preventDefault();
        apply(f);
      });
    },
  };
}
const drafts = draftFields('[data-hr-lin]', (f) => f.dataset.hrLin!);
const fieldNow = drafts.typed;
function itemHtml(r: Row, it: Item) {
  const tok = esc(`${r.id}|${it.id}`), raw = `${r.id}|${it.id}`;
  const pick = it.pick ? chipsOf(it.pick.choices(), it.pick.get(), (v) => `data-hr-lpk="${tok}" data-v="${esc(v)}"`) : '';
  const field = it.field ? `<input class="hr-in" data-hr-lin="${tok}" value="${esc(fieldNow(raw, it.field.get()))}" aria-label="${esc(it.field.label || it.name)}"${it.field.ph ? ` placeholder="${esc(it.field.ph)}"` : ''}>` : '';
  const btn = it.btn ? btnHtml(it.btn, `data-hr-lb="${tok}"`) : '';
  const sw = it.set ? `<button class="set-sw${it.on ? ' on' : ''}" role="switch" aria-checked="${!!it.on}" data-hr-lsw="${tok}" aria-label="${esc(it.name)}"${it.lock ? ` aria-disabled="true" title="${esc(it.lock)}"` : ''}><span class="sw-o">Off</span><span class="sw-i">On</span></button>` : '';
  const rm = it.remove ? `<button class="hr-lx" data-hr-lx="${tok}" title="${esc(it.remove.tip || it.remove.label)}" aria-label="${esc(it.remove.label)}">×</button>` : '';
  return `<div class="hr-li${it.set && !it.on ? ' off' : ''}" data-hr-li="${tok}"${it.grip && r.move ? ' draggable="true"' : ''}>` +
    (it.grip && r.move ? '<span class="hr-grip" title="Drag to move it" aria-hidden="true">⠿</span>' : '') +
    (it.look ? `<span class="hr-lic" aria-hidden="true">${it.look}</span>` : '') +
    `<span class="hr-ln">${esc(it.name)}${it.sub ? `<span class="hr-lsub">${esc(it.sub)}</span>` : ''}</span>` +
    `<span class="hr-lc">${pick}${field}${btn}${sw}${rm}</span></div>`;
}
const listHtml = (r: Row) => (r.list || r.add ? `<div class="hr-list" data-hr-list="${esc(r.id)}">${(r.list?.() || []).map((it) => itemHtml(r, it)).join('')}${r.add ? btnHtml(r.add, `data-hr-add="${esc(r.id)}"`, 'chip hr-ladd') : ''}</div>` : '');
const allSeg = (r: Row) => segOf(same(r) ? pref(r.at[0].key) : null, (v) => `data-hr-chall="${esc(`${r.id}|${v}`)}"`, (t) => `${t}${r.at.length > 1 ? '\nSets both lists.' : ''}`, r.at[0].key);
export function rowHtml(r: Row) {
  const w = wordsAt(r.at[0], r), on = r.choice ? r.at : r.pick ? (r.pick.get() === 'hid' ? [] : r.at) : r.at.filter(isOn), off = r.choice || r.pick ? [] : r.at.filter((a) => !isOn(a));
  const many = !r.linked && r.at.filter((a) => !fixed(a)).length > 1;
  const [no, yes] = r.sw === 'onoff' ? ['Off', 'On'] : ['Hidden', 'Shown'];
  const sw = r.pick ? pickSeg(r, r.pick) : r.choice ? allSeg(r) : r.sw === 'none' || r.at.every(fixed) ? '' : `<button class="set-sw${off.length ? (on.length ? ' mix' : '') : ' on'}" role="switch" aria-checked="${off.length ? (on.length ? 'mixed' : 'false') : 'true'}" data-hr-sw="${esc(r.id)}" aria-label="${esc(w.label)}"${many ? ' title="Every place&#10;Turns it on or off in every place at once."' : ''}><span class="sw-o">${no}</span><span class="sw-i">${yes}</span></button>`;
  const val = r.value ? `<span class="set-at hr-val" title="${esc(r.value())}">${esc(r.value())}</span>` : '';
  const btn = r.btn ? btnHtml(r.btn, `data-hr-btn="${esc(r.id)}"`) : '';
  return `<div class="set-row hr-row${r.choice || r.pick ? ' hr-ch' : ''}${r.wide || r.value ? ' hr-wide' : ''}${r.list || r.add ? ' hr-haslist' : ''}${selectedRow === r.id ? ' active' : ''}${on.length || r.plain ? '' : ' hid'}${r.adv ? ' set-adv' : ''}${lit === r.id ? ' lit' : ''}" data-row="${esc(r.id)}" data-hr="${esc(r.id)}" data-hr-keys="${esc([...new Set(r.at.map((a) => a.key))].join(' '))}" data-find="${esc(findOf(r, w))}">` +
    `<button class="sr-t hr-fold" data-hr-fold="${esc(r.id)}"><span class="lbl">${esc(w.label)}</span>${r.alt ? `<span class="hr-st"><span class="hr-state">${stateOf(r)}</span><span class="hr-state hr-alt" aria-hidden="true">${esc(r.alt()) + noteOf(r)}</span></span>` : `<span class="hr-state">${stateOf(r)}</span>`}</button>` +
    `${r.noReset || (!r.reset && !r.pick && !r.at.some((a) => a.set || PREFS[a.key])) ? '<span class="sr-rs-no"></span>' : kit!.rsBtn(resetTok(r), changed(r))}<span class="set-opts">${r.ctl?.() || ''}${val}${btn}${sw}</span>${listHtml(r)}</div>`;
}
export function railHtml(root: ParentNode): string {
  const rows = [...root.querySelectorAll<HTMLElement>('.hr-row:not(.set-miss)')];
  if (!rows.length) return '';
  let active = rows.find((x) => x.dataset.hr === selectedRow);
  if (!active) {
    active = rows[0];
    selectedRow = active.dataset.hr || '';
  }
  for (const x of rows) x.classList.toggle('active', x === active);
  const r = rowById(selectedRow);
  if (!r) return '';
  const p = partOf(r), w = wordsAt(r.at[0], r);
  return `<div class="rail-kicker">Visual reference</div>` +
    `<div class="rail-title">${esc(w.label)}</div>` +
    (w.desc ? `<div class="rail-desc">${esc(w.desc)}</div>` : '') +
    `<div class="rail-where">${r.noPic ? '' : examples(r, p)}</div>` +
    `<div class="rail-ro">Previews are read-only. Use the controls on the left to change settings.</div>`;
}
export function box(id: string, title: string, inner: string, sub = '') {
  const { cls, more } = kit!.fold(id, inner);
  return `<div class="box set-grp hr-grp${cls}" data-hr-box="${id}"><span class="bt">${esc(title)}</span>${sub ? `<div class="hr-sub">${esc(sub)}</div>` : ''}${inner}${more}</div>`;
}
export const subh = (t: string) => `<div class="hr-subh">${esc(t)}</div>`;
export const bigPic = (html: string, cap: string, flat = false, each = false) => `<div class="hr-big${flat ? ' flat' : ''}${each ? ' each' : ''}">${html}<div class="hr-cap">${esc(cap)}</div></div>`;

const allRows = () => PARTS.flatMap((p) => p.rows());
export const stdKeys = (): string[] => [...new Set(allRows().flatMap((r) => r.at.map((a) => a.key)))];
export const homeOf = (k: string) => PARTS.find((p) => p.rows().some((r) => r.id === k || r.key === k || r.at.some((a) => a.key === k)))?.home || '';
const rowById = (id: string) => allRows().find((r) => r.id === id);
const rowOfAt = (tok: string) => allRows().find((r) => r.at.some((a) => tokOf(a) === tok));
const say = (r: Row, v: boolean, many: boolean) => setSave(`${wordsAt(r.at[0], r).label}: ${r.sw === 'onoff' ? (v ? 'on' : 'off') : v ? 'shown' : 'hidden'}${many ? ' everywhere' : ''}`);
const pickSay = (r: Row, v: string, where: string) => setSave(`${wordsAt(r.at[0], r).label}: ${(r.pick ? r.pick.choices() : choicesOf(r.at[0].key)).find(([c]) => c === v)?.[1] || v}${where}`);
const pickTo = (r: Row, v: string) => (r.pick!.set(v), pickSay(r, v, ''), kit?.redraw(), true);
const splitTok = (tok: string) => {
  const i = tok.indexOf('|');
  return [tok.slice(0, i), tok.slice(i + 1)];
};
const itemOf = (tok: string) => {
  const [id, item] = splitTok(tok), r = rowById(id);
  return { r, it: r?.list?.().find((x) => x.id === item) };
};
const rowLabel = (r: Row) => wordsAt(r.at[0], r).label;
function listClick(t: Element): boolean {
  const add = t.closest<HTMLElement>('[data-hr-add]');
  if (add) {
    const r = rowById(add.dataset.hrAdd!);
    if (r?.add) (selectedRow = r.id, r.add.run(add), kit?.redraw());
    return true;
  }
  const rb = t.closest<HTMLElement>('[data-hr-btn]');
  if (rb) {
    const r = rowById(rb.dataset.hrBtn!);
    if (r?.btn) (selectedRow = r.id, r.btn.run(rb), kit?.redraw());
    return true;
  }
  const c = t.closest<HTMLElement>('[data-hr-lsw], [data-hr-lpk], [data-hr-lb], [data-hr-lx]');
  if (!c) return !!t.closest('.hr-li, [data-hr-lin]');
  const d = c.dataset, { r, it } = itemOf(d.hrLsw || d.hrLpk || d.hrLb || d.hrLx || '');
  if (!r || !it) return true;
  selectedRow = r.id;
  if (d.hrLsw != null) {
    if (it.lock) return tell(c, { title: "This one can't be turned off", line: it.lock, ms: 2500 }), true;
    it.set?.(!it.on);
    setSave(`${rowLabel(r)}: ${it.name} ${it.on ? 'off' : 'on'}`);
  } else if (d.hrLpk != null && it.pick) {
    it.pick.set(d.v!);
    setSave(`${rowLabel(r)}: ${it.name}, ${it.pick.choices().find(([v]) => v === d.v)?.[1] || d.v}`);
  } else if (d.hrLb != null) it.btn?.run(c);
  else it.remove?.run(c);
  kit?.redraw();
  return true;
}
function fieldSet(f: HTMLInputElement) {
  const tok = f.dataset.hrLin!, { r, it } = itemOf(tok);
  if (!r || !it?.field || f.value === it.field.get()) return;
  drafts.keep(tok, f.value);
  const bad = it.field.set(f.value);
  if (bad) return tell(f, { title: bad.title, line: bad.line, ms: 4000 });
  drafts.drop(tok);
  setSave(`${rowLabel(r)}: ${it.name}, ${it.field.get()}`);
  kit?.redraw();
}
let dragging = '';
const liOf = (e: Event) => (e.target as Element).closest?.<HTMLElement>('#settings .hr-li[data-hr-li]');
drafts.listen(document, fieldSet);
document.addEventListener('change', (e: Event) => {
  const f = e.target as HTMLInputElement;
  if (f.matches?.('[data-hr-lin]')) fieldSet(f);
});
document.addEventListener('dragstart', (e: DragEvent) => {
  const li = liOf(e);
  if (!li) return;
  dragging = li.dataset.hrLi!;
  e.dataTransfer?.setData('text/plain', '');
});
document.addEventListener('dragover', (e: DragEvent) => {
  const li = liOf(e);
  if (!li || !dragging || splitTok(li.dataset.hrLi!)[0] !== splitTok(dragging)[0]) return;
  e.preventDefault();
  li.parentElement!.querySelectorAll('.hr-li.drop').forEach((x) => x.classList.remove('drop'));
  li.classList.add('drop');
});
document.addEventListener('drop', (e: DragEvent) => {
  const li = liOf(e), from = dragging;
  dragging = '';
  if (!li || !from) return;
  const [id, item] = splitTok(from), r = rowById(id);
  if (!r?.move || splitTok(li.dataset.hrLi!)[0] !== id) return;
  e.preventDefault();
  const to = [...li.parentElement!.querySelectorAll('.hr-li')].indexOf(li);
  selectedRow = id;
  r.move(item, to);
  setSave(`${rowLabel(r)}: order changed`);
  kit?.redraw();
});
document.addEventListener('dragend', () => {
  dragging = '';
  document.querySelectorAll('#settings .hr-li.drop').forEach((x) => x.classList.remove('drop'));
});
export function stdClick(t: Element): boolean {
  if (t.closest('.rail-pic-ro')) return true;
  if (t.closest('.hr-list, [data-hr-btn]')) return listClick(t);
  const pl = t.closest<HTMLElement>('[data-hr-place]');
  if (pl) {
    const r = rowOfAt(pl.dataset.hrPlace!), a = r?.at.find((x) => tokOf(x) === pl.dataset.hrPlace) || atOfTok(pl.dataset.hrPlace!);
    if (!r || fixed(a)) return true;
    selectedRow = r.id;
    setOn(a, !isOn(a));
    setSave(`${wordsAt(a, r).label}: ${isOn(a) ? 'shown' : 'hidden'} in ${PLACES[a.place][0]}`);
    return true;
  }
  const pk = t.closest<HTMLElement>('[data-hr-pk]');
  if (pk) {
    const [id, v] = pk.dataset.hrPk!.split('|');
    selectedRow = id;
    return pickTo(rowById(id)!, v);
  }
  const ch = t.closest<HTMLElement>('[data-hr-ch]');
  if (ch) {
    const [key, place, v] = ch.dataset.hrCh!.split('|'), r = allRows().find((x) => x.at.some((a) => a.key === key));
    if (r) selectedRow = r.id;
    setPref(key, v);
    if (r) pickSay(r, v, ` in ${PLACES[place][0]}`);
    return true;
  }
  const chall = t.closest<HTMLElement>('[data-hr-chall]');
  if (chall) {
    const [id, v] = chall.dataset.hrChall!.split('|'), r = rowById(id)!;
    selectedRow = id;
    for (const a of r.at) setPref(a.key, v);
    pickSay(r, v, r.at.length > 1 ? ' everywhere' : '');
    return true;
  }
  const sw = t.closest<HTMLElement>('[data-hr-sw]');
  if (sw) {
    const r = rowById(sw.dataset.hrSw!)!, ats = r.at.filter((a) => !fixed(a)), v = !ats.every(isOn);
    selectedRow = r.id;
    for (const a of ats) setOn(a, v);
    say(r, v, ats.length > 1);
    return true;
  }
  const at = t.closest<HTMLElement>('[data-hr-at]');
  if (at) {
    const r = rowOfAt(at.dataset.hrAt!), a = r?.at.find((x) => tokOf(x) === at.dataset.hrAt) || atOfTok(at.dataset.hrAt!);
    if (fixed(a)) return tell(at, { title: 'This one always shows', line: a.why || "the close button can't be hidden in a chat window", ms: 2500 }), true;
    if (!r) return true;
    selectedRow = r.id;
    if (r.pick) return pickTo(r, r.keep ? a.place : r.pick.get() === a.place ? r.at.find((x) => x.place !== a.place)!.place : a.place);
    const big = at.closest('.hr-big');
    if (big) lit = r.id;
    if ((big && !big.classList.contains('each')) || r.linked) {
      const v = !isOn(a), ats = r.at.filter((x) => !fixed(x));
      for (const x of ats) setOn(x, v);
      say(r, v, ats.length > 1);
      return true;
    }
    setOn(a, !isOn(a));
    setSave(`${wordsAt(a, r).label}: ${isOn(a) ? 'shown' : 'hidden'} in ${PLACES[a.place][0]}`);
    return true;
  }
  const f = t.closest<HTMLElement>('[data-hr-fold]');
  if (f) {
    selectedRow = f.dataset.hrFold!;
    kit!.redraw();
    return true;
  }
  return !!t.closest('.hr-pic');
}
export function stdHover(root: HTMLElement, t: Element) {
  const b = t.closest<HTMLElement>('.hr-pic [data-hr-at]');
  const id = b ? rowOfAt(b.dataset.hrAt!)?.id || '' : t.closest('.hr-big') ? lit : '';
  if (id === lit) return;
  lit = id;
  root.querySelectorAll<HTMLElement>('.hr-row').forEach((r) => r.classList.toggle('lit', r.dataset.hr === lit));
}
export const stdInit = (k: StdKit) => (kit = k);

const BAR_MIN = 0.6;
const NAME_MIN = 200;
function fitRows(root: ParentNode) {
  const rows = [...root.querySelectorAll<HTMLElement>('.hr-row:not(.hr-wide):has(> .set-opts > .hr-seg)')].filter((r) => r.getClientRects().length);
  for (const r of rows) r.classList.remove('hr-fit');
  const tight = rows.filter((r) => {
    const seg = r.querySelector(':scope > .set-opts > .hr-seg')!, chip = seg.querySelector('.chip'), fold = r.querySelector(':scope > .hr-fold');
    return (fold && fold.getBoundingClientRect().width < NAME_MIN) || (!!chip && seg.getBoundingClientRect().height > chip.getBoundingClientRect().height * 1.5 + 4);
  });
  for (const r of tight) r.classList.add('hr-fit');
}
export function fitLooks(root: ParentNode) {
  fitRows(root);
  for (const f of root.querySelectorAll<HTMLElement>('.hr-tbar')) {
    const bar = f.firstElementChild as HTMLElement | null;
    if (!bar || !f.getClientRects().length) continue;
    bar.style.zoom = '';
    const z = f.clientWidth / bar.scrollWidth;
    if (z < 1) bar.style.zoom = String(Math.max(BAR_MIN, Math.floor(z * 1000) / 1000));
  }
}

export const HEX = /^#[0-9a-f]{6}$/i;
export const dot = (c: string) => `<span class="tsw"><i style="background:${esc(c)}"></i></span>`;
export const chipAt = (id: string, v: string) => document.querySelector(`#settings [data-hr-pk="${CSS.escape(`${id}|${v}`)}"]`);
export function pickHex(from: Element | null, now: string, put: (hex: string) => void) {
  document.querySelector('.lk-pick')?.remove();
  const b = from?.getBoundingClientRect(), i = document.createElement('input');
  i.type = 'color';
  i.value = HEX.test(now) ? now : '#888888';
  i.className = 'lk-pick';
  i.tabIndex = -1;
  i.style.cssText = `position:fixed;left:${b ? b.left : 0}px;top:${b ? b.bottom : 0}px;width:1px;height:1px;opacity:0;pointer-events:none`;
  document.body.append(i);
  i.addEventListener('change', () => (put(i.value.toLowerCase()), i.remove()));
  try {
    i.showPicker();
  } catch {
    i.click();
  }
}
