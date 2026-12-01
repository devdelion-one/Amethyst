import { api, atWs, mode, projectOf, S } from '../base/model.ts';
import { notify } from '../base/notify.ts';
import { page } from '../base/page.ts';
import { place as putIn } from '../base/place.ts';
import { agents, onAgents } from '../base/stream.ts';
import type { Agent } from '../base/stream.ts';
import type { ChatPlace, ChatSpot } from '../base/types.ts';
import { AM, quietly } from '../base/util.ts';
import { WIN } from '../base/windows.ts';
import { addText } from '../chat/chat.ts';
import { setOn } from '../decks/sets.ts';
import { decks } from '../decks/decks.ts';
import { openAgent } from './frames.ts';
import { setMode } from './modes.ts';
import { onPlace, onSwitched } from './places.ts';

const onScreen = (): [string | null, string | null] => (mode() === 'editor' ? [null, null] : [mode(), setOn(mode())]);

const landed = new Set<string>();
function land() {
  if (WIN !== 1 || atWs() || S.switching) return;
  for (const a of agents.all.values()) {
    const p = a.place;
    if (!p || a.kind !== 'chat' || (a.am || 1) !== AM || a.status === 'ended' || landed.has(a.id + ':' + p.at)) continue;
    if (!p.go && (a.pid || '') !== S.pid) continue;
    landed.add(a.id + ':' + p.at);
    void landChat(a, p);
  }
}
async function landChat(a: Agent, p: ChatPlace) {
  try {
    if (p.go && (a.pid || '') !== S.pid) {
      if (!a.pid || !projectOf(a.pid)) return;
      await page.switchLevel(a.pid);
      if (S.pid !== a.pid) return;
    }
    if (p.ed != null) await putChat(a, p, p.go);
    else {
      putIn(a.id, { in: 'orch' });
      if (p.go) {
        setMode('orch');
        requestAnimationFrame(() => decks.open('orch', setOn('orch'), a.id));
      } else if (mode() === 'orch') decks.refresh(...onScreen());
    }
    if (p.go && p.from !== AM) notify(`Moved here from Amethyst ${p.from}. It kept running.`, { ms: 4000 });
  } finally {
    quietly(api('PUT', '/api/agent/owner', { id: a.id, done: p.at }, a.pid ?? S.pid));
  }
}
onAgents(land);
const drafted = new Set<string>();
function takeDrafts() {
  if (WIN !== 1) return;
  for (const a of agents.all.values()) {
    const d = a.draft;
    if (!d || a.kind !== 'chat' || (a.am || 1) !== AM || drafted.has(a.id + ':' + d.at)) continue;
    drafted.add(a.id + ':' + d.at);
    addText(a.id, d.text);
    quietly(api('POST', '/api/chats/draft', { id: a.id, done: d.at }, a.pid ?? S.pid));
  }
}
onAgents(takeDrafts);
const reviewed = new Set<string>();
function takeReviews() {
  if (WIN !== 1) return;
  for (const a of agents.all.values()) {
    const r = a.review;
    if (!r || a.kind !== 'chat' || (a.am || 1) !== AM || reviewed.has(a.id + ':' + r.at)) continue;
    reviewed.add(a.id + ':' + r.at);
    page.review?.(a.id, r.path);
    quietly(api('POST', '/api/chats/review', { id: a.id, done: r.at }, a.pid ?? S.pid));
  }
}
onAgents(takeReviews);
async function putChat(a: Agent, p: ChatSpot, go: boolean) {
  if (p.ed != null) return openAgent(a, p.ed === '+' ? 'new' : p.ed, go);
  putIn(a.id, { in: 'orch' });
  if (go) {
    setMode('orch');
    requestAnimationFrame(() => decks.open('orch', setOn('orch'), a.id));
  } else if (mode() === 'orch') decks.refresh(...onScreen());
}
onPlace(land);
onSwitched(land);
