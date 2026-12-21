import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerCheckin, baselineOf, compareMeasure, defineMeasure, observe, releaseConfirmed, scheduleCheckin, scopeOfMeasure } from '../lib/measure.mjs';

const cleaning = {
  statement: 'Cleaning a download takes less time after the release',
  task: 'Clean one monthly download until it imports',
  unit: 'minutes',
  counts: 'From opening the file to a clean import; one person; the March download',
  decision: 'Keep the new cleanup if it saves 10 minutes; otherwise look at the import again',
  by: '2027-02-01',
};
const refused = (fn, status, message) => assert.throws(fn, e => e.status === status && message.test(e.message));

test('minutes spent cleaning a download, before and after a release: the follow-up is compared with the baseline of the same task', () => {
  let m = defineMeasure(null, 'DEMO-123', cleaning, '2026-12-01');
  assert.deepEqual([m.observations, baselineOf(m), compareMeasure(m).comparable], [[], null, false]);
  refused(() => observe(m, 'followup', { value: 15 }, '2026-12-01'), 409, /baseline before a follow-up/);

  m = observe(m, 'baseline', { value: '42', note: 'the March download' }, '2026-12-01');
  refused(() => observe(m, 'baseline', { value: 40 }, '2026-12-02'), 409, /baseline for this already, from 2026-12-01/);
  refused(() => observe(m, 'followup', { value: 15, at: '2026-11-30' }, '2027-01-20'), 400, /after the baseline of 2026-12-01/);
  refused(() => observe(m, 'followup', { value: 15, at: '2027-01-21' }, '2027-01-20'), 400, /future/);
  refused(() => observe(m, 'followup', { value: 'quick' }, '2027-01-20'), 400, /number/);

  m = observe(m, 'followup', { value: 15, at: '2027-01-20', scope: scopeOfMeasure(cleaning) }, '2027-01-20');
  const view = compareMeasure(m);
  assert.deepEqual([view.baseline.value, view.followups.map(o => [o.value, o.change, o.percent]), view.other, view.comparable],
    [42, [[15, -27, -64]], [], true]);
  assert.deepEqual(JSON.parse(JSON.stringify(m)).observations.map(o => Object.keys(o)), [['kind', 'at', 'value', 'note', 'scope'], ['kind', 'at', 'value', 'note', 'scope']]);
});

test('the measured population cannot change midway: a new task, unit or count is refused without a new baseline, and then not compared', () => {
  const before = observe(defineMeasure(null, 'DEMO-123', cleaning, '2026-12-01'), 'baseline', { value: 42 }, '2026-12-01');
  const seconds = { ...cleaning, unit: 'seconds' };
  refused(() => defineMeasure(before, 'DEMO-123', seconds, '2026-12-02'), 409, /baseline of 2026-12-01 fixed the task, unit and what counts/);
  refused(() => observe(before, 'followup', { value: 900, scope: scopeOfMeasure(seconds) }, '2027-01-20'), 409, /changed meanwhile/);

  const reworded = defineMeasure(before, 'DEMO-123', { ...cleaning, statement: 'Faster cleanup', decision: 'Decide in the review', by: '', unit: ' Minutes ', task: `${cleaning.task}  ` }, '2026-12-02');
  assert.equal(baselineOf(reworded).value, 42, 'wording, case and spacing keep the baseline');
  refused(() => defineMeasure(reworded, 'DEMO-123', { ...cleaning, baseline: { value: 40 } }, '2026-12-02'), 409, /baseline for this already/);

  let m = observe(before, 'followup', { value: 15, at: '2027-01-20' }, '2027-01-20');
  m = defineMeasure(m, 'DEMO-123', { ...seconds, baseline: { value: 2400, at: '2027-01-21' } }, '2027-01-21');
  m = observe(m, 'followup', { value: 1500 }, '2027-02-01');
  const view = compareMeasure(m);
  assert.deepEqual([view.baseline.value, view.followups.map(o => o.change), view.other.map(o => [o.kind, o.value])],
    [2400, [-900], [['baseline', 42], ['followup', 15]]]);
});

