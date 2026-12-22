import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { linesOf, repoState, scanRepo } from '../lib/git.mjs';
import { marked } from 'marked';

globalThis.marked = { Marked: (await import('marked')).Marked, marked };
const { needsCard, nextView } = await import('../public/ws/sprint/next.js');
const { lineCount, sidePanel } = await import('../public/ws/sprint/side.js');

const repo = (over = {}) => ({ name: 'web-app', path: 'C:\\code\\web-app', state: { stage: 'pushed', branch: 'feature/DEMO-1' }, ...over });
const ticket = (over = {}) => ({ key: 'DEMO-1', md: '# The plan text', done: false, plan: { status: 'in progress', fields: {}, questions: [] }, checks: [], sessions: [], repos: [], ...over });
const workflow = current => ({ current, steps: ['plan', 'review'].map(id => ({ id, label: id, hint: '', state: id === current ? 'current' : 'todo', actions: [] })) });

test('Needs you lists waiting sessions, red builds, PR feedback, open questions and plan checks, and is not there without them', () => {
  assert.equal(needsCard(ticket(), '1'), '');
  const t = ticket({
    sessions: [{ id: 's1', agent: 'claude', state: 'waiting', title: 'Export' }, { id: 's2', agent: 'claude', state: 'idle', title: 'Old one' }],
    repos: [repo({ remote: { jenkins: { last: { state: 'FAILURE' } }, status: { prs: [{ id: 7, state: 'OPEN', comments: 2 }] } } })],
    plan: { status: 'in progress', fields: {}, questions: [{ text: 'Answered', open: false }, { text: 'Which permission?', open: true }] },
    checks: [{ level: 'warn' }, { level: 'info' }],
  });
  const html = needsCard(t, '1');
  for (const part of [/data-act="resume"[^>]*data-id="s1"/, /CI failed/, /PR #7/, /2 comments/, /Which permission\?/, /data-qid="DEMO-1#1"/, /1 plan check</]) assert.match(html, part);
  assert.doesNotMatch(html, /Old one|Answered/);
  assert.doesNotMatch(needsCard({ ...t, done: true }, '1'), /CI failed|data-act="resume"/);
});

test('a build known only from the code host counts as red too', () => {
  assert.match(needsCard(ticket({ repos: [repo({ remote: { status: { prs: [], builds: [{ state: 'FAILED' }] } } })] }), '1'), /CI failed/);
});

test('the plan is on Next step only while planning, or when there is no workflow', () => {
  const shows = over => /The plan text/.test(nextView(ticket(over), '1'));
  assert.ok(shows({ workflow: workflow('plan') }));
  assert.ok(!shows({ workflow: workflow('review') }));
  assert.ok(shows({ workflow: null }));
});

test('the panel has a row for every view and marks the open one', () => {
  const html = sidePanel(ticket(), '1', 'changes');
  for (const view of ['next', 'plan', 'timeline', 'repos', 'changes', 'tests', 'sessions', 'questions', 'decisions', 'checks', 'history'])
    assert.match(html, new RegExp(`href="#/sprint/t/1/${view}"`));
  assert.deepEqual(html.match(/href="[^"]*" aria-current="true"/g), ['href="#/sprint/t/1/changes" aria-current="true"']);
  assert.doesNotMatch(html, /\/release"/);
  assert.match(sidePanel(ticket({ release: 'RELEASE INFO:' }), '1', 'next'), /\/release"/);
  const offered = over => /\/posttask"/.test(sidePanel(ticket(over), '1', 'next'));
  assert.deepEqual([offered({ workflow: workflow('posttask') }), offered({ done: true, workflow: workflow('plan') }), offered({ done: true, workflow: { steps: [{ id: 'posttask' }] } }), offered({ result: '# Handoff' })],
    [false, false, true, true], 'only after Done with the step on, or once there is a result');
});

test('a done ticket can confirm its release on Next step, when replies or a measure wait for it', () => {
  const confirm = over => nextView(ticket({ done: true, workflow: { ...workflow('review'), releaseEvidence: false }, measure: null, replies: { drafts: [], released: false }, ...over }), '1').match(/data-step="release" data-state="(\w*)"/)?.[1];
  assert.equal(confirm(), 'done');
  assert.equal(confirm({ workflow: { ...workflow('review'), releaseEvidence: true } }), '', 'confirmed: it offers to undo');
  assert.equal(confirm({ done: false }), undefined);
  assert.equal(confirm({ measure: undefined, replies: undefined }), undefined);
  assert.equal(confirm({ release: 'RELEASE INFO:' }), undefined, 'old release notes confirm it already');
});

test('changed lines are added up over the repos that have commits', () => {
  assert.equal(lineCount([{ lines: null }]), '');
  assert.match(lineCount([{ lines: { add: 3, del: 1 } }, { lines: null }, { lines: { add: 4, del: 0 } }]), /\+7<.*−1</);
});

test('linesOf counts what the branch changes against the base, and nothing for a branch without commits', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-lines-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: 'pipe' });
  const commit = text => { writeFileSync(join(dir, 'a.txt'), text); git('add', '.'); git('commit', '-m', 'x'); };
  git('init', '-b', 'develop');
  commit('one\ntwo\n');
  git('update-ref', 'refs/remotes/origin/develop', 'HEAD');
  git('checkout', '-b', 'feature/DEMO-1');
  git('branch', 'feature/DEMO-2');
  commit('one\nthree\nfour\n');
  const scan = await scanRepo(dir, 'develop');
  assert.deepEqual(await linesOf(scan, await repoState(scan, '1')), { add: 2, del: 1 });
  assert.equal(await linesOf(scan, await repoState(scan, '2')), null);
});
