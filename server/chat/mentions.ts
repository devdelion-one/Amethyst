import fs from 'fs';
import path from 'path';
import * as live from '../base/live.ts';
import type { Live } from '../base/live.ts';
import { cfg, codeOf, inScope } from './drive/caller.ts';
import { CODE } from '../../public/base/codes.ts';
import { agentMentionsIn } from '../../public/base/agentmentions.ts';
import type { Chat, Queued } from './chat.ts';

const CHAT_CODE_RE = /(?<!\S)@([A-Za-z]\d{2})(?=[.,;:!?)]*(?:\s|$))/g;

export function delegatedText(c: Chat, msg: Queued, cwd: string): string {
  if (!msg.text || msg.from || msg.text.startsWith('/')) return msg.text;
  if ((live.get(c.id) as Live | undefined)?.under) return msg.text;
  if (!cfg.settings().chats) return msg.text;
  const isFile = (rel: string) => {
    try {
      return fs.existsSync(path.resolve(cwd, rel));
    } catch {
      return false;
    }
  };
  const seenAgents = new Set<string>();
  const mentioned = agentMentionsIn(msg.text, { isFile }).filter((m) => {
    if (seenAgents.has(m.token)) return false;
    seenAgents.add(m.token);
    return true;
  });
  const me = live.get(c.id) as Live | undefined;
  const scope = { pid: me?.pid || '', root: cwd };
  const openChats = (live.all() as Live[]).filter((a) => a.id !== c.id && a.status !== 'ended' && inScope(scope)(a));
  const seenCodes = new Set<string>();
  const chats: { code: string; title: string }[] = [];
  for (const m of msg.text.matchAll(CHAT_CODE_RE)) {
    if (!CODE.exec(m[1])) continue;
    const code = m[1].toUpperCase();
    if (seenCodes.has(code)) continue;
    const hit = openChats.find((a) => codeOf(a.id) === code);
    if (!hit) continue;
    seenCodes.add(code);
    chats.push({ code, title: hit.title || '' });
  }
  if (!mentioned.length && !chats.length) return msg.text;
  const isMcp = c.agent === 'antigravity';
  const lines: string[] = ['[Amethyst delegation]', 'The user mentioned other agents or chats to coordinate with for this request:'];
  let hasSub = false;
  let hasChat = chats.length > 0;
  for (const m of mentioned) {
    const desc = [m.agentWord, m.model && `model ${m.model}`, m.effort && `${m.effort} effort`, m.run === 'chat' && 'full Orchestration chat'].filter(Boolean).join(', ');
    if (m.run === 'chat') {
      hasChat = true;
      if (isMcp) {
        const modelArg = m.model ? `, model: "${m.model}"` : '';
        const effortArg = m.effort ? `, effort: "${m.effort}"` : '';
        const cliFlags = `${m.model ? ` --model ${m.model}` : ''}${m.effort ? ` --effort ${m.effort}` : ''}`;
        lines.push(`- ${m.raw} (${desc}): call mcp_amethyst_chat_new(agent: "${m.agent}"${modelArg}${effortArg}, text: "<task>"), then mcp_amethyst_chat_wait and mcp_amethyst_chat_read (or run \`amethyst chat new "<task>" --agent ${m.agent}${cliFlags}\`, \`amethyst chat wait <CODE>\`, \`amethyst chat read <CODE>\`).`);
      } else {
        const cliFlags = `${m.model ? ` --model ${m.model}` : ''}${m.effort ? ` --effort ${m.effort}` : ''}`;
        lines.push(`- ${m.raw} (${desc}): run \`amethyst chat new "<task>" --agent ${m.agent}${cliFlags}\`, wait with \`amethyst chat wait <CODE>\`, and read its answer with \`amethyst chat read <CODE>\` (follow up with \`amethyst chat send <CODE> "<task>"\`).`);
      }
    } else {
      hasSub = true;
      if (isMcp) {
        const modelArg = m.model ? `, model: "${m.model}"` : '';
        const effortArg = m.effort ? `, effort: "${m.effort}"` : '';
        const cliFlags = `${m.model ? ` --model ${m.model}` : ''}${m.effort ? ` --effort ${m.effort}` : ''}`;
        lines.push(`- ${m.raw} (${desc}): call mcp_amethyst_agent_run(agent: "${m.agent}", prompt: "<task>"${modelArg}${effortArg}) or run \`amethyst agent run ${m.agent} "<task>"${cliFlags}\`.`);
      } else {
        const cliFlags = `${m.model ? ` --model ${m.model}` : ''}${m.effort ? ` --effort ${m.effort}` : ''}`;
        lines.push(`- ${m.raw} (${desc}): run \`amethyst agent run ${m.agent} "<task>"${cliFlags}\`.`);
      }
    }
  }
  for (const ch of chats) {
    const label = ch.title ? ` (${ch.title})` : '';
    if (isMcp) lines.push(`- @${ch.code}${label}: use mcp_amethyst_chat_read / mcp_amethyst_chat_send / mcp_amethyst_chat_wait (or \`amethyst chat read ${ch.code}\`).`);
    else lines.push(`- @${ch.code}${label}: use \`amethyst chat read ${ch.code}\`, \`amethyst chat send ${ch.code} "<task>"\`, \`amethyst chat wait ${ch.code}\`.`);
  }
  if (hasSub) {
    lines.push(isMcp ? 'Use agent_send / agent_wait for subagent follow-ups or parallel runs.' : 'Use `amethyst agent send` / `amethyst agent wait` (with `--background` for parallel work) for subagent follow-ups.');
  }
  if (hasChat) {
    lines.push(isMcp ? 'Use chat_send / chat_wait / chat_read for Orchestration chat follow-ups.' : 'Use `amethyst chat send` / `amethyst chat wait` / `amethyst chat read` for Orchestration chat follow-ups.');
  }
  lines.push('Pass each delegated agent or chat a self-contained brief because it has no memory of this chat.');
  lines.push('Run dependent steps sequentially (e.g., review, fix, then build/verify) and independent steps in parallel, then summarize the outcome.');
  return `${msg.text}\n\n${lines.join('\n')}`;
}
