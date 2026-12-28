import fs from 'fs';
const fsp = fs.promises;
import os from 'os';
import path from 'path';
import { codexDir, copilotDir, geminiDir, grokDir } from '../base/agentdirs.ts';
import { accountInUse, homeOf, items, shareOf, accountName } from '../base/accounts.ts';
import type { Routes } from '../base/http.ts';
import { readJsonAsync, stamp } from '../base/util.ts';
import { HttpError } from '../base/http.ts';

type Skill = { name: string; abs: string; description: string };
type Md = { name: string; abs: string };
type Agent = Md & { description: string };
type Plugin = { id: string; name: string; abs: string; disabled: boolean; description: string };
type ConfigSpec = { kind: string; label: string; about: string; seed: string; paths: Record<string, (root: string) => string[]> };
type FileKind = { ext: string; seed: (name: string) => string };
type MoveAcross = (from: string, to: string) => Promise<{ left?: string }>;
interface SetupAgent {
  skills: Record<string, (root: string) => string[]>;
  instructions: Record<string, (root: string) => string[]>;
  rules?: Record<string, (root: string) => string>;
  agents?: Record<string, (root: string) => string[]>;
  configs?: ConfigSpec[];
  plugins?: Record<string, (root: string) => string[]>;
  ruleFile?: FileKind;
  agentFile?: FileKind;
  memory: ((root: string) => string) | null;
  globalMemory?: () => string[];
  note?: string;
}

let archiveAt = (sub: string) => path.join(os.tmpdir(), 'amethyst-archive', sub), moveAcross: MoveAcross | null = null, activeCodexDir: () => string = codexDir;
const init = (o: { archiveAt: (sub: string) => string; moveAcross: MoveAcross; codexDir?: () => string }) => {
  archiveAt = o.archiveAt;
  moveAcross = o.moveAcross;
  if (o.codexDir) activeCodexDir = o.codexDir;
};

