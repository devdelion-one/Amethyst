import { madeStep } from './actions.ts';
import { ask } from '../base/dialog.ts';
import { barMenu } from '../base/controls.ts';
import { tell } from '../base/notify.ts';
import { isOff, onPref } from '../base/prefs.ts';
import { api, atWs, projectOf, S } from '../base/model.ts';
import { page } from '../base/page.ts';
import { $, ago, parentOf, setSave, showErr } from '../base/util.ts';
import { esc } from '../base/text.ts';
import { gem, NAMES } from '../base/kinds.ts';
import { archiveTop } from './archlook.ts';
import { shows } from './tabs.ts';
import { plural, upFirst } from '../base/words.ts';

export async function loadArchive() {
  try {
    S.archive = (await api('GET', '/api/archive')).items;
  } catch (e) {
    S.archive = [];
    showErr(e);
  }
  renderArchive();
}

const topLabel = () => (atWs() ? 'WORKSPACE' : `${projectOf(S.pid)?.name || 'project'} · top level`);

function renderArchive() {
  if (!shows('archive')) return;
  const groups = [
    ['folder', `<i class="g">${gem('folder')}</i> ${NAMES.folder}`, `${upFirst(NAMES.folder)} come back with everything that was inside them.`],
    ['thought', `<i class="g">${gem('file')}</i> files`, ''],
  ];
  let h = archiveTop();
  for (const [type, title, hint] of groups) {
    const list = S.archive.filter((a) => a.type === type);
    h += `<div class="box arc-grp"><span class="bt">${title} <i>· ${list.length}</i></span>${hint && list.length ? `<div class="arc-hint">${hint}</div>` : ''}`;
    h += list.length
      ? list
          .map((a) => {
            const was = a.known ? a.from.split('/').slice(0, -1).join(' › ') || topLabel() : 'unknown (old trash)';
            const info = [type === 'folder' ? `${plural(a.count, 'file')}` : a.board ? 'board' : 'file', `archived ${ago(a.at)}`].filter(Boolean).join(' · ');
            return `<div class="arc-row">
              <i class="gl">${gem(type === 'folder' ? 'folder' : a.board ? 'board' : 'file')}</i>
              <span class="arc-main"><span class="tt">${esc(a.title)}</span><span class="pv">${esc(info)}</span>
              <span class="arc-was">was in <b>${esc(was)}</b>${a.lost ? ` <em>· that place is gone, so it goes to ${esc(topLabel())}</em>` : ''}</span></span>
              <button class="outline" data-arcback="${esc(a.id)}">restore</button>
              <button class="danger" data-arcpurge="${esc(a.id)}">delete</button>
            </div>`;
          })
          .join('')
      : `<div class="empty">None archived.</div>`;
    h += `</div>`;
  }
  $('#archive').innerHTML = h;
}

const noArcShow = () => $('#archive').classList.toggle('no-show', isOff('archive:off', 'show'));
noArcShow();
onPref('archive:off', noArcShow);
barMenu('#archive', 'archive', { order: false });

$<HTMLElement>('#archive').addEventListener('click', async (e) => {
  const disk = (e.target as HTMLElement).closest<HTMLElement>('.arc-disk');
  if (disk) {
    if (!S.archive.length) return tell(disk, { title: 'Nothing is archived here', ms: 2500 });
    return void api('POST', '/api/archive/show', {}).catch(showErr);
  }
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-arcback],[data-arcpurge]');
  if (!b) return;
  const a = S.archive.find((x) => x.id === (b.dataset.arcback || b.dataset.arcpurge));
  if (!a) return;
  try {
    if (b.dataset.arcback) {
      const r = await api('POST', '/api/restore', { id: a.id });
      if (r.path) madeStep(`restored “${a.title}”`, r.path);
      setSave(`restored “${a.title}” → ${parentOf(r.path) ? parentOf(r.path).split('/').join(' › ') : topLabel()}`);
    } else {
      const what = a.type === 'folder' ? `the folder “${a.title}” and its ${a.count} file(s)` : `“${a.title}”`;
      if (!(await ask({ title: 'delete for good', text: `Delete ${what} for good? This can't be undone.`, confirm: true }))) return;
      await api('POST', '/api/purge', { id: a.id });
      setSave(`deleted “${a.title}” for good`);
    }
  } catch (err) {
    showErr(err);
  }
  page.reload();
});
