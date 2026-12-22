import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lastWorkday, answeredSince, parseTalk, reworded, standupMarkdown, standupTalk, talkFacts } from '../lib/standup.mjs';
import { talkText } from '../public/ws/sprint/standup.js';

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

const talkOf = (tickets, people = []) => standupTalk({ since: new Date(2026, 10, 27), now: new Date(2026, 10, 30, 9), people,
  tickets: tickets.map((t, i) => ({ key: `DEMO-${i + 1}`, title: `T${i + 1}`, statusBefore: t.status, commits: [], answered: [], sessions: [], build: null, ...t })) });
const ev = (kind, at, repo = 'api') => ({ kind, repo, at: `2026-11-${at}T10:00:00.000Z`, url: kind.startsWith('pr.') ? 'https://git.example.com/pr/7' : at });

test('standupTalk: problems first, then what I did, do next and wait for', () => {
  const talk = talkOf([
    { status: 'in progress', statusBefore: 'planned', commits: [{ repo: 'web', subjects: ['DEMO-1 Collect the profile', 'DEMO-1: CustomerFactory per scenario', 'c', 'd'] }] },
    { status: 'PR', events: [ev('pr.changes', '28'), ev('ci.failed', '28')] },
    { status: 'planned' }, { status: 'planned' }, { status: 'done' },
  ], [{ person: 'Ada', open: 2, keys: ['DEMO-1', 'DEMO-3', 'DEMO-5'] }, { person: 'Grace', open: 0, keys: ['DEMO-1'] }]);
  assert.equal(talk.opening, 'Since Friday I worked on 2 tickets.');
  assert.deepEqual(talk.tickets.map(({ key, status, next, waiting }) => [key, status, next, waiting]), [
    ['DEMO-2', 'The review asks for changes in api. CI failed on api.', "I'll work through the review comments on api. I'll fix CI on api.", ''],
    ['DEMO-1', 'I started on this. Commits: collect the profile; CustomerFactory per scenario; c; and 1 more.', "I'll continue with this today.", 'I need answers from Ada.'],
  ]);
  assert.equal(talk.closing, "I also need answers from Ada on DEMO-3. That's it from me.");
  assert.match(talkText(talk), /^\*\*T2\*\* \(DEMO-2\)\n- Status: The review asks/m);
});

test('standupTalk: a settled problem is not told, an older open one still decides what is next', () => {
  const [fixed] = talkOf([{ status: 'PR', events: [ev('pr.changes', '27'), ev('ci.failed', '27'), ev('ci.passed', '28'), ev('pr.approved', '28')] }]).tickets;
  assert.deepEqual([fixed.status, fixed.next, fixed.waiting, fixed.urgent], ['The review is approved for api.', 'I can merge api.', '', false]);
  const [old] = talkOf([{ status: 'PR', events: [ev('pr.changes', '20')] }]).tickets;
  assert.deepEqual([old.status, old.next], ['Nothing new since Friday.', "I'll work through the review comments on api."]);
  const quiet = talkOf([{ status: 'in progress' }]);
  assert.deepEqual([quiet.opening, quiet.closing], ['I have nothing new since Friday.', "Nothing is blocking me. That's it from me."]);
  assert.equal(talkOf([{ status: 'PR' }]).tickets[0].waiting, 'I need a review.');
});

test('an agent rewords only lines HQ has facts for, and only while the facts are the same', () => {
  const talk = talkOf([{ status: 'in progress' }, { status: 'PR' }]);
  const words = parseTalk('Here: {"tickets":[{"key":"DEMO-1","status":" Nothing yet. ","next":"More today.","waiting":"Waiting for Bob."},{"key":"DEMO-2","status":"Up for review."}]}');
  const run = { talk: words, facts: talkFacts(talk) };
  const [one, two] = reworded(talk, run).tickets;
  assert.deepEqual([one.status, one.next, one.waiting], ['Nothing yet.', 'More today.', '']);
  assert.deepEqual([two.status, two.waiting], ['Up for review.', 'I need a review.']);
  const later = talkOf([{ status: 'done', statusBefore: 'in progress' }, { status: 'PR' }]), again = reworded(later, run);
  assert.deepEqual([again.changed, again.tickets[0].status], [['DEMO-1'], 'This is done.']);
  for (const bad of ['fine', '{"tickets":[]}', '{"tickets":[{"key":"DEMO-1"}]}']) assert.equal(parseTalk(bad), null);
});
