import os from 'os';
import path from 'path';

export const configDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
export const claudeDirs = () => [...new Set([configDir(), path.join(os.homedir(), '.claude')].map((d) => path.resolve(d)))];
export const codexDir = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
export const grokDir = () => process.env.MIND_GROK_HOME || process.env.GROK_HOME || path.join(os.homedir(), '.grok');
export const copilotDir = () => process.env.MIND_COPILOT_HOME || process.env.COPILOT_HOME || path.join(os.homedir(), '.copilot');
export const geminiDir = () => process.env.GEMINI_HOME || path.join(os.homedir(), '.gemini');
