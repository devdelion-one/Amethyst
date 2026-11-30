import type { Routes } from '../base/http.ts';
import { pickedRoutes } from '../base/gitrepo.ts';
import { hands } from './hands.ts';
import { ROUTES as PRS } from './prs.ts';
import { ROUTES as REVIEW } from './review.ts';
import { ROUTES as ISSUES } from './issues.ts';
import { ROUTES as ACCOUNT, WHOLE } from './account.ts';
import { startWatch, look } from './watch.ts';
import { hasFakeGh } from './host.ts';

function init(o: Partial<typeof hands>) {
  Object.assign(hands, o);
  if (!hasFakeGh()) startWatch(() => hands.roots());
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
    if (!root || !hasFakeGh()) return { ok: false };
    await look(root);
    return { ok: true };
  },
};
const ROUTES: Routes = pickedRoutes(PARTS, (a) => hands.chatRoot(a), WHOLE, HOOKED);

export { ROUTES, MOVES, HOOKED, init };
