const SPEC_MACROS = new Set(['UCLASS', 'USTRUCT', 'UENUM', 'UINTERFACE', 'UFUNCTION', 'UPROPERTY', 'UPARAM', 'UDELEGATE', 'UMETA']);
export type At = { macro: string; meta: boolean; name: boolean };
type Doc = { text: string; value?: string };
export type Docs = Record<string, Record<string, Doc>> & { meta?: Record<string, Record<string, Doc>> };
export type Specs = { tables?: Record<string, string[]> | null; docs?: Docs };

export function specAt(text: string, pos: number): At | null {
  const stack: { word: string; meta: boolean }[] = [];
  let i = 0;
  for (; i < pos; i++) {
    const c = text[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      if (j >= pos) return null;
      i = j;
    } else if (c === '/' && text[i + 1] === '/') {
      const j = text.indexOf('\n', i);
      if (j < 0 || j >= pos) return null;
      i = j;
    } else if (c === '/' && text[i + 1] === '*') {
      const j = text.indexOf('*/', i + 2);
      if (j < 0 || j + 2 > pos) return null;
      i = j + 1;
    } else if (c === '(') {
      const m = /(\w+)\s*(=\s*)?$/.exec(text.slice(Math.max(0, i - 80), i));
      stack.push({ word: m ? m[1] : '', meta: !!m && m[1].toLowerCase() === 'meta' });
    } else if (c === ')') stack.pop();
    else if ((c === ';' || c === '{' || c === '}') && stack.length) stack.length = 0;
  }
  let k = stack.length - 1;
  while (k >= 0 && !SPEC_MACROS.has(stack[k].word)) k--;
  if (k < 0) return null;
  const inner = stack.slice(k + 1);
  if (inner.length > 1 || (inner.length === 1 && !inner[0].meta)) return null;
  const meta = inner.length === 1 && stack[k].word !== 'UMETA';
  let j = pos - 1;
  while (j >= 0 && /\s/.test(text[j])) j--;
  return { macro: stack[k].word, meta, name: j >= 0 && (text[j] === '(' || text[j] === ',') };
}

function docOf(p: Specs, at: At, name: string): Doc | null {
  const map = at.meta ? p.docs?.meta?.[at.macro] : p.docs?.[at.macro];
  if (!map) return null;
  const low = name.toLowerCase();
  for (const k in map) if (k.toLowerCase() === low) return map[k];
  return null;
}

const COMMON: Record<string, string[]> = {
  UPROPERTY: ['EditAnywhere', 'EditDefaultsOnly', 'EditInstanceOnly', 'VisibleAnywhere', 'VisibleDefaultsOnly', 'VisibleInstanceOnly', 'BlueprintReadWrite', 'BlueprintReadOnly', 'Category', 'meta', 'Transient', 'Replicated', 'ReplicatedUsing', 'SaveGame', 'Config', 'Instanced', 'BlueprintAssignable', 'BlueprintCallable', 'AdvancedDisplay', 'NoClear', 'Interp', 'Export'],
  UFUNCTION: ['BlueprintCallable', 'BlueprintPure', 'BlueprintImplementableEvent', 'BlueprintNativeEvent', 'Category', 'meta', 'Server', 'Client', 'NetMulticast', 'Reliable', 'Unreliable', 'WithValidation', 'CallInEditor', 'Exec', 'BlueprintAuthorityOnly', 'BlueprintCosmetic'],
  UCLASS: ['Blueprintable', 'BlueprintType', 'Abstract', 'NotBlueprintable', 'meta', 'ClassGroup', 'Config', 'EditInlineNew', 'DefaultToInstanced', 'MinimalAPI', 'Within', 'Transient', 'HideCategories', 'ShowCategories', 'Placeable', 'NotPlaceable', 'Const', 'Deprecated'],
  USTRUCT: ['BlueprintType', 'meta', 'Atomic', 'Immutable', 'NoExport'],
  UENUM: ['BlueprintType', 'meta', 'Flags'],
  UINTERFACE: ['Blueprintable', 'BlueprintType', 'MinimalAPI', 'meta', 'NotBlueprintable'],
  UPARAM: ['ref', 'DisplayName', 'meta'],
};
const GROUPS = [
  ['editanywhere', 'editdefaultsonly', 'editinstanceonly', 'visibleanywhere', 'visibledefaultsonly', 'visibleinstanceonly'],
  ['blueprintreadonly', 'blueprintreadwrite'],
  ['server', 'client', 'netmulticast'],
  ['reliable', 'unreliable'],
  ['blueprintimplementableevent', 'blueprintnativeevent'],
  ['blueprintable', 'notblueprintable'],
  ['placeable', 'notplaceable'],
];