const claudeOf = (am: number): SetupAgent => {
  const h = homeOf(accountInUse(am));
  return {
    skills: { global: () => [path.join(h.setup, 'skills')], project: (root) => [path.join(root, '.claude', 'skills')] },
    instructions: { global: () => [path.join(h.setup, 'CLAUDE.md')], project: (root) => [path.join(root, '.claude', 'CLAUDE.md'), path.join(root, 'CLAUDE.md')] },
    rules: { global: () => path.join(h.setup, 'rules'), project: (root) => path.join(root, '.claude', 'rules') },
    memory: (root) => h.memory(root),
  };
};
const AGENTS: Record<string, SetupAgent> = {
  codex: {
    skills: { global: () => [path.join(os.homedir(), '.agents', 'skills'), path.join(activeCodexDir(), 'skills')], project: (root) => [path.join(root, '.agents', 'skills')] },
    instructions: {
      global: () => [path.join(activeCodexDir(), 'AGENTS.override.md'), path.join(activeCodexDir(), 'AGENTS.md')],
      project: (root) => [path.join(root, 'AGENTS.override.md'), path.join(root, 'AGENTS.md')],
    },
    rules: { global: () => path.join(activeCodexDir(), 'rules'), project: (root) => path.join(root, '.codex', 'rules') },
    ruleFile: { ext: '.rules', seed: (n) => `# ${n}\n# prefix_rule(pattern=["git", "push"], decision="prompt")\n` },
    agents: { global: () => [path.join(activeCodexDir(), 'agents')], project: (root) => [path.join(root, '.codex', 'agents')] },
    agentFile: { ext: '.toml', seed: (n) => `name = ${JSON.stringify(n)}\ndescription = ""\ndeveloper_instructions = """\n"""\n` },
    configs: [
      {
        kind: 'hooks',
        label: 'hooks',
        about: 'Lifecycle hooks for Codex.',
        seed: '{\n  "hooks": {}\n}\n',
        paths: { global: () => [path.join(activeCodexDir(), 'hooks.json')], project: (root) => [path.join(root, '.codex', 'hooks.json')] },
      },
    ],
    memory: null,
    globalMemory: () => [path.join(activeCodexDir(), 'memories'), path.join(activeCodexDir(), 'memories_v2')],
    note: 'Codex writes its own memory for all projects once memories = true is set under [features] in ~/.codex/config.toml',
  },
  antigravity: {
    skills: { global: () => [path.join(geminiDir(), 'config', 'skills'), path.join(os.homedir(), '.agents', 'skills')], project: (root) => [path.join(root, '.agents', 'skills')] },
    instructions: { global: () => [path.join(geminiDir(), 'GEMINI.md')], project: (root) => [path.join(root, 'GEMINI.md'), path.join(root, 'AGENTS.md')] },
    rules: { global: () => path.join(geminiDir(), 'config', 'rules'), project: (root) => path.join(root, '.agents', 'rules') },
    agents: {
      global: () => [path.join(geminiDir(), 'config', 'agents'), path.join(geminiDir(), 'antigravity-cli', 'agents')],
      project: (root) => [path.join(root, '.agents', 'agents')],
    },
    configs: [
      {
        kind: 'settings',
        label: 'settings',
        about: 'CLI settings, permission rules, and model options for Antigravity.',
        seed: '{\n}\n',
        paths: { global: () => [path.join(geminiDir(), 'antigravity-cli', 'settings.json')] },
      },
      {
        kind: 'hooks',
        label: 'hooks',
        about: 'Lifecycle hooks for Antigravity.',
        seed: '{\n}\n',
        paths: {
          global: () => [path.join(geminiDir(), 'config', 'hooks.json'), path.join(geminiDir(), 'antigravity-cli', 'hooks.json')],
          project: (root) => [path.join(root, '.agents', 'hooks.json')],
        },
      },
      {
        kind: 'mcp',
        label: 'mcp',
        about: 'MCP servers configured for Antigravity.',
        seed: '{\n  "mcpServers": {}\n}\n',
        paths: {
          global: () => [path.join(geminiDir(), 'config', 'mcp_config.json'), path.join(geminiDir(), 'antigravity-cli', 'mcp_config.json')],
          project: (root) => [path.join(root, '.agents', 'mcp_config.json')],
        },
      },
      {
        kind: 'sidecars',
        label: 'sidecars',
        about: 'Sidecar processes for Antigravity.',
        seed: '{\n}\n',
        paths: {
          global: () => [path.join(geminiDir(), 'config', 'sidecars.json'), path.join(geminiDir(), 'antigravity-cli', 'sidecars.json')],
          project: (root) => [path.join(root, '.agents', 'sidecars.json')],
        },
      },
    ],
    plugins: {
      global: () => [path.join(geminiDir(), 'config', 'plugins'), path.join(geminiDir(), 'antigravity-cli', 'plugins')],
      project: (root) => [path.join(root, '.agents', 'plugins')],
    },
    memory: null,
    note: 'Antigravity keeps no memory files: its /learn command writes skills and rules instead',
  },
  cursor: {
    skills: { global: () => [path.join(os.homedir(), '.cursor', 'skills')], project: (root) => [path.join(root, '.cursor', 'skills')] },
    instructions: { project: (root) => [path.join(root, 'AGENTS.md'), path.join(root, 'CLAUDE.md')] },
    memory: null,
    note: 'Cursor keeps no memory files: its project rules are in .cursor/rules',
  },
  copilot: {
    skills: { global: () => [path.join(copilotDir(), 'skills')], project: (root) => [path.join(root, '.github', 'skills')] },
    instructions: { global: () => [path.join(copilotDir(), 'copilot-instructions.md')], project: (root) => [path.join(root, '.github', 'copilot-instructions.md'), path.join(root, 'AGENTS.md'), path.join(root, 'CLAUDE.md')] },
    memory: null,
    note: 'Copilot keeps its memories itself, not in files: it also reads .agents/skills, .claude/skills and .github/instructions',
  },
  grok: {
    skills: { global: () => [path.join(grokDir(), 'skills')], project: (root) => [path.join(root, '.grok', 'skills')] },
    instructions: { project: (root) => [path.join(root, 'AGENTS.md'), path.join(root, 'CLAUDE.md')] },
    rules: { global: () => path.join(grokDir(), 'rules'), project: (root) => path.join(root, '.grok', 'rules') },
    memory: null,
    note: 'Grok keeps cross-session memory under ~/.grok/memory-v2 (run /memory in a chat to browse it); it also reads .agents/skills, .claude/skills and .cursor/skills',
  },
};

