import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkTicket } from '../lib/checks.mjs';
import { groupByPerson, parseQuestions } from '../lib/parse.mjs';

const plan = (o = {}) => ({ status: 'planned', branch: 'feature/DEMO-1', hasRepoTable: true, hasQuestionsSection: true, ...o });
const repo = (state, o = {}) => ({ name: 'billing', path: 'C:\\w\\billing', planned: true, state: { stage: 'planned', ...state }, ...o });
const codes = cs => cs.map(c => c.code).sort();

test('clean plan → no checks', () => {
  assert.deepEqual(checkTicket({ status: 'planned — waiting', plan: plan() }, [repo({})]), []);
});

test('missing plan / sections', () => {
  assert.deepEqual(codes(checkTicket({ plan: null }, [])), ['no-plan']);
  assert.deepEqual(codes(checkTicket({ plan: plan({ branch: null, hasRepoTable: false, hasQuestionsSection: false }) }, [])),
    ['no-branch-field', 'no-questions', 'no-repo-table']);
});

test('drift: status stale, README mismatch, unplanned repo, branch differs, main checkout, behind', () => {
  const cs = checkTicket({ status: 'in progress', plan: plan() }, [
    repo({ stage: 'commits', branch: 'feature/DEMO-1', worktree: 'C:/w/billing', behind: 30, baseRef: 'origin/develop' }),
    repo({ stage: 'branch', branch: 'DEMO-1-wip' }, { name: 'gui', path: 'C:\\w\\gui', planned: false }),
  ]);
  assert.deepEqual(codes(cs), ['behind', 'branch-differs', 'main-checkout', 'readme-mismatch', 'status-stale', 'unplanned-repo']);
  assert.equal(cs.find(c => c.code === 'unplanned-repo').repo, 'gui');
});

test('all merged suggests done', () => {
  const cs = checkTicket({ plan: plan({ status: 'PR' }), testPlan: '| T1 | ✅ |' }, [repo({ stage: 'merged', branch: 'feature/DEMO-1', behind: 99 })]);
  assert.deepEqual(codes(cs), ['all-merged']); // "behind" is irrelevant once merged
});

test('who + grouping by person', () => {
  const qs = parseQuestions([
    '- [ ] Q1 a? Who to ask: Ada Lovelace (reporter).',
    '- [ ] Q2 b? Who to ask: Ada / PO.',
    '- [ ] Q3 c? Ada already asked @Grace Hopper (comment 20.11.).',
    '- [ ] Q4 — Services missing: out of scope, right?',
    '- [ ] Q5 d? — Alan Turing',
  ].join('\n'));
  assert.deepEqual(qs.map(q => q.who), ['Ada Lovelace (reporter)', 'Ada / PO', 'Grace Hopper', null, 'Alan Turing']);
  const groups = groupByPerson(qs);
  assert.deepEqual(groups.map(g => [g.person, g.questions.length]),
    [['Ada Lovelace', 2], ['Alan Turing', 1], ['Grace Hopper', 1], ['Unassigned', 1]]);
});

test('test plan: missing in PR is a warning; failing and not-run cases are counted from the result cells', () => {
  const plan = { status: 'PR', branch: 'feature/DEMO-1', hasRepoTable: true, hasQuestionsSection: true };
  const codes = cs => cs.map(c => c.code);
  assert.deepEqual(codes(checkTicket({ plan, testPlanPath: 'sprint-57/DEMO-1-test-plan.md' }, [])), ['no-test-plan']);
  assert.deepEqual(codes(checkTicket({ plan: { ...plan, status: 'in progress' } }, [])), []); // written after implementation
  const testPlan = '| T1 | a | L2 | x | y | ✅ |\n| T2 | b | L2 | x | y | ❌ |\n| T3 | c | L4 | x | y | ⏳ |\n| T4 | d | L4 | x | y | ⏳ |\nA ❌ in prose does not count.';
  assert.deepEqual(checkTicket({ plan, testPlan }, []).map(c => [c.code, c.text]), [
    ['test-failures', 'Test plan has 1 failing case(s).'],
    ['tests-pending', 'Test plan has 2 case(s) not run yet (cases that need a deployed environment wait for the deploy).']]);
  assert.deepEqual(codes(checkTicket({ plan, testPlan: '| B1 | a |  |  | y | ⏳ |' }, [])), ['no-test-plan', 'tests-pending'], 'nothing in it was run');
});

test('exclusions: a violated one is a warning although every case passes; in PR the ones nobody checked are counted', () => {
  const plan = { status: 'PR', branch: 'feature/DEMO-1', hasRepoTable: true, hasQuestionsSection: true }, testPlan = '| T1 | ✅ |';
  const criteria = [{ text: 'Export CSV', exclusions: [
    { text: 'Hidden columns', check: { result: 'violated', source: 'by hand', date: '2026-12-20', text: 'margin is in the file' } }, { text: 'Emails', check: { result: 'clear', text: 'x' } }, { text: 'Deleted orders', check: null }] }];
  assert.deepEqual(checkTicket({ plan, testPlan, criteria }, []).map(c => [c.level, c.code, c.text]), [
    ['warn', 'exclusion-violated', 'The result has what it must exclude: Hidden columns (recorded by hand, 2026-12-20).'],
    ['info', 'exclusions-unchecked', '1 "Must exclude" line(s) of the acceptance criteria are not checked yet.']]);
  assert.deepEqual(checkTicket({ plan, testPlan, criteria: [{ text: 'Export CSV', exclusions: [] }] }, []), []);
});

test('README status with a PR list in brackets matches the plan; the fix offers a real status word', () => {
  const p = { branch: 'feature/DEMO-1', hasRepoTable: true, hasQuestionsSection: true };
  const tp = '| T1 | ✅ |';
  assert.deepEqual(checkTicket({ status: 'PR (GUI #959, API #70)', plan: { ...p, status: 'PR - API [#70](u), GUI [#959](u)' }, testPlan: tp }, []), []);
  const [c] = checkTicket({ status: 'in progress', plan: { ...p, status: 'PR - API [#70](u) (`wt`)' }, testPlan: tp }, []);
  assert.deepEqual([c.code, c.fix], ['readme-mismatch', { status: 'PR' }]);
});
