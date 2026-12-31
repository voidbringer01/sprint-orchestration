import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requirementsOf, withRequirements, withStale } from '../lib/requirements.mjs';
import { parseCriteria } from '../lib/parse.mjs';
import { requirementsHtml } from '../public/ws/sprint/requirements.js';
import { state } from '../public/ws/sprint/core.js';

const md = '# DEMO-1: Export\n\n- **Status:** planned\n\n## Goal\nExport the orders.\n\n## Acceptance criteria\n- [ ] Export CSV\n  - Must exclude: Hidden columns\n- 86 rows\n\n## Plan\n1. Endpoint\n';
const asked = requirementsOf({ md, criteria: parseCriteria(md) });
const review = { summary: 'Fine', findings: [{ file: 'b.js', line: 1, severity: 'blocker', issue: 'x' }, { file: 'c.js', line: 1, severity: 'minor', issue: 'y' }] };

test('what a review asks: the criteria of the plan with what they exclude, else those in the description of the ticket', () => {
  assert.deepEqual([asked.source, asked.items], ['plan', ['Export CSV', 'Export CSV: must exclude Hidden columns', '86 rows']]);
  assert.deepEqual(requirementsOf({ md, criteria: [] }).items, ['Export CSV', '86 rows'], 'Forbidden outcomes is off');
  assert.deepEqual(requirementsOf({ md: '# DEMO-1: x\n\n## Goal\nExport.\n' }, { description: '## Acceptance criteria\n- Not read' }).items, [], 'a plan without criteria');
  const wiki = 'h2. Acceptance criteria\r\n# {{GET /export}} answers 202\r\n# A second one answers 409\r\n** Must exclude: 500\r\n\r\nh2. Out of scope\r\n* Deleting';
  assert.deepEqual(requirementsOf({ md: null }, { description: wiki }).items, ['{{GET /export}} answers 202', 'A second one answers 409', 'A second one answers 409: must exclude 500']);
  for (const heading of ['### Acceptance', '## Acceptance criteria:', '# Acceptance Criteria'])
    assert.deepEqual(requirementsOf({ md: null }, { description: `Text\n\n${heading}\n\n- [ ] One\n- [ ] Two\n\n### Later\n- Three` }).items, ['One', 'Two'], heading);
  const none = requirementsOf({ md: null }, { error: 'Jira 401' });
  assert.deepEqual([none.source, none.scope, none.items, none.error], ['ticket', null, [], 'Jira 401']);
});

test('the answers: each requirement has one, not met first; met without a line and a missing answer are "cannot tell"', () => {
  const answered = requirements => withRequirements(review, { requirements }, asked).requirements.rows.map(r => [r.text, r.status]);
  const { requirements, findings } = withRequirements(review, { requirements: [{ n: 1, status: 'met', file: './src\\a.js', line: 3, reason: 'ok' }, { n: 3, status: 'Not_met', file: 'a.js', line: 9, reason: 'Stops at 50.' }],
    not_asked_for: [{ file: 'd.js', line: 2, change: 'New log' }, null, { change: '' }] }, asked);
  assert.deepEqual(requirements.rows.map(r => [r.text, r.status, r.file, r.line, r.reason]), [['86 rows', 'not met', 'a.js', 9, 'Stops at 50.'],
    ['Export CSV: must exclude Hidden columns', 'cannot tell', '', null, 'The agent gave no answer.'], ['Export CSV', 'met', 'src/a.js', 3, 'ok']]);
  assert.deepEqual(requirements.notAsked, [{ file: 'd.js', line: 2, change: 'New log' }]);
  assert.deepEqual(findings.map(f => [f.severity, f.category, f.issue]), [['blocker', undefined, 'x'], ['major', 'requirement', 'Not met: 86 rows\nStops at 50.'], ['minor', undefined, 'y']], 'what is not met can be fixed like a finding');
  for (const place of [{}, { file: 'a.js' }, { file: 'a.js', line: 0 }, { line: 4 }, { file: 'a.js', line: '4' }])
    assert.deepEqual(answered([{ n: 1, status: 'met', ...place }])[0], ['Export CSV', 'cannot tell'], JSON.stringify(place));
  for (const odd of [undefined, 'all met', [null, 7], [{ n: 9, status: 'met', file: 'a.js', line: 1 }], [{ n: 1, status: 'probably' }]])
    assert.deepEqual(answered(odd).map(r => r[1]), ['cannot tell', 'cannot tell', 'cannot tell'], JSON.stringify(odd));
});

test('out of date: another commit, or another goal or criterion; not a tick, a status or a step of the plan', () => {
  const checked = withRequirements(review, {}, asked), stale = o => withStale(checked, { commit: 'abc123', head: 'abc123', t: { md }, ...o }).requirements.stale;
  assert.equal(stale(), null);
  assert.equal(stale({ head: 'def456' }), 'commit');
  assert.equal(stale({ head: 'abc' }), null, 'some code hosts send the start of a commit');
  assert.equal(stale({ head: null, t: undefined }), null, 'not known is not out of date');
  for (const same of [md.replace('[ ]', '[x]'), md.replace('planned', 'in progress'), md.replace('1. Endpoint', '1. Button')]) assert.equal(stale({ t: { md: same } }), null);
  for (const other of [md.replace('86', '87'), md.replace('Hidden columns', 'Deleted orders'), md.replace('the orders', 'all orders'), null]) assert.equal(stale({ t: { md: other } }), 'plan');
  assert.equal(withStale(review, { commit: 'a', head: 'b' }), review, 'a review that was not asked stays as it is');
});

test('the table: what is not met first, why there is none, and nothing with the switch off', async t => {
  const { ctx } = state;
  globalThis.marked = await import('marked');
  t.after(() => { state.ctx = ctx; delete globalThis.marked; });
  state.ctx = { settings: { features: { sprint: true, requirements: true } } };
  const checked = withRequirements(review, { requirements: [{ n: 1, status: 'met', file: 'a.js', line: 3, reason: '<b>' }, { n: 3, status: 'not met' }], not_asked_for: [{ change: 'New log' }] }, asked);
  assert.match(requirementsHtml(checked), /not met[^]*86 rows[^]*cannot tell[^]*Hidden columns[^]*met[^]*Export CSV[^]*&lt;b&gt;[^]*a\.js:3[^]*Not asked for[^]*New log/);
  assert.doesNotMatch(requirementsHtml(checked), /out of date/);
  assert.match(requirementsHtml(withStale(checked, { commit: 'a', head: 'b' })), /another commit/);
  const empty = o => requirementsHtml(withRequirements(review, {}, { ...asked, items: [], ...o }));
  assert.match(empty(), /The plan has no acceptance criteria/);
  assert.match(empty({ source: 'ticket' }), /no plan, and its description has no acceptance criteria/);
  assert.match(empty({ source: 'ticket', error: 'Jira 401' }), /could not read the ticket \(Jira 401\)/);
  assert.equal(requirementsHtml(review), '');
  state.ctx = { settings: { features: { sprint: true, requirements: false } } };
  assert.equal(requirementsHtml(checked), '');
});
