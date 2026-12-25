import fs from 'fs';

export const fakeNoV6 = () => !!process.env.MIND_FAKE_NO_V6;
export const fakeExdev = () => !!process.env.MIND_FAKE_EXDEV;
export const fakeLeft = () => !!process.env.MIND_FAKE_LEFT;
export const fakeExplorer = () => process.env.MIND_FAKE_EXPLORER || '';
export const recordExplorer = (line: string): Promise<{ ok: true }> | null => {
  const file = fakeExplorer();
  return file ? fs.promises.appendFile(file, line).then(() => ({ ok: true as const })) : null;
};
export const fakeGh = () => process.env.MIND_FAKE_GH || '';
export const fakeGhAccounts = () => process.env.MIND_FAKE_GH_ACCOUNTS || '';
export const fakeTerminal = (id: 'claude' | 'antigravity') => (id === 'claude' ? process.env.MIND_FAKE_CLAUDE : process.env.MIND_FAKE_AGY) || '';
