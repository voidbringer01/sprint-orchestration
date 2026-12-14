import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deliveredMarkdown, reviewMarkdown } from '../lib/review.mjs';

test('reviewMarkdown: summary, release notes for done tickets, groups by status, PR/Jenkins per repo', () => {
  const md = reviewMarkdown({
    sprint: 'DEMO Sprint 57', dates: '2026-11-30 → 2026-12-14', now: new Date(2026, 11, 12),
    tickets: [
      { key: 'DEMO-1', title: 'Hub bump', typeSp: 'task / 3', status: 'done', goal: 'Get every consumer onto hub 1.25.1. Second sentence.', openQuestions: 0,
        repos: [{ name: 'billing', stage: 'merged', pr: { id: 68, title: '[DEMO-1] Bump hub', state: 'MERGED', url: 'u68' },
          ci: { label: 'develop #79', state: 'passed', url: 'j79' }, commits: [] }] },
      { key: 'DEMO-2', title: 'Simulators', typeSp: 'story / 5', status: 'in progress (pushed)', goal: '', openQuestions: 2,
        repos: [{ name: 'payments', stage: 'pushed', pr: null, ci: { label: '#1', state: 'failed', url: null }, commits: ['a', 'b'] },
          { name: 'untouched', stage: 'planned', pr: null, ci: null, commits: [] }] },
      { key: 'DEMO-3', title: 'Later', typeSp: 'story / 2', status: 'planned — 5 open questions', goal: 'x', openQuestions: 5, repos: [] },
    ],
  });
  assert.match(md, /^# Sprint review — DEMO Sprint 57 \(2026-11-30 → 2026-12-14\)$/m);
  assert.match(md, /^1 of 3 tickets done · 3 of 10 SP · 1 PRs merged, 0 open · as of 2026-12-12$/m);
  assert.match(md, /## Release notes\n\n- \*\*DEMO-1\*\* Hub bump — Get every consumer onto hub 1\.25\.1\.\n/);
  assert.match(md, /^- \*\*billing\*\*: merged · \[PR #68\]\(u68\) merged · Jenkins \[develop #79\]\(j79\) passed\n {2}- \[DEMO-1\] Bump hub$/m);
  assert.match(md, /## In progress\n\n### DEMO-2 — Simulators \(story \/ 5\)\n\n_2 open questions_\n\n- \*\*payments\*\*: pushed · Jenkins #1 failed\n {2}- a\n {2}- b\n/);
  assert.doesNotMatch(md, /untouched/);
  assert.match(md, /## Not started\n\n### DEMO-3 — Later/);
  assert.ok(md.indexOf('## Done') < md.indexOf('## In progress'));
});

test('deliveredMarkdown: how many, cycle times, one line per ticket', () => {
  const now = new Date('2026-12-14T12:00');
  const md = deliveredMarkdown({ board: 'DEMO board', since: '2026-11-30', now, tickets: [
    { key: 'DEMO-1', title: 'Export', goal: 'Customers get their data. Then more.', days: 3 },
    { key: 'DEMO-2', title: 'Fix', goal: '', days: 1 },
    { key: 'DEMO-3', title: 'Old', goal: '', days: null }] });
  assert.match(md, /^# Delivered — DEMO board\n/);
  assert.match(md, /3 tickets done since 2026-11-30 · cycle time: median 1, 85% within 3 workdays · as of 2026-12-14/);
  assert.match(md, /- \*\*DEMO-1\*\* Export — Customers get their data\. · 3 workdays\n- \*\*DEMO-2\*\* Fix · 1 workday\n- \*\*DEMO-3\*\* Old\n/);
  assert.match(deliveredMarkdown({ board: 'B', since: '2026-11-30', now, tickets: [] }), /0 tickets done since 2026-11-30 · cycle time unknown[\s\S]*Nothing done in this window/);
});
