const query = (addr: string) => new URL(addr, 'http://x').searchParams;

export const amOf = (addr: string) => Math.max(1, Math.floor(Number(query(addr).get('am'))) || 1);

export const projOf = (addr: string) => {
  const q = query(addr);
  return `${amOf(addr)}|${q.get('w') ?? ''}|${q.get('p') ?? ''}`;
};

export const ownKey = (kind: string, proj: string) => `${kind}@${proj}`;
export const kindIn = (key: string) => key.split('@')[0];
export const projIn = (key: string) => key.slice(key.indexOf('@') + 1);
export const amIn = (key: string) => Math.max(1, Math.floor(Number(projIn(key).split('|')[0])) || 1);

export const ownAddr = (page: string, proj: string) => {
  const [am, w, p] = proj.split('|');
  return `${page}${page.includes('?') ? '&' : '?'}${new URLSearchParams({ w, p, ...(Number(am) > 1 ? { am } : {}) })}`;
};

export const soloIn = (addrs: string[], kind: string, proj: string) =>
  addrs.find((a) => {
    const q = query(a);
    return q.has('win') && q.has('pop') && !q.has('spare') && q.get('solo') === kind && projOf(a) === proj;
  }) || '';

export const inEvery = (addr: string) => {
  const q = query(addr);
  return q.has('win') && !q.has('pop') && q.get('every') === '1';
};

export const stays = (addr: string, here: string) => inEvery(addr) || projOf(addr) === here;

export function leftBehind(addrs: string[], gone: string): number[] {
  const n = amOf(gone), extra = (a: string) => query(a).has('win');
  if (extra(gone) || addrs.some((a) => !extra(a) && amOf(a) === n)) return [];
  return addrs.flatMap((a, i) => (extra(a) && amOf(a) === n ? [i] : []));
}
