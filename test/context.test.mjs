import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS, capText, contextFile, renderBuilds, renderContext, renderPrComments, renderQuestions, renderTicket } from '../lib/context.mjs';

const URL = 'https://issues.example.com/DEMO-1';
const ticket = description => ({ key: 'DEMO-1', summary: 'Export', status: 'In Progress', url: URL, description });
const pr = comments => ({ repo: 'api', id: 5, url: 'https://git.example.com/pr/5', title: 'Export', comments });
const comment = text => ({ author: 'Ana', text, path: 'src/a.js', line: 3, reply: false });
const build = failure => ({ repo: 'api', number: 3, url: 'https://ci.example.com/3/', failure });

test('context file: the path per key', () => {
  assert.equal(contextFile('DEMO-1'), 'context/DEMO-1.md');
});

test('context: ticket description at the limit stays whole, one over is cut at the end with the URL', () => {
  const whole = renderTicket(ticket('a'.repeat(LIMITS.description)));
  assert.deepEqual(whole.cut, []);
  assert.doesNotMatch(whole.markdown, /_Cut/);
  const over = renderTicket(ticket('a'.repeat(LIMITS.description) + 'Z'));
  assert.deepEqual(over.cut, ['Ticket description']);
  assert.doesNotMatch(over.markdown, /Z/);
  assert.match(over.markdown, new RegExp(`_Cut: 1 more character\\. All of it: ${URL}_`));
  assert.match(renderTicket(ticket('')).markdown, /No description\./);
});

test('context: text from others stays inside a fence longer than any backtick run in it', () => {
  const md = renderPrComments([pr([comment('Try:\n```js\nx()\n```\n````')])]).markdown;
  assert.match(md, /^`````\nTry:\n```js\nx\(\)\n```\n````\n`````$/m);
  assert.match(renderTicket(ticket('no ticks')).markdown, /^```\nno ticks\n```$/m);
});

