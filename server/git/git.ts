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

const WHOLE = new Set(['GET /api/git/repos', 'POST /api/git/init', 'POST /api/git/login', 'POST /api/git/clone', 'GET /api/gh/repos', 'GET /api/git/identity', 'POST /api/git/identity', 'GET /api/git/doing', 'POST /api/git/cancel']);
const PARTS: Routes = { ...REPOS, ...COMMIT, ...SYNC, ...BRANCHES, ...HISTORY };
const ROUTES: Routes = pickedRoutes(PARTS, (a) => hands.chatRoot(a), WHOLE);

export { ROUTES, init, dirOf, touched };
