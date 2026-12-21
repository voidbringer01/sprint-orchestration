import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comparison, ruleConflicts } from '../public/ws/sprint/retrospective.js';

test('only compare matched versions, models and difficulty with reviewed controls', () => {
  const first = { model: 'A', difficulty: 'small', check: 'edge cases', version: '1', result: 'miss' };
  const rows = [1, 2, 3].map(id => ({ ...first, id, caseId: id }));
  assert.equal(comparison(rows)[0].control, false);
  rows.push({ ...rows[0], id: 4, version: '2', result: 'pass' }, { ...rows[1], id: 5, result: 'clean' },
    { ...rows[0], model: 'B' }, { ...rows[0], difficulty: 'large' });
  const groups = comparison(rows);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].repeated, true);
  assert.equal(groups[0].control, true);
  assert.deepEqual(groups[0].paired.map(r => r.id), [1, 4]);
});

test('a later decision suggests reviewing a learned export rule', () => {
  const note = { learned: true, date: '2026-01-01', decision: 'Export visible page only' };
  const later = { date: '2026-02-02', decision: 'Export all pages' };
  assert.deepEqual(ruleConflicts([note, later]), [[note, later]]);
  assert.deepEqual(ruleConflicts([later, note]), []);
});

test('release notes include completed repos and separate operator-only details', async () => {
  const { releaseDrafts } = await import('../lib/review.mjs');
  const { audienceNotes } = await import('../public/ws/sprint/release-drafts.js');
  const drafts = releaseDrafts([{ key: 'A', done: true, repos: ['api', 'ui'], release: 'Download', events: [{ kind: 'build' }] },
    { key: 'B', done: false, release: 'Pending', events: [] }]);
  assert.equal(drafts['CHANGELOG.md'].match(/Download/g).length, 2);
  assert.doesNotMatch(drafts['CHANGELOG.md'], /Pending/);
  assert.match(drafts['retro.md'], /build 1/);
  const rows = [{ line: 'Download', to: 'both' }, { line: 'Timeout', to: 'operator' }, { line: 'Secret', to: 'internal' }];
  assert.equal(audienceNotes(rows, 'customer'), 'Download');
  assert.equal(audienceNotes(rows, 'operator'), 'Download\nTimeout');
});
