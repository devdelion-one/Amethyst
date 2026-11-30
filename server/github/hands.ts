import { HttpError } from '../base/http.ts';

export interface Hands {
  chatRoot: (a: { by?: unknown; key?: unknown }) => string | null;
  ask: (text: string, o: { system?: string; agent?: unknown; model?: unknown; clean?: (said: string) => string }) => Promise<string>;
  show: (dir: string, ev: Record<string, unknown>) => boolean;
  napIn: (dir: string) => Promise<unknown>;
  roots: () => string[];
  addProject: (dir: string, name: string, from: Record<string, unknown>) => Promise<{ id: string; name: string } | null>;
  newChat: (pid: string, body: Record<string, unknown>, am: number) => Promise<{ chat?: string }>;
}

export const hands: Hands = {
  chatRoot: () => null,
  ask: async () => {
    throw new HttpError(503, 'The chats are not ready yet.');
  },
  show: () => false,
  napIn: async () => {},
  roots: () => [],
  addProject: async () => null,
  newChat: async () => {
    throw new HttpError(503, 'The chats are not ready yet.');
  },
};