test('a follow-up whose scope differs from the baseline is shown as not comparable, also when the file was edited by hand', () => {
  const m = observe(defineMeasure(null, 'DEMO-123', cleaning, '2026-12-01'), 'baseline', { value: 42 }, '2026-12-01');
  m.observations.push({ kind: 'followup', at: '2027-01-20', value: 900, note: 'in seconds', scope: scopeOfMeasure({ ...cleaning, unit: 'seconds' }) });
  const view = compareMeasure(m);
  assert.deepEqual([view.followups, view.other.map(o => o.value), view.comparable], [[], [900], false]);
  assert.equal(compareMeasure({ ...m, task: 'Clean two downloads' }).baseline, null, 'a hand-edited task has no baseline yet');
});

test('a measure needs every field, and a decision date as a date', () => {
  for (const f of ['statement', 'task', 'unit', 'counts', 'decision']) refused(() => defineMeasure(null, 'DEMO-123', { ...cleaning, [f]: ' ' }, '2026-12-01'), 400, /^Enter /);
  refused(() => defineMeasure(null, 'DEMO-123', { ...cleaning, by: 'next month' }, '2026-12-01'), 400, /YYYY-MM-DD/);
  const now = defineMeasure(null, 'DEMO-123', { ...cleaning, baseline: { value: 42 } }, '2026-12-01');
  assert.deepEqual(now.observations.map(o => [o.kind, o.at, o.value]), [['baseline', '2026-12-01', 42]]);
});

test('ask whether the manager still deletes rows by hand: one check-in after the release, kept with the original statement, answered inconclusive', () => {
  const rows = { statement: 'The manager no longer deletes rows by hand', task: 'Clean the weekly order list', unit: 'rows deleted by hand',
    counts: 'One weekly list, the manager', decision: 'Keep the import filter if no rows are deleted by hand', by: '2027-02-01' };
  const steps = (done, release) => ({ steps: [{ id: 'plan', state: 'done' }, { id: 'done', state: done }, { id: 'release', state: release }] });
  assert.deepEqual([steps('done', 'done'), steps('done', 'skipped'), steps('done', 'current'), steps('passed', 'done'), null].map(releaseConfirmed),
    [true, false, false, false, false]);

  let m = defineMeasure(null, 'DEMO-123', rows, '2026-12-01');
  const ask = { question: 'Does the manager still delete rows by hand?', owner: 'Ada', due: '2027-02-01' };
  refused(() => scheduleCheckin(null, ask, '2027-01-10'), 404, /no success measure/);
  refused(() => scheduleCheckin(m, { ...ask, owner: ' ' }, '2027-01-10'), 400, /who answers/);
  refused(() => scheduleCheckin(m, { ...ask, due: '2027-01-09' }, '2027-01-10'), 400, /from today on/);
  m = scheduleCheckin(m, ask, '2027-01-10');
  m = scheduleCheckin(m, { ...ask, owner: 'Grace', due: '2027-02-15' }, '2027-01-12');
  assert.deepEqual(m.checkin, { statement: rows.statement, question: ask.question, owner: 'Grace', due: '2027-02-15', scheduled: '2027-01-10' });

  m = defineMeasure(m, 'DEMO-123', { ...rows, statement: 'Rows are cleaned by the import' }, '2027-01-20');
  assert.equal(m.checkin.statement, rows.statement, 'editing the measure keeps the check-in and the statement it was scheduled for');

  refused(() => answerCheckin(m, { result: 'maybe' }, '2027-02-15'), 400, /solved, not solved, inconclusive/);
  const before = { ...m, checkin: undefined };
  m = answerCheckin(m, { result: 'inconclusive', note: 'Only one week since the release' }, '2027-02-15');
  assert.deepEqual(m.checkin.answer, { result: 'inconclusive', note: 'Only one week since the release', at: '2027-02-15' });
  assert.deepEqual({ ...m, checkin: undefined }, before, 'the answer touches only the check-in');
  refused(() => answerCheckin(m, { result: 'solved' }, '2027-02-16'), 409, /answered on 2027-02-15/);
  refused(() => scheduleCheckin(m, ask, '2027-02-16'), 409, /answered on 2027-02-15/);
  refused(() => answerCheckin(defineMeasure(null, 'DEMO-124', rows, '2026-12-01'), { result: 'solved' }, '2027-02-15'), 404, /No check-in/);
});
