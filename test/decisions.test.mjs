import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addDecision, addLearned, newLearned, parseDecisions } from '../lib/decisions.mjs';
import { createDecisions } from '../lib/services/decisions.mjs';

test('a decision and a learned note round-trip through the file', () => {
  let md = addDecision('', 'DEMO-1', { date: '2026-12-18', decision: 'Stream the export', why: 'Large\ncustomers', alternatives: '' });
  md = addDecision(md, 'DEMO-1', { date: '2026-12-19', decision: 'Run integration tests with -Plocal', learned: true });
  assert.match(md, /^# DEMO-1 decisions/);
  assert.deepEqual(parseDecisions(md), [
    { date: '2026-12-18', learned: false, decision: 'Stream the export', why: 'Large customers', alternatives: '' },
    { date: '2026-12-19', learned: true, decision: 'Run integration tests with -Plocal', why: '', alternatives: '' },
  ]);
});

test('learned notes go under one Learned section, skipping ones already there', () => {
  const md = '# Rules\n\n## Learned\n\n- Old note\n\n## Other\n\ntext\n';
  assert.deepEqual(newLearned(md, ['Old note', 'New note', 'New note']), ['New note']);
  assert.equal(addLearned(md, ['Old note', 'New note']), '# Rules\n\n## Learned\n\n- Old note\n- New note\n\n## Other\n\ntext\n');
  assert.equal(addLearned('# Rules\n', ['A']), '# Rules\n\n## Learned\n\n- A\n');
  assert.equal(addLearned(md, ['Old note']), md);
});

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'hq-dec-'));
  const hq = join(root, 'hq'), wt = join(root, 'wt'), main = join(root, 'main');
  for (const d of [hq, wt, main]) mkdirSync(d);
  writeFileSync(join(hq, 'CLAUDE.md'), '# Workspace\n');
  const repos = {
    'DEMO-1': [{ name: 'api', path: main, state: { worktree: wt } }, { name: 'web', path: join(root, 'web'), state: {} }],
    'DEMO-2': [{ name: 'merged', path: main, state: {} }],
  };
  const httpError = (status, msg) => Object.assign(new Error(msg), { status });
  const svc = createDecisions({ hq, ticketRepos: async t => repos[t.key], httpError, today: () => '2026-12-18' });
  return { hq, wt, main, svc };
}

test('decisions are written to the ticket worktree and read from the main checkout after merge', async () => {
  const { wt, main, svc } = setup();
  await assert.rejects(svc.add({ key: 'DEMO-1' }, { repo: 'web', decision: 'x' }), { status: 400 });
  await assert.rejects(svc.add({ key: 'DEMO-1' }, { repo: 'api', decision: ' ' }), { status: 400 });
  await assert.rejects(svc.add({ key: 'DEMO-1' }, { repo: 'api', decision: 'x', why: 'y'.repeat(2001) }), { status: 400 });
  const { file } = await svc.add({ key: 'DEMO-1' }, { repo: 'api', decision: 'Use streaming', why: 'Memory' });
  assert.equal(file, join(wt, 'docs', 'decisions', 'DEMO-1.md'));
  const [api, ...rest] = await svc.list({ key: 'DEMO-1' });
  assert.deepEqual(rest, []);
  assert.equal(api.writable, true);
  assert.equal(api.entries[0].why, 'Memory');

  mkdirSync(join(main, 'docs', 'decisions'), { recursive: true });
  writeFileSync(join(main, 'docs', 'decisions', 'DEMO-2.md'), '## 2026-12-01 · Learned: Keep fixtures small\n');
  assert.deepEqual((await svc.list({ key: 'DEMO-2' })).map(r => [r.repo, r.writable, r.entries.length]), [['merged', false, 1]]);
});

test('learned notes of the sprint are offered once and only offered ones are written', async () => {
  const { hq, svc } = setup();
  await svc.add({ key: 'DEMO-1' }, { repo: 'api', decision: 'Run mvn with -o', learned: true });
  const sprint = { tickets: [{ key: 'DEMO-1' }, { key: 'DEMO-2' }] };
  const l = await svc.learned(sprint);
  assert.equal(l.heading, true);
  assert.deepEqual(l.notes, [{ key: 'DEMO-1', repo: 'api', text: 'Run mvn with -o' }]);
  await assert.rejects(svc.applyLearned(sprint, ['Something else']), { status: 400 });
  assert.deepEqual(await svc.applyLearned(sprint, ['Run mvn with -o', 'Something else']), { path: join(hq, 'CLAUDE.md'), added: 1 });
  assert.equal(readFileSync(join(hq, 'CLAUDE.md'), 'utf8'), '# Workspace\n\n## Learned\n\n- Run mvn with -o\n');
  assert.deepEqual((await svc.learned(sprint)).notes, []);
});
