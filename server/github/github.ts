import type { Routes } from '../../public/base/types.ts';
import { pickedRoutes } from '../base/gitrepo.ts';
import { ROUTES as PRS, hands as prHands } from './prs.ts';
import { ROUTES as REVIEW } from './review.ts';
import { ROUTES as ISSUES, starts } from './issues.ts';
import { ROUTES as ACCOUNT, WHOLE } from './account.ts';
import { startWatch, look } from './watch.ts';

const hands = {
  chatRoot: (_a: { by?: unknown; key?: unknown }): string | null => null,
  ask: prHands.ask,
  show: prHands.show,
  napIn: prHands.napIn,
  roots: (): string[] => [],
  addProject: starts.addProject,
  newChat: starts.newChat,
};
function init(o: Partial<typeof hands>) {
  Object.assign(hands, o);
  starts.addProject = hands.addProject;
  starts.newChat = hands.newChat;
  prHands.ask = hands.ask;
  prHands.show = hands.show;
  prHands.napIn = hands.napIn;
  if (!process.env.MIND_FAKE_GH) startWatch(() => hands.roots());
}

const MOVES = new Set(['POST /api/gh/pr/checkout', 'POST /api/gh/pr/tidy', 'POST /api/gh/fork', 'POST /api/gh/issue/start']);
const HOOKED = new Map([
  ['POST /api/gh/pr', 'a push for a pull request'],
  ['POST /api/gh/pr/merge', 'a pull request merge'],
  ['POST /api/gh/release', 'a release push'],
  ['POST /api/gh/pr/checkout', 'a pull request checkout'],
  ['POST /api/gh/issue/start', 'a branch for an issue'],
]);
const PARTS: Routes = {
  ...PRS,
  ...REVIEW,
  ...ISSUES,
  ...ACCOUNT,
  'POST /api/gh/watch': async (_b, _q, root: string | null) => {
    if (!root || !process.env.MIND_FAKE_GH) return { ok: false };
    await look(root);
    return { ok: true };
  },
};
const ROUTES: Routes = pickedRoutes(PARTS, (a) => hands.chatRoot(a), WHOLE, HOOKED);

export { ROUTES, MOVES, HOOKED, init };