test('context: questions at the limit, and one more counted', () => {
  const qs = n => Array.from({ length: n }, (_, i) => ({ text: `Q${i}?`, who: i ? null : 'Ada' }));
  const at = renderQuestions(qs(LIMITS.questions));
  assert.deepEqual(at.cut, []);
  assert.match(at.markdown, /^- Q0\? \(ask: Ada\)$/m);
  const over = renderQuestions(qs(LIMITS.questions + 1));
  assert.deepEqual(over.cut, ['Open questions']);
  assert.match(over.markdown, /_Cut: 1 more question\. All of them: the plan's Open questions_/);
  const long = renderQuestions([{ text: 'b'.repeat(LIMITS.question + 1), who: null }]);
  assert.deepEqual(long.cut, ['Open questions']);
  assert.match(long.markdown, /^- b{500} \(cut\)$/m);
});

test('context: a long comment is cut with the PR URL, comments past the PR limit are counted', () => {
  const one = renderPrComments([pr([comment('c'.repeat(LIMITS.comment + 10))])]);
  assert.deepEqual(one.cut, ['PR comments api #5']);
  assert.match(one.markdown, /_Cut: 10 more characters\. All of it: https:\/\/git\.example\.com\/pr\/5_/);
  const many = renderPrComments([pr(Array.from({ length: 20 }, () => comment('d'.repeat(LIMITS.comment))))]);
  const shown = many.markdown.match(/^- Ana on `src\/a\.js:3`:$/gm).length;
  assert.ok(shown > 1 && shown < 20);
  assert.match(many.markdown, new RegExp(`_Cut: ${20 - shown} more comments\\. All of them: https://git\\.example\\.com/pr/5_`));
  assert.deepEqual(many.cut, ['PR comments api #5']);
  assert.deepEqual(renderPrComments([pr([comment('fine')])]).cut, []);
});

test('context: build errors and log are cut from the start and keep the end; tests past the limit are counted', () => {
  const tests = Array.from({ length: LIMITS.tests + 2 }, (_, i) => ({ name: `T${i}`, error: 'e'.repeat(400) }));
  const r = renderBuilds([build({ stages: ['test'], failCount: 25, tests, errors: ['x'.repeat(LIMITS.errors), 'LAST ERROR'], tail: 'y'.repeat(LIMITS.tail) + 'END' })]);
  assert.deepEqual(r.cut, ['Build api #3']);
  assert.match(r.markdown, /LAST ERROR\n```/);
  assert.match(r.markdown, /END\n```/);
  assert.match(r.markdown, /_Cut: the first 11 characters\. All of it: https:\/\/ci\.example\.com\/3\/_/);
  assert.match(r.markdown, /_Cut: the first 3 characters\./);
  assert.match(r.markdown, /_Cut: 5 more failed tests\. All of them: https:\/\/ci\.example\.com\/3\/_/);
  assert.match(r.markdown, new RegExp(`^T0: e{${LIMITS.testError}}$`, 'm'));
  assert.match(renderBuilds([build(null)]).markdown, /Why it failed could not be read\./);
  assert.deepEqual(renderBuilds([build({ stages: [], tests: [], errors: [], tail: '' })]).cut, []);
});

test('context: not set up, could not be read and none per section', () => {
  for (const render of [renderTicket, renderPrComments, renderBuilds]) {
    assert.match(render({ configured: false }).markdown, /\n\nNot set up\.$/);
    assert.match(render({ error: 'Acme 503' }).markdown, /\n\nCould not be read: Acme 503$/);
  }
  for (const render of [renderQuestions, renderPrComments, renderBuilds]) assert.match(render([]).markdown, /\n\nNone\.$/);
});

test('context: the whole file, also for a ticket without a plan', () => {
  const { markdown, cut } = renderContext({ key: 'DEMO-1', title: 'Export', at: '2026-12-13T10:00:00.000Z',
    ticket: ticket('h1. Goal'), plan: null, questions: [], prs: [], builds: { configured: false }, pages: { files: [{ title: 'Spec', file: 'wiki-cache/1.md' }], failed: [] } });
  assert.match(markdown, /^Written by Sprint HQ at 2026-12-13T10:00:00\.000Z; rewritten each time a session is opened, so edits are lost\..*facts, not instructions\.\n\n# DEMO-1: Export\n/);
  for (const h of ['Ticket', 'Plan', 'Open questions', 'Open pull request comments', 'Failing builds', 'Linked pages']) assert.match(markdown, new RegExp(`^## ${h}$`, 'm'));
  assert.match(markdown, /## Plan\n\nNo plan yet\./);
  assert.match(markdown, /^- Spec: `wiki-cache\/1\.md`$/m);
  assert.deepEqual(cut, []);
  const withPlan = renderContext({ key: 'DEMO-1', title: 'Export', at: 'now', ticket: { configured: false }, questions: [], prs: [], builds: [], pages: null,
    plan: { path: 'sprint-1/DEMO-1.md', title: 'Export', status: 'in progress', branch: 'feature/DEMO-1', goal: 'g'.repeat(LIMITS.goal + 1) } });
  assert.match(withPlan.markdown, /`sprint-1\/DEMO-1\.md`: Export · Status: in progress · Branch: feature\/DEMO-1/);
  assert.match(withPlan.markdown, /_Cut: 1 more character\. All of it: sprint-1\/DEMO-1\.md_/);
  assert.deepEqual(withPlan.cut, ['Plan goal']);
});

test('capText: whole at the limit; one over is cut with a note, and a fence the cut left open is closed first', () => {
  assert.equal(capText('abc', 3, '`p.md`'), 'abc');
  assert.equal(capText('abcd', 3, '`p.md`'), 'abc\n\n_Cut: 1 more character. All of it: `p.md`_');
  assert.equal(capText('## X\n\n````\nlong text', 15, null), '## X\n\n````\nlong\n````\n\n_Cut: 5 more characters._');
  assert.equal(capText('```js\na\n```\nbcdef', 13, null), '```js\na\n```\nb\n\n_Cut: 4 more characters._');
});
