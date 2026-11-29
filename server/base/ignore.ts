function charSet(line: string, i: number): [string, number] | null {
  let j = i + 1, out = '';
  const not = line[j] === '!' || line[j] === '^';
  if (not) j++;
  for (const first = j; j < line.length; j++) {
    if (line[j] === ']' && j > first) return [`[${not ? '^/' : ''}${out}]`, j];
    const esc = line[j] === '\\' && j + 1 < line.length;
    const c = esc ? line[++j] : line[j];
    out += (esc ? /[\\\]^[-]/ : /[\\\]^[]/).test(c) ? '\\' + c : c;
  }
  return null;
}

export function gitignore(text: string | null, caseless: boolean) {
  const rules: { neg: boolean; dirOnly: boolean; re: RegExp }[] = [];
  for (let line of String(text).split(/\r?\n/)) {
    line = line.replace(/\s+$/, '');
    if (!line || line.startsWith('#')) continue;
    const neg = line.startsWith('!');
    if (neg) line = line.slice(1);
    const dirOnly = line.endsWith('/');
    if (dirOnly) line = line.slice(0, -1);
    const anchored = line.includes('/');
    if (line.startsWith('/')) line = line.slice(1);
    let re = '', set;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '*' && line[i + 1] === '*') {
        re += '.*';
        i += line[i + 2] === '/' ? 2 : 1;
      } else if (ch === '*') re += '[^/]*';
      else if (ch === '?') re += '[^/]';
      else if (ch === '[' && (set = charSet(line, i))) {
        re += set[0];
        i = set[1];
      } else re += (ch === '\\' && i + 1 < line.length ? line[++i] : ch).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    if (re) rules.push({ neg, dirOnly, re: new RegExp((anchored ? '^' : '(^|/)') + re + '$', caseless ? 'i' : '') });
  }
  return (rel: string, isDir?: boolean) => {
    let out = false;
    for (const r of rules) if ((!r.dirOnly || isDir) && r.re.test(rel)) out = !r.neg;
    return out;
  };
}
