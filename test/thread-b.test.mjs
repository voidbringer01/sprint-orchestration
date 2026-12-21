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
  const drafts = releaseDrafts([{ key: 'A', done: true, repos: ['api', 'ui'], release: 'Download', events: [{ kind: 'build' }, { kind: 'jenkins' }] },
    { key: 'B', done: false, release: 'Pending', events: [] }]);
  assert.equal(drafts['CHANGELOG.md'].match(/Download/g).length, 2);
  assert.doesNotMatch(drafts['CHANGELOG.md'], /Pending/);
  assert.match(drafts['retro.md'], /build 1, CI 1/);
  const rows = [{ line: 'Download', to: 'both' }, { line: 'Timeout', to: 'operator' }, { line: 'Secret', to: 'internal' }];
  assert.equal(audienceNotes(rows, 'customer'), 'Download');
  assert.equal(audienceNotes(rows, 'operator'), 'Download\nTimeout');
});

test('handover keeps only reviewed fields and rejects credential-shaped text', async () => {
  const { handover } = await import('../public/ws/sprint/handover.js');
  for (const plan of ['{"password": "example"}', "'passwd': 'sample'", 'Bearer abc.def', 'API_KEY = value']) {
    assert.throws(() => handover({ format: 'hq-1', plan, decision: '', revision: '' }), /credentials/);
  }
  const data = { format: 'hq-1', decision: 'All pages', plan: '', revision: 'abc' };
  assert.deepEqual(handover({ ...data, evidence: 'Customer email', transcript: 'raw' }), data);
  assert.throws(() => handover({ ...data, plan: 'token=secret' }));
});

test('wiki freshness compares the session cache without overwriting it and reports offline', async t => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createWikiViews } = await import('../lib/services/wiki.mjs');
  const { sprintDir } = await import('../lib/project.mjs');
  const hq = mkdtempSync(join(tmpdir(), 'hq-cache-'));
  t.after(() => rmSync(hq, { recursive: true, force: true }));
  mkdirSync(join(hq, sprintDir(1)));
  writeFileSync(join(hq, sprintDir(1), 'A-1-pages.json'), JSON.stringify([{ id: '1', title: 'Retention', url: 'https://example.org' }]));
  let version = 1;
  const views = createWikiViews({ hq, trackVersions: () => true, sprints: () => [], wiki: () => ({ configured: () => !!version,
    page: (_, opts) => ({ title: 'Retention', version: opts?.fresh ? version : 1, markdown: (opts?.fresh ? version : 1) + ' days' }) }) });
  await views.copies(1, 'A-1');
  version = 2;
  await views.copies(1, 'A-1');
  assert.match((await views.freshness(1, 'A-1'))[0].diff, /1 days.*2 days/);
  version = 0;
  assert.equal((await views.freshness(1, 'A-1'))[0].state, 'unverified');
});

test('decision dates and IDs survive Markdown, literal matches remain suggestions', async () => {
  const { decisionEntry, parseDecisions } = await import('../lib/decisions.mjs');
  const { decisionLinks } = await import('../lib/services/decisions.mjs');
  const [d] = parseDecisions(decisionEntry({ decision: 'Export all pages', date: '2026-01-01', id: 'D1', owner: 'Product', revisit: '2026-12-01' }));
  assert.equal(d.revisit, '2026-12-01');
  assert.equal(d.owner, 'Product');
  assert.deepEqual(decisionLinks(d, [{ testPlanPath: 'test.md', testPlan: '[D1]', releasePath: 'support.md', release: d.decision }]),
    [{ path: 'test.md', confirmed: true }, { path: 'support.md', confirmed: false }]);
});

test('backup inspection reports a missing idea plan without running restored scripts', async t => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { inspectBackup } = await import('../scripts/check-backup.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'backup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'product', 'ideas'), { recursive: true });
  writeFileSync(join(dir, 'product', 'ideas', 'idea.md'), '## Tickets\n~~~json\n[{"key":"DEMO-L1"},{"key":"DEMO-120"},{"key":"DEMO-L3"}]\n~~~');
  writeFileSync(join(dir, 'server.mjs'), 'throw Error("unexpected execution")');
  mkdirSync(join(dir, 'board'));
  writeFileSync(join(dir, 'board', 'done-2026-12.md'), '| Ticket | Plan |\n|---|---|\n| DEMO-L3 | [plan](DEMO-L3.md) |\n');
  writeFileSync(join(dir, 'board', 'DEMO-L3.md'), 'Archived');
  const report = inspectBackup(dir);
  assert.deepEqual(report.issues, ['product/ideas/idea.md unresolved DEMO-L1']);
  assert.match(report.info[0], /DEMO-120/);
  assert.equal(report.plans, 1);
});
