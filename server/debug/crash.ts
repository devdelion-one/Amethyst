import fs from 'fs';
import type { Msg, Session, Stop } from './types.ts';

type Kids = (s: Session, ref: number) => Promise<{ name: string; value: string; ref: number }[]>;

const ASSERT = /FDebug::(CheckVerifyFailed|AssertFailed|ProcessFatal|LogAssertFailedMessage)|CheckVerifyFailedImpl|DispatchCheckVerify/;
const ENSURE = /FDebug::(EnsureFailed|OptionallyLogFormattedEnsureMessageReturningFalse)|EnsureFailed/;

function lineOf(file: string, n: number) {
  try {
    return fs.readFileSync(file, 'utf8').split(/\r?\n/)[n - 1]?.trim().slice(0, 300) || '';
  } catch {
    return '';
  }
}

export async function explain(s: Session, st: Stop, kids: Kids) {
  const names = s.frames.map((f) => f.name);
  const at = (re: RegExp) => names.findIndex((n) => re.test(n));
  const info = await s.dap.req('exceptionInfo', { threadId: st.threadId }, 10e3).then((r) => r.body || {}, () => ({}) as Msg);
  const code = String(info.exceptionId || /0x[0-9a-f]{8}/i.exec(st.text)?.[0] || '');
  st.exception = { id: code, text: String(info.description || info.details?.message || st.text || '') };
  const a = at(ASSERT), e = at(ENSURE);
  st.kind = a >= 0 ? 'check' : e >= 0 ? 'ensure' : /80000003/i.test(code) ? 'break' : 'crash';
  if (st.kind === 'check' || st.kind === 'ensure') {
    const from = Math.max(a, e) + 1;
    const mine = s.frames.findIndex((f, i) => i >= from && f.source && !f.lib);
    const any = s.frames.findIndex((f, i) => i >= from && f.source);
    const pick = mine >= 0 ? mine : any;
    if (pick >= 0) {
      st.where = s.frames[pick];
      st.mine = pick;
    }
  }
  if (st.where?.source) st.line = lineOf(st.where.file, st.where.line);
  if (st.kind !== 'crash' || !st.where) return;
  const sc = await s.dap.req('scopes', { frameId: st.where.id }, 20e3).catch(() => null);
  const locals = ((sc?.body?.scopes || []) as Msg[]).find((x) => x.name === 'Locals');
  if (!locals) return;
  const vars = await kids(s, Number(locals.variablesReference)).catch(() => []);
  const words = new Set(st.line.match(/[A-Za-z_]\w*/g) || []);
  const isNull = (v: { value: string }) => /^(nullptr|0x0+|0000000000000000)$/i.test(v.value.trim());
  const out: string[] = [];
  for (const v of vars) {
    if (isNull(v) && words.has(v.name)) out.push(v.name);
    if (v.name === 'this' && v.ref && out.length < 4) {
      const members = await kids(s, v.ref).catch(() => []);
      for (const m of members) if (isNull(m) && words.has(m.name)) out.push(m.name);
    }
  }
  st.nulls = out.slice(0, 4);
}
