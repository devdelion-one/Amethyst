import { AGENTS } from './agents.ts';

export const WRITERS = AGENTS.filter((a) => a.writer).map((a) => a.id);
