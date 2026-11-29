import { unBom } from '../base/util.ts';

type Cursor = { line: number; col: number };

const eolOf = (t: string) => (t.includes('\r\n') ? '\r\n' : '\n');

function drop(t: string, key: string) {
  const re = new RegExp(`^[ \\t]*%${key}%[ \\t]*\\n`, 'm');
  return re.test(t) ? t.replace(re, '') : t.split(`%${key}%`).join('');
}

function fields(t: string, values: Record<string, string>, copy: string) {
  t = copy ? t.split('%COPYRIGHT_LINE%').join(copy) : t.replace(/%COPYRIGHT_LINE%\n(\n)?/, '');
  for (const [k, v] of Object.entries(values)) t = v ? t.split(`%${k}%`).join(v) : drop(t, k);
  return t;
}

function stripComments(t: string, keepFirst: boolean) {
  const lines = t.split('\n'), out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.trim() === '/**') {
      let j = i + 1;
      while (j < lines.length && /^\s*\*(?!\/)/.test(lines[j]) && /^\s*\*\s*(%CURSORFOCUSLOCATION%)?\s*$/.test(lines[j])) j++;
      if (j < lines.length && lines[j].trim() === '*/') {
        i = j;
        continue;
      }
    }
    if (/^\s*\/\//.test(l) && !(i === 0 && keepFirst)) continue;
    out.push(l);
  }
  return out.join('\n');
}

function tidy(t: string) {
  return t
    .split('\n')
    .map((l) => (/^[ \t]+$/.test(l) ? '' : l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\n\n(?=[ \t]*};?[ \t]*(\n|$))/g, '\n')
    .replace(/\n+$/, '\n');
}

function cursorOf(t: string): [string, Cursor] {
  const lines = t.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const c = lines[i].indexOf('%CURSORFOCUSLOCATION%');
    if (c >= 0) return [t.replace('%CURSORFOCUSLOCATION%', ''), { line: i + 1, col: c + 1 }];
  }
  return [t, { line: 1, col: 1 }];
}

function finish(t: string, eol: string, keepComments: boolean, copy: string): [string, Cursor] {
  if (!keepComments) t = stripComments(t, !!copy);
  const [text, at] = cursorOf(tidy(t));
  return [text.split('\n').join(eol), at];
}

function scan(text: string, from: number, each: (c: string, i: number, depth: number) => boolean | void) {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++;
      continue;
    }
    if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      const e = text.indexOf('*/', i + 2);
      i = e < 0 ? text.length : e + 1;
      continue;
    }
    if (c === '{' || c === '[' || c === '(') depth++;
    if (each(c, i, depth)) return i;
    if (c === '}' || c === ']' || c === ')') depth--;
  }
  return -1;
}

const indentAt = (text: string, i: number) => /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', i) + 1))![0];

function addToList(text: string, key: string, item: Record<string, unknown>) {
  const json = JSON.parse(unBom(text));
  const eol = eolOf(text);
  const want = (o: any) => Array.isArray(o?.[key]) && o[key].some((x: any) => JSON.stringify(x) === JSON.stringify(item));
  const m = new RegExp(`"${key}"\\s*:\\s*\\[`).exec(text);
  if (m && Array.isArray(json[key]) && json[key].length) {
    const open = m.index + m[0].length - 1;
    let last = -1;
    const close = scan(text, open, (c, i, d) => {
      if (c === '}' && d === 2) last = i;
      return c === ']' && d === 1;
    });
    if (close > 0 && last > 0) {
      const ind = indentAt(text, scan(text, open, (c, _, d) => c === '{' && d === 2));
      const body = JSON.stringify(item, null, '\t').split('\n').map((l) => ind + l).join(eol);
      const out = text.slice(0, last + 1) + ',' + eol + body + text.slice(last + 1);
      try {
        if (want(JSON.parse(unBom(out)))) return out;
      } catch {}
    }
  }
  json[key] = [...(Array.isArray(json[key]) ? json[key] : []), item];
  return JSON.stringify(json, null, '\t').split('\n').join(eol) + (/\r?\n$/.test(text) ? eol : '');
}

