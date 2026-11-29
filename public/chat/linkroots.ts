export function linkRoots() {
  let agent: string | null = null;
  const touched = new Set<string>();
  function see(u: any) {
    const w = u._meta?.worktree;
    if (w && u.status === 'completed') agent = w.entered ? w.path || agent : null;
    for (const l of u.locations || []) if (typeof l?.path === 'string') touched.add(l.path);
    for (const c of u.content || []) if (c?.type === 'diff' && typeof c.path === 'string') touched.add(c.path);
  }
  function reset() {
    agent = null;
    touched.clear();
  }
  return { see, reset, agent: () => agent, touched: () => touched };
}
