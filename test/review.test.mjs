import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deliveredMarkdown, reviewMarkdown, reviewTalk } from '../lib/review.mjs';
import { reviewTalkPrompt } from '../lib/prompts.mjs';
import { talkText } from '../public/ws/sprint/standup.js';
import { resultBar, reviewLines } from '../public/ws/sprint/sprint-review.js';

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
  assert.match(md, /^1 of 3 tickets done · 3 of 10 SP · 1 PR merged, 0 open · as of 2026-12-12$/m);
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

test('reviewTalk: finished first, then what is left and what holds it up; not started only in the closing', () => {
  const pr = (name, state, ci) => ({ name, stage: 'pushed', pr: { id: 1, title: 'x', state, url: 'u' }, ci: ci && { label: '#1', state: ci, url: null }, commits: [] });
  const talk = reviewTalk([
    { key: 'DEMO-1', title: 'Later', status: 'planned', goal: '', openQuestions: 1, repos: [] },
    { key: 'DEMO-2', title: 'Library', status: 'PR', goal: 'Move to `lib` 2.4. More.', openQuestions: 0, repos: [pr('api', 'OPEN', 'failed'), pr('web', 'OPEN', 'passed')] },
    { key: 'DEMO-3', title: 'Bug', status: 'done', goal: 'It works.', openQuestions: 2, repos: [pr('api', 'MERGED', 'failed')] },
    { key: 'DEMO-4', title: 'Export', status: 'blocked', goal: '', openQuestions: 1, repos: [] },
  ]);
  assert.equal(talk.opening, 'We finished 1 of 4 tickets. 1 is in review, 1 is blocked and 1 is not started.');
  assert.deepEqual(talk.tickets.map(({ key, goal, status, waiting }) => [key, goal, status, waiting]), [
    ['DEMO-3', 'It works.', 'Done and merged in api.', ''],
    ['DEMO-2', 'Move to lib 2.4.', '2 pull requests are still open: api and web.', 'The last build failed: api.'],
    ['DEMO-4', '', 'Not finished.', 'This is blocked. 1 question needs an answer.'],
  ]);
  assert.equal(talk.closing, 'Not started: Later.');
  assert.deepEqual(talk.counts.map(c => c.count), [1, 1, 0, 1, 1]);
  assert.match(talkText(talk, reviewLines), /^\*\*Bug\*\* \(DEMO-3\)\n- Goal: It works\.\n- Delivered: Done and merged in api\.\n\n/m);
  assert.match(resultBar(talk.counts), /aria-label="1 done, 1 in review, 1 blocked, 1 not started"/);
  assert.match(reviewTalkPrompt(talk), /"done": true/);
  assert.equal(reviewTalk([]).opening, 'This sprint has no tickets.');
  assert.equal(reviewTalk([{ key: 'DEMO-1', title: 'A', status: 'done', repos: [] }]).opening, 'We finished 1 of 1 ticket.');
});

test('reviewMarkdown leaves the points out when a done ticket has none', () => {
  const md = reviewMarkdown({ sprint: 'S', tickets: [{ key: 'DEMO-1', title: 'Bug', typeSp: 'bug', status: 'done', repos: [] }, { key: 'DEMO-2', title: 'B', typeSp: 'story / 5', status: 'planned', repos: [] }] });
  assert.match(md, /^1 of 2 tickets done · 0 PRs merged, 0 open/m);
});