function argsAround(before: string, after: string, macro: string) {
  const re = new RegExp(`\\b${macro}\\s*\\(`, 'g');
  let open = -1;
  for (let m; (m = re.exec(before)); ) open = m.index + m[0].length;
  if (open < 0) return '';
  let d = 0, end = after.length;
  for (let i = 0; i < after.length; i++) {
    if (after[i] === '(') d++;
    else if (after[i] === ')' && d-- === 0) {
      end = i;
      break;
    }
  }
  return before.slice(open) + '\u0000' + after.slice(0, end);
}

function usedIn(args: string) {
  const used = new Set<string>();
  let d = 0, word = '', key = true;
  for (const c of args + ',') {
    if (c === '(') d++;
    else if (c === ')') d--;
    if (d > 0) continue;
    if (/\w/.test(c) && key) word += c;
    else {
      if (c === '\u0000') word = '';
      if (word) used.add(word.toLowerCase());
      word = '';
      if (c === '=') key = false;
      if (c === ',') key = true;
    }
  }
  return used;
}

function privateAt(before: string) {
  let best: { at: number; kind: string } | null = null;
  for (const m of before.matchAll(/\b(UCLASS|USTRUCT|UINTERFACE)\s*\([^)]*\)\s*(class|struct)\b/g)) best = { at: m.index! + m[0].length, kind: m[2] };
  if (!best) return false;
  const body = before.slice(best.at);
  let access = best.kind === 'class' ? 'private' : 'public';
  for (const m of body.matchAll(/\b(public|private|protected)\s*:(?!:)|\bGENERATED_(UCLASS|USTRUCT|UINTERFACE)_BODY\b/g)) access = m[1] || 'public';
  return access === 'private';
}

function fitSpecs(names: string[], at: At, before: string, after: string) {
  if (at.meta) return names.map((n) => ({ n, boost: 0 }));
  const args = argsAround(before, after, at.macro), used = usedIn(args);
  const gone = new Set(used);
  for (const g of GROUPS) if (g.some((x) => used.has(x))) g.forEach((x) => gone.add(x));
  if (at.macro === 'UPROPERTY' && !/AllowPrivateAccess/i.test(args) && privateAt(before)) ['blueprintreadonly', 'blueprintreadwrite'].forEach((x) => gone.add(x));
  const common = (COMMON[at.macro] || []).map((x) => x.toLowerCase());
  return names.filter((n) => !gone.has(n.toLowerCase())).map((n) => {
    const i = common.indexOf(n.toLowerCase());
    return { n, boost: i < 0 ? -50 : 40 - i };
  });
}

function specNames(p: Specs, at: At): string[] {
  if (at.meta) return Object.keys(p.docs?.meta?.[at.macro] || {}).sort((a, b) => a.localeCompare(b));
  const list = p.tables?.[at.macro];
  if (list) return list;
  return Object.keys(p.docs?.[at.macro] || {}).sort((a, b) => a.localeCompare(b));
}

export function specOptions(p: Specs, at: At, before: string, after: string) {
  return fitSpecs(specNames(p, at), at, before, after).map(({ n, boost }) => {
    const d = docOf(p, at, n);
    return { label: n, boost, type: 'keyword', detail: d?.value ? `${at.meta ? 'meta' : at.macro} = ${d.value}` : at.meta ? `${at.macro} meta` : at.macro, ...(d ? { info: d.text } : {}) };
  });
}

export function specCard(p: Specs, at: At, name: string) {
  const d = docOf(p, at, name);
  if (!d) return null;
  const known = at.meta ? Object.keys(p.docs?.meta?.[at.macro] || {}) : Object.keys(p.docs?.[at.macro] || {});
  const shown = known.find((k) => k.toLowerCase() === name.toLowerCase()) || name;
  return { title: `${shown}, a ${at.meta ? 'meta' : at.macro} specifier`, text: d.text };
}
