export const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[c]);
export const OUT_MAX = 20000;
export const AGENT_FILES: Record<string, string[]> = { claude: ['.claude/', 'CLAUDE.md'], codex: ['.codex/', '.agents/', 'AGENTS.md'], antigravity: ['.agents/', 'GEMINI.md'], cursor: ['.cursor/', 'AGENTS.md'], copilot: ['AGENTS.md', 'copilot-instructions.md', '.github/instructions/', '.github/skills/', '.github/agents/'], grok: ['.grok/', 'AGENTS.md'] };
export const agentsOf = (rel: unknown): string[] => {
  const p = String(rel ?? '').replace(/\\/g, '/'), name = p.split('/').pop();
  return Object.keys(AGENT_FILES).filter((a) => AGENT_FILES[a].some((r) => (r.endsWith('/') ? p.startsWith(r) : name === r)));
};