const agentOf = (id: unknown, am = 1) => {
  if (id === 'claude') return claudeOf(am);
  const a = Object.hasOwn(AGENTS, id as PropertyKey) && AGENTS[id as string];
  if (!a) throw new HttpError(400, 'which agent?');
  return a;
};
const NAME = /^[\w.\- ]{1,100}$/;
const nameOf = (n: unknown) => {
  const s = String(n ?? '').trim();
  if (!NAME.test(s) || /^\.+$/.test(s) || s.includes('..')) throw new HttpError(400, 'use letters, digits, spaces, - _ or .');
  return s;
};
const statOf = (p: string) => fsp.stat(p).catch(() => null);
const whereOf = (w: unknown) => {
  if (w !== 'global' && w !== 'project') throw new HttpError(400, 'global or project?');
  return w;
};
const needRoot = (root: string | null) => {
  if (!root) throw new HttpError(409, 'open a project first');
  return root;
};

async function describe(file: string) {
  const text = await fsp.readFile(file, 'utf8').catch(() => '');
  if (/\.toml$/i.test(file)) {
    const t = /^description\s*=\s*(["'])(.*)\1\s*$/m.exec(text);
    return t ? t[2].trim() : '';
  }
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const m = fm && /^description:\s*(.*)$/m.exec(fm[1]);
  return m ? m[1].replace(/^(["'])(.*)\1$/, '$2').trim() : '';
}
async function firstWins<T extends Md>(dirs: string[], read: (dir: string) => Promise<T[]>) {
  const seen = new Map<string, T>();
  for (const dir of dirs) for (const x of await read(dir)) if (!seen.has(x.name)) seen.set(x.name, x);
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}
async function skillsIn(dir: string) {
  const names = await fsp.readdir(dir).catch(() => []);
  const rows = await Promise.all(
    names.map(async (name) => {
      const abs = path.join(dir, name, 'SKILL.md');
      return (await statOf(abs))?.isFile() ? { name, abs, description: await describe(abs) } : null;
    }),
  );
  return (rows.filter(Boolean) as Skill[]).sort((a, b) => a.name.localeCompare(b.name));
}
async function mdIn(dir: string, ext = '.md') {
  const names = (await fsp.readdir(dir).catch(() => [])).filter((n) => n.toLowerCase().endsWith(ext));
  const stats = await Promise.all(names.map((n) => statOf(path.join(dir, n))));
  return names.flatMap((name, i) => (stats[i]?.isFile() ? [{ name, abs: path.join(dir, name) }] : [])).sort((a, b) => (a.name === 'MEMORY.md' ? -1 : b.name === 'MEMORY.md' ? 1 : a.name.localeCompare(b.name)));
}
const agentsIn = (ext: string) => async (dir: string): Promise<Agent[]> => Promise.all((await mdIn(dir, ext)).map(async (f) => ({ ...f, description: await describe(f.abs) })));
const PLUGIN_MANIFESTS = ['plugin.json', path.join('.antigravity-plugin', 'plugin.json'), path.join('.gemini-plugin', 'plugin.json')];
async function pluginsIn(dirs: string[]) {
  const seen = new Set<string>(), out: Plugin[] = [];
  for (const dir of dirs) {
    const names = await fsp.readdir(dir).catch(() => []);
    for (const id of names) {
      let abs = '';
      for (const rel of PLUGIN_MANIFESTS) {
        const p = path.join(dir, id, rel);
        if ((await statOf(p))?.isFile()) {
          abs = p;
          break;
        }
      }
      if (!abs || seen.has(abs)) continue;
      seen.add(abs);
      let name = id, disabled = false, description = '';
      const raw = await readJsonAsync(abs, null);
      if (typeof raw?.name === 'string' && raw.name.trim()) name = raw.name.trim();
      if (raw?.disabled === true) disabled = true;
      if (typeof raw?.description === 'string' && raw.description.trim()) description = raw.description.trim();
      out.push({ id, name, abs, disabled, description });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
async function firstOf(list: string[]) {
  for (const p of list) if ((await statOf(p))?.isFile()) return { abs: p, exists: true };
  return { abs: list[0], exists: false };
}
async function instructionOf(list: string[]) {
  const f = await firstOf(list);
  return f.exists ? f : { abs: list.find((p) => !/\.override\.md$/i.test(p)) || list[0], exists: false };
}
async function firstDir(list: string[]) {
  for (const p of list) if ((await statOf(p))?.isDirectory()) return p;
  return null;
}
const MD: FileKind = { ext: '.md', seed: (n) => `# ${n}\n\n` };
const extOf = (k: FileKind | undefined) => (k || MD).ext;
const withoutExt = (n: string, ext: string) => (n.toLowerCase().endsWith(ext) ? n.slice(0, -ext.length) : n);

const writeStarter = (abs: string, name: string) => fsp.writeFile(abs, `---\nname: ${name}\ndescription: \n---\n\n`);
async function takeOut(abs: string, label: string, forever: boolean) {
  if (forever) return fsp.rm(abs, { recursive: true, force: true });
  return moveAcross!(abs, path.join(archiveAt('agent setup'), `${stamp()} ${label}`));
}

const ROUTES: Routes = {
  'GET /api/setup': async (_b, q, root: string | null, _p, _R, am = 1) => {
    const id = q!.get('agent'), a = agentOf(id, am);
    const skills: Record<string, { dir: string | null; list: Skill[] }> = {};
    for (const w of ['global', 'project']) {
      const dirs = w === 'project' && !root ? [] : a.skills[w](root!);
      skills[w] = { dir: dirs[0] || null, list: await firstWins(dirs, skillsIn) };
    }
    let agents: Record<string, { dir: string | null; list: Agent[] }> | null = null;
    if (a.agents) {
      agents = {};
      for (const w of ['global', 'project']) {
        const dirs = w === 'project' && !root ? [] : a.agents[w](root!);
        agents[w] = { dir: dirs[0] || null, list: await firstWins(dirs, agentsIn(extOf(a.agentFile))) };
      }
    }
    const instructions: { which: string; abs: string; exists: boolean }[] = [];
    for (const w of ['global', 'project']) if (a.instructions[w] && (w === 'global' || root)) instructions.push({ which: w, ...(await instructionOf(a.instructions[w](root!))) });
    const ruleExt = extOf(a.ruleFile);
    const rules = a.rules?.global ? await mdIn(a.rules.global(root!), ruleExt) : [];
    const projectRules = a.rules?.project && root ? await mdIn(a.rules.project(root), ruleExt) : [];
    const ruleScopes = { global: !!a.rules?.global, project: !!(a.rules?.project && root) };
    const configs: { kind: string; label: string; about: string; which: string; abs: string; exists: boolean }[] = [];
    for (const c of a.configs || []) {
      for (const w of ['global', 'project']) {
        if (c.paths[w] && (w === 'global' || root)) configs.push({ kind: c.kind, label: c.label, about: c.about, which: w, ...(await firstOf(c.paths[w](root!))) });
      }
    }
    let plugins: Record<string, { dir: string | null; list: Plugin[] }> | null = null;
    if (a.plugins) {
      plugins = {};
      for (const w of ['global', 'project'] as const) {
        const dirs = w === 'project' && !root ? [] : a.plugins[w] ? a.plugins[w]!(root!) : [];
        plugins[w] = { dir: dirs[0] || null, list: dirs.length ? await pluginsIn(dirs) : [] };
      }
    }
    let memory: any = { note: a.note || '' };
    if (a.memory && root) {
      const dir = a.memory(root);
      memory = { dir, exists: !!(await statOf(dir))?.isDirectory(), files: await mdIn(dir) };
    } else if (a.globalMemory) {
      const dir = await firstDir(a.globalMemory());
      memory = { note: a.note || '', global: true, files: dir ? await mdIn(dir) : [] };
    }
    let account = null;
    if (id === 'claude') {
      const acc = accountInUse(am), h = homeOf(acc), list = items(acc);
      const mine = (n: string) => !!list.find((x) => x.name === n)?.shared;
      account = { id: acc.id, name: acc.dir ? accountName(acc) : 'main account', dir: h.dir, share: shareOf(acc), shared: { instructions: mine('CLAUDE.md'), rules: mine('rules'), skills: mine('skills'), memory: !h.own } };
    }
    return { agent: id, project: !!root, skills, instructions, rules, projectRules, hasRules: !!a.rules, ruleScopes, agents, configs, plugins, memory, account };
  },
  'POST /api/setup/skill': async ({ agent, where, name }, _q, root: string | null, _p, _R, am = 1) => {
    const a = agentOf(agent, am), n = nameOf(name), w = whereOf(where);
    const dirs = a.skills[w](w === 'project' ? needRoot(root) : root!), dir = path.join(dirs[0], n);
    if ((await statOf(dir)) || (await firstOf(dirs.map((d) => path.join(d, n, 'SKILL.md')))).exists) throw new HttpError(409, `there is a skill called ${n} already`);
    await fsp.mkdir(dir, { recursive: true });
    const abs = path.join(dir, 'SKILL.md');
    await writeStarter(abs, n);
    return { abs };
  },
  'POST /api/setup/agent': async ({ agent, where, name }, _q, root: string | null, _p, _R, am = 1) => {
    const a = agentOf(agent, am), w = whereOf(where);
    const ext = extOf(a.agentFile), n = withoutExt(nameOf(name), ext);
    const dirFn = a.agents?.[w];
    if (!dirFn) throw new HttpError(400, 'this agent has no agents folder');
    const files = dirFn(w === 'project' ? needRoot(root) : root!).map((d) => path.join(d, `${n}${ext}`)), abs = files[0];
    if ((await firstOf(files)).exists) throw new HttpError(409, `there is an agent called ${n} already`);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    if (a.agentFile) await fsp.writeFile(abs, a.agentFile.seed(n));
    else await writeStarter(abs, n);
    return { abs };
  },
  'POST /api/setup/plugin': async ({ agent, where, name }, _q, root: string | null, _p, _R, am = 1) => {
    const a = agentOf(agent, am), n = nameOf(name), w = whereOf(where);
    const dirFn = a.plugins?.[w];
    if (!dirFn) throw new HttpError(400, 'this agent has no plugins folder');
    const dirs = w === 'project' ? dirFn(needRoot(root)) : dirFn(root!);
    const dir = path.join(dirs[0], n);
    if (await statOf(dir)) throw new HttpError(409, `there is a plugin called ${n} already`);
    await fsp.mkdir(dir, { recursive: true });
    const abs = path.join(dir, 'plugin.json');
    await fsp.writeFile(abs, `{\n  "name": ${JSON.stringify(n)}\n}\n`);
    return { abs };
  },
  'POST /api/setup/file': async ({ agent, which, kind }, _q, root: string | null, _p, _R, am = 1) => {
    const a = agentOf(agent, am);
    let abs: string, seed = '';
    if (which === 'memory') {
      if (!a.memory) throw new HttpError(400, 'this agent keeps no memory files');
      abs = path.join(a.memory(needRoot(root)), 'MEMORY.md');
    } else if (kind) {
      const w = whereOf(which);
      const spec = a.configs?.find((c) => c.kind === kind);
      if (!spec?.paths[w]) throw new HttpError(400, 'this agent has no such file');
      abs = (await firstOf(spec.paths[w](w === 'project' ? needRoot(root) : root!))).abs;
      seed = spec.seed;
    } else {
      const w = whereOf(which);
      if (!a.instructions[w]) throw new HttpError(400, 'this agent has no such file');
      abs = (await instructionOf(a.instructions[w](w === 'project' ? needRoot(root) : root!))).abs;
    }
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    if (!(await statOf(abs))) await fsp.writeFile(abs, seed);
    return { abs };
  },
  'POST /api/setup/rule': async ({ agent, name, where }, _q, root: string | null, _p, _R, am = 1) => {
    const a = agentOf(agent, am);
    const w = where ? whereOf(where) : 'global';
    const dirFn = a.rules?.[w];
    if (!dirFn) throw new HttpError(400, 'this agent has no rules folder');
    const dir = dirFn(w === 'project' ? needRoot(root) : root!);
    const kind = a.ruleFile || MD, n = withoutExt(nameOf(name), kind.ext), abs = path.join(dir, `${n}${kind.ext}`);
    if (await statOf(abs)) throw new HttpError(409, `there is a rule called ${n} already`);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await fsp.writeFile(abs, kind.seed(n));
    return { abs };
  },
  'POST /api/setup/memory': async ({ name }, _q, root: string | null, _p, _R, am = 1) => {
    const n = nameOf(name).replace(/\.md$/i, ''), dir = claudeOf(am).memory!(needRoot(root));
    const file = `${n}.md`, abs = path.join(dir, file);
    if (file.toLowerCase() === 'memory.md' || (await statOf(abs))) throw new HttpError(409, `there is a memory called ${n} already`);
    await fsp.mkdir(dir, { recursive: true });
    await writeStarter(abs, n);
    const index = path.join(dir, 'MEMORY.md');
    const old = await fsp.readFile(index, 'utf8').catch(() => '');
    await fsp.writeFile(index, `${old}${old && !old.endsWith('\n') ? '\n' : ''}- [${n}](${file})\n`);
    return { abs };
  },
  'POST /api/setup/remove': async ({ agent, kind, where, name, abs: listed, forever }, _q, root: string | null, _p, _R, am = 1) => {
    const a = agentOf(agent, am);
    if (kind === 'skill') {
      const n = nameOf(name), w = whereOf(where);
      const found = await firstOf(a.skills[w](w === 'project' ? needRoot(root) : root!).map((d) => path.join(d, n, 'SKILL.md')));
      if (!found.exists) throw new HttpError(404, 'no such skill');
      return { ok: true, ...(await takeOut(path.dirname(found.abs), `${agent} skill ${n}`, !!forever)) };
    }
    if (kind === 'agent') {
      const n = nameOf(name), w = whereOf(where);
      const dirFn = a.agents?.[w];
      if (!dirFn) throw new HttpError(400, 'this agent has no agents folder');
      const found = await firstOf(dirFn(w === 'project' ? needRoot(root) : root!).map((d) => path.join(d, n)));
      if (!n.toLowerCase().endsWith(extOf(a.agentFile)) || !found.exists) throw new HttpError(404, 'no such agent');
      return { ok: true, ...(await takeOut(found.abs, `${agent} agent ${n}`, !!forever)) };
    }
    if (kind === 'plugin') {
      const n = nameOf(name), w = whereOf(where);
      const dirFn = a.plugins?.[w];
      if (!dirFn) throw new HttpError(400, 'this agent has no plugins folder');
      const dirs = w === 'project' ? dirFn(needRoot(root)) : dirFn(root!);
      let found = '';
      for (const baseDir of dirs) {
        const d = path.join(baseDir, n);
        if ((await statOf(d))?.isDirectory()) {
          found = d;
          break;
        }
      }
      if (!found) throw new HttpError(404, 'no such plugin');
      return { ok: true, ...(await takeOut(found, `${agent} plugin ${n}`, !!forever)) };
    }
    if (kind === 'rule') {
      const n = nameOf(name), w = whereOf(where), dirFn = a.rules?.[w];
      if (!dirFn) throw new HttpError(400, 'this agent has no rules folder');
      const abs = path.join(dirFn(w === 'project' ? needRoot(root) : root!), n);
      if (!n.toLowerCase().endsWith(extOf(a.ruleFile)) || !(await statOf(abs))?.isFile()) throw new HttpError(404, 'no such rule');
      return { ok: true, ...(await takeOut(abs, `${agent} rule ${n}`, !!forever)) };
    }
    if (kind === 'instructions' || kind === 'config') {
      const w = whereOf(where), at = w === 'project' ? needRoot(root) : root!;
      const files = kind === 'config' ? (a.configs || []).flatMap((c) => c.paths[w]?.(at) || []) : a.instructions[w]?.(at) || [];
      const abs = files.find((p) => p === listed);
      if (!abs || !(await statOf(abs))?.isFile()) throw new HttpError(404, 'no such file');
      return { ok: true, ...(await takeOut(abs, `${agent} ${w} ${path.basename(abs)}`, !!forever)) };
    }
    if (!a.memory && !(kind === 'memory' && a.globalMemory)) throw new HttpError(400, 'this agent keeps no memory files');
    const dir = a.memory ? a.memory(needRoot(root)) : await firstDir(a.globalMemory!());
    if (!dir) throw new HttpError(404, 'no memory here');
    if (kind === 'memories') {
      if (!(await statOf(dir))?.isDirectory()) throw new HttpError(404, 'no memory here');
      return { ok: true, ...(await takeOut(dir, `${agent} memory ${path.basename(root!)}`, !!forever)) };
    }
    if (kind !== 'memory') throw new HttpError(400, 'what to remove?');
    const n = nameOf(name), abs = path.join(dir, n);
    if (!/\.md$/i.test(n) || !(await statOf(abs))?.isFile()) throw new HttpError(404, 'no such memory');
    const out = await takeOut(abs, `${agent} memory ${n}`, !!forever);
    const index = path.join(dir, 'MEMORY.md');
    const text = await fsp.readFile(index, 'utf8').catch(() => null);
    if (text != null && n !== 'MEMORY.md') {
      const kept = text.split('\n').filter((l) => !l.includes(`](${n})`));
      await fsp.writeFile(index, kept.join('\n'));
    }
    return { ok: true, ...out };
  },
};

export { init, ROUTES };