function mentions(cs: string, mod: string) {
  const code = cs.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  return code.includes(`"${mod}"`);
}
function addDependency(cs: string, mod: string, scope: 'Public' | 'Private' = 'Public') {
  const prop = scope === 'Private' ? 'PrivateDependencyModuleNames' : 'PublicDependencyModuleNames';
  const eol = eolOf(cs);
  const re = new RegExp(`${prop}\\s*\\.\\s*AddRange\\s*\\(\\s*new\\s+string\\s*\\[\\s*\\]\\s*\\{`, 'g');
  for (let m; (m = re.exec(cs)); ) {
    if (/\/\/[^\n]*$/.test(cs.slice(cs.lastIndexOf('\n', m.index) + 1, m.index))) continue;
    const open = m.index + m[0].length - 1;
    const close = scan(cs, open, (c, _, d) => c === '}' && d === 1);
    if (close < 0) return null;
    let lastLit = -1, lastEnd = -1;
    for (let i = open + 1; i < close; i++) {
      if (cs[i] === '/' && cs[i + 1] === '/') {
        while (i < close && cs[i] !== '\n') i++;
        continue;
      }
      if (cs[i] === '"') {
        lastLit = i;
        i = cs.indexOf('"', i + 1);
        lastEnd = i;
      }
    }
    const inner = cs.slice(open + 1, close);
    if (lastLit < 0) return cs.slice(0, open + 1) + ` "${mod}" ` + cs.slice(close);
    if (inner.includes('\n')) {
      const comma = /^[ \t]*,/.test(cs.slice(lastEnd + 1));
      const nl = cs.indexOf('\n', lastEnd);
      const end = nl < 0 || nl > close ? close : cs[nl - 1] === '\r' ? nl - 1 : nl;
      const line = eol + indentAt(cs, lastLit) + `"${mod}"` + (comma ? ',' : '');
      return (comma ? cs.slice(0, end) : cs.slice(0, lastEnd + 1) + ',' + cs.slice(lastEnd + 1, end)) + line + cs.slice(end);
    }
    return cs.slice(0, lastEnd + 1) + `, "${mod}"` + cs.slice(lastEnd + 1);
  }
  const one = new RegExp(`^([ \\t]*)${prop}\\s*\\.\\s*Add\\s*\\(\\s*"[^"]*"\\s*\\)\\s*;[^\\n]*$`, 'm').exec(cs);
  if (one) {
    const end = one.index + one[0].length;
    return cs.slice(0, end) + eol + one[1] + `${prop}.Add("${mod}");` + cs.slice(end);
  }
  if (scope === 'Private') {
    const pub = /^([ \t]*)PublicDependencyModuleNames\s*\.\s*Add(?:Range)?\s*\(/m.exec(cs);
    if (pub) {
      const semi = scan(cs, pub.index + pub[0].length - 1, (c, _, d) => c === ';' && d === 0);
      if (semi >= 0) {
        return cs.slice(0, semi + 1) + eol + eol + pub[1] + `PrivateDependencyModuleNames.AddRange(new string[] { "${mod}" });` + cs.slice(semi + 1);
      }
    }
  }
  return null;
}

function addTargetModule(cs: string, mod: string) {
  const eol = eolOf(cs);
  const all = [...cs.matchAll(/^([ \t]*)ExtraModuleNames\s*\.\s*Add(Range)?\s*\(/gm)];
  const m = all.at(-1);
  if (!m) return null;
  const semi = scan(cs, m.index! + m[0].length - 1, (c, _, d) => c === ';' && d === 0);
  if (semi < 0) return null;
  return cs.slice(0, semi + 1) + eol + m[1] + `ExtraModuleNames.Add("${mod}");` + cs.slice(semi + 1);
}

export type { Cursor };
export { eolOf, fields, finish, addToList, mentions, addDependency, addTargetModule };
