import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setInstance } from '../lib/project.mjs';
import { createSprints } from '../lib/services/sprints.mjs';

const readme = (title, ...tickets) => `# ${title}\n\n| Ticket | Title | Status |\n|---|---|---|\n${tickets.map(t => `| ${t} | Work | open |\n`).join('')}`;

function workspace(t, options = {}) {
  const hq = mkdtempSync(join(tmpdir(), 'hq-sprints-'));
  t.after(() => rmSync(hq, { recursive: true, force: true }));
  const write = (dir, text) => { mkdirSync(join(hq, dir), { recursive: true }); writeFileSync(join(hq, dir, 'README.md'), text); };
  const plans = createSprints({ hq, root: () => hq, watched: () => false, featureOn: () => false, tracker: () => null, today: () => '2026-03-02',
    promptContext: () => ({ hq, worktreeRoot: hq, tracker: null, ci: 'CI', today: '2026-03-02' }),
    httpError: (status, message) => Object.assign(new Error(message), { status }), ...options });
  return { hq, write, plans };
}

test('sprints are newest first by number, and a ticket on two boards belongs to the newest', t => {
  const { write, plans } = workspace(t);
  assert.deepEqual(plans.sprints(), []);
  write('sprint-9', readme('Sprint 9 · 2026-01-01 → 2026-01-14', 'DEMO-1', 'DEMO-2'));
  write('sprint-10', readme('Sprint 10 · 2026-01-15 → 2026-01-28', 'DEMO-2'));
  write('sprint-notes', '');
  assert.deepEqual(plans.sprints(), [10, 9]);
  assert.deepEqual(['DEMO-1', 'DEMO-2', 'DEMO-3'].map(plans.sprintForKey), [9, 10, undefined]);
  assert.equal(plans.ticketOf('DEMO-2').sprint.n, 10);
  assert.equal(plans.ticketOf('DEMO-3'), null);
  assert.deepEqual(['2026-01-20', '2026-01-14', '2025-01-01'].map(day => plans.sprintOn(day).n), [10, 9, 10]);
});

test('a parsed sprint is kept only while the plans are watched, until forget()', t => {
  let watched = false;
  const { write, plans } = workspace(t, { watched: () => watched });
  const title = () => plans.loadSprint(1).title;
  write('sprint-1', readme('One'));
  assert.equal(title(), 'One');
  write('sprint-1', readme('Two'));
  assert.equal(title(), 'Two', 'not watched: read again');
  watched = true;
  title();
  write('sprint-1', readme('Three'));
  assert.equal(title(), 'Two');
  assert.equal(plans.readSprint(1).title, 'Three', 'readSprint always reads');
  plans.forget();
  assert.equal(title(), 'Three');
});

test('the next sprint starts when the newest ends and is as long', t => {
  const { write, plans } = workspace(t);
  const dates = q => { const { n, start, end, prev, exists } = plans.sprintPlan(q); return { n, start, end, prev, exists }; };
  assert.deepEqual(dates({}), { n: 1, start: '2026-03-02', end: '2026-03-16', prev: null, exists: false });
  write('sprint-4', readme('Sprint 4 · 2026-03-02 → 2026-03-23'));
  assert.deepEqual(dates({}), { n: 5, start: '2026-03-23', end: '2026-04-13', prev: 4, exists: false });
  assert.deepEqual(dates({ num: '4', start: '2026-05-01', end: 'soon' }), { n: 4, start: '2026-05-01', end: '2026-04-13', prev: 4, exists: true });
  for (const num of ['x', '0', '1.5', '10000']) assert.throws(() => plans.sprintPlan({ num }), e => e.status === 400, num);
});

test('a Kanban board is sprint 1 and has no dates', t => {
  const { write, plans } = workspace(t);
  write('sprint-7', readme('Sprint 7'));
  t.after(() => setInstance());
  setInstance({ method: 'kanban' });
  assert.deepEqual(plans.sprints(), []);
  write('board', readme('Board since 2026-01-01', 'DEMO-5'));
  assert.deepEqual(plans.sprints(), [1]);
  assert.equal(plans.sprintForKey('DEMO-5'), 1);
  assert.equal(plans.loadSprint(1).start, undefined);
});
