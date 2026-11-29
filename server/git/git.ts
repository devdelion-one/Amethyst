import type { Routes } from '../../public/base/types.ts';
import { hands, dirOf, touched } from './status.ts';
import { ROUTES as REPOS } from './repos.ts';
import { ROUTES as COMMIT } from './commit.ts';
import { ROUTES as SYNC } from './sync.ts';
import { ROUTES as BRANCHES } from './branches.ts';
import { ROUTES as HISTORY } from './history.ts';
import { pickedRoutes } from '../base/gitrepo.ts';

function init(o: Partial<typeof hands>) {
  Object.assign(hands, o);
}

const WHOLE = new Set(['GET /api/git/repos', 'POST /api/git/init', 'POST /api/git/clone', 'GET /api/git/identity', 'POST /api/git/identity', 'GET /api/git/doing', 'POST /api/git/cancel']);
const MOVES = new Set(['POST /api/git/sync', 'POST /api/git/branch', 'POST /api/git/pull', 'POST /api/git/abort', 'POST /api/git/continue', 'POST /api/git/take', 'POST /api/git/discard', 'POST /api/git/stash', 'POST /api/git/undo', 'POST /api/git/revert', 'POST /api/git/pick', 'POST /api/git/reset', 'POST /api/git/try', 'POST /api/git/squash', 'POST /api/git/skip']);
const HOOKED = new Map([
  ['POST /api/git/commit', 'a commit'],
  ['POST /api/git/fetch', 'a fetch'],
  ['POST /api/git/pull', 'a pull'],
  ['POST /api/git/push', 'a push'],
  ['POST /api/git/sync', 'a sync'],
  ['POST /api/git/branch', 'a branch change'],
  ['POST /api/git/abort', 'an abort'],
  ['POST /api/git/skip', 'a skip'],
  ['POST /api/git/continue', 'a continue'],
  ['POST /api/git/tag', 'a tag'],
]);
const PARTS: Routes = { ...REPOS, ...COMMIT, ...SYNC, ...BRANCHES, ...HISTORY };
const ROUTES: Routes = pickedRoutes(PARTS, (a) => hands.chatRoot(a), WHOLE, HOOKED);

export { ROUTES, MOVES, HOOKED, init, dirOf, touched };
