import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lastWorkday, answeredSince, standupMarkdown } from '../lib/standup.mjs';

test('lastWorkday: Monday → Friday, Wednesday → Tuesday', () => {
  assert.equal(lastWorkday(new Date(2026, 10, 30, 9)).toLocaleDateString('sv-SE'), '2026-11-27'); // Mon
  assert.equal(lastWorkday(new Date(2026, 11, 2, 9)).toLocaleDateString('sv-SE'), '2026-12-01');  // Wed
});

test('answeredSince: both ANSWERED date forms, open questions never', () => {
  assert.ok(answeredSince({ open: false, text: 'Q1 x — ANSWERED (Ada, 2026-11-30): yes' }, '2026-11-28'));
  assert.ok(answeredSince({ open: false, text: 'Q2 y ANSWERED (2026-11-28): no' }, '2026-11-28'));
  assert.ok(answeredSince({ open: false, text: 'Q2 y ANSWERED (scope 0a1b2c3d, 2026-11-20): no ANSWERED (scope 1a1b2c3d, 2026-11-28): yes' }, '2026-11-28'), 'the last answer counts');
  assert.ok(!answeredSince({ open: false, text: 'Q3 ANSWERED (2026-11-20): old' }, '2026-11-28'));
  assert.ok(!answeredSince({ open: true, text: 'Q4 ?' }, '2026-11-28'));
});

test('standupMarkdown: movement, quiet tickets, today, blockers', () => {
  const since = new Date(2026, 10, 27);
  const md = standupMarkdown({
    sprint: 'Sprint 57', since, now: new Date(2026, 10, 30, 9),
    tickets: [
      { key: 'DEMO-1', title: 'Hub', status: 'in progress', statusBefore: 'planned', openQuestions: 1,
        commits: [{ repo: 'billing', subjects: ['a', 'b', 'c', 'd', 'e', 'f'] }],
        answered: ['Q1 **Which** hub? — ANSWERED (scope 0a1b2c3d, 2026-11-20): 1.24.0 ANSWERED (2026-11-30): 1.25.1'],
        sessions: [{ title: 's', state: 'waiting' }], build: { ok: false, at: '2026-11-30T08:00:00.000Z' } },
      { key: 'DEMO-2', title: 'Quiet', status: 'planned', statusBefore: 'planned', commits: [], answered: [], sessions: [], build: null },
      { key: 'DEMO-3', title: 'New', status: 'blocked', statusBefore: null, commits: [], answered: [], sessions: [], build: null },
    ],
    people: [{ person: 'Ada', open: 2, keys: ['DEMO-1', 'DEMO-2'] }, { person: 'Grace', open: 0, keys: [] }],
  });
  assert.match(md, /^# Standup — Sprint 57 · Mon 2026-11-30$/m);
  assert.match(md, /^## Since Fri 2026-11-27$/m);
  assert.match(md, /^- \*\*DEMO-1\*\* Hub — planned → \*\*in progress\*\*$/m);
  assert.match(md, /^ {2}- billing: 6 commits — "a", "b", "c", "d", "e", \+1 more$/m);
  assert.match(md, /^ {2}- Answered: Q1 Which hub\? → 1\.25\.1$/m);
  assert.match(md, /^ {2}- 1 agent session \(1 waiting for me\)$/m);
  assert.match(md, /^ {2}- Last build \*\*failed\*\*$/m);
  assert.match(md, /^- \*\*DEMO-3\*\* New — new plan, \*\*blocked\*\*$/m);
  assert.match(md, /^- No movement: DEMO-2$/m);
  assert.match(md, /## Today\n- \*\*DEMO-1\*\* Hub — in progress\n/);
  assert.match(md, /^- \*\*DEMO-3\*\* is blocked$/m);
  assert.match(md, /^- Waiting on \*\*Ada\*\*: 2 open questions \(DEMO-1, DEMO-2\)$/m);
  assert.doesNotMatch(md, /Grace/);
});

test('standupMarkdown: event log lines count as movement, each once', () => {
  const md = standupMarkdown({
    sprint: 'Sprint 57', since: new Date(2026, 10, 27), now: new Date(2026, 10, 30, 9), people: [],
    tickets: [{ key: 'DEMO-4', title: 'Retry', status: 'PR', statusBefore: 'PR', commits: [], answered: [], sessions: [], build: null,
      logged: ['api PR #7 approved (1)', 'Jira status: In Progress → In Review', 'api PR #7 approved (1)'] }],
  });
  assert.match(md, /^- \*\*DEMO-4\*\* Retry — PR\n {2}- api PR #7 approved \(1\)\n {2}- Jira status: In Progress → In Review\n/m);
  assert.doesNotMatch(md, /No movement/);
});
