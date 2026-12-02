import { api } from './model.ts';
import { quietly, showErr } from './util.ts';
import type { Tools } from './drive.ts';

export type AppSettings = { archive?: string; default?: string; browser?: string; worktrees?: string; worktreesDefault?: string; tools?: Tools };

let now: AppSettings | null = null, fresh = false;

export function appSettings(drawn?: () => void): AppSettings | null {
  if (!fresh) {
    fresh = true;
    const got = api('GET', '/api/settings').then((r: AppSettings) => {
      now = r;
      drawn?.();
    });
    if (drawn) got.catch(showErr);
    else quietly(got);
  }
  return now;
}
export const readAgain = () => void (fresh = false);
export async function putSettings(body: Record<string, unknown>): Promise<AppSettings> {
  now = { ...now, ...(await api('PUT', '/api/settings', body)) };
  return now!;
}
