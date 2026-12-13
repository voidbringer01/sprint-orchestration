import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workedMinutes, suggestWorklog, COMMENT_MAX } from '../lib/worklog.mjs';

const DAY = Date.parse('2026-12-11T00:00:00Z') / 60_000;
const day = { from: DAY, to: DAY + 1440 };
const at = (h, m = 0) => DAY + h * 60 + m;
const range = (a, b, step = 1) => Array.from({ length: Math.floor((b - a) / step) + 1 }, (_, i) => a + i * step);
const session = (keys, minutes, prompts = minutes) => ({ keys, minutes: new Set(minutes), prompts: new Set(prompts) });
const rows = input => suggestWorklog({ ...day, ...input }).rows.map(r => [r.key, r.seconds / 60]);

test('workedMinutes: gaps of up to 10 minutes count, longer ones are cut', () => {
  assert.equal(workedMinutes(session([], [0, 10])).length, 11);
  assert.deepEqual(workedMinutes(session([], [0, 11])), [0, 11]);
  assert.deepEqual(workedMinutes(session([], [5, 3, 4], [3])), [3, 4, 5], 'lines out of order');
});

test('workedMinutes: only up to 30 minutes after a prompt; a session without prompts is no work', () => {
  assert.deepEqual(workedMinutes(session([], range(0, 60, 5), [0])), range(0, 30));
  assert.deepEqual(workedMinutes(session([], range(0, 60, 5), [0, 50])), [...range(0, 30), ...range(50, 60)]);
  assert.deepEqual(workedMinutes(session([], range(0, 60, 5), [])), []);
});

test('suggestWorklog: tickets at the same time and a session with two tickets share the minutes', () => {
  assert.deepEqual(rows({ sessions: [session(['DEMO-1'], range(at(9), at(9, 59))), session(['DEMO-2'], range(at(9), at(9, 59)))] }),
    [['DEMO-1', 30], ['DEMO-2', 30]]);
  assert.deepEqual(rows({ sessions: [session(['DEMO-1', 'DEMO-2'], range(at(9), at(9, 59))), session(['DEMO-1'], range(at(9), at(9, 59)))] }),
    [['DEMO-1', 30], ['DEMO-2', 30]], 'a second session of DEMO-1 at the same time adds nothing');
});

test('suggestWorklog: a commit counts for the 30 minutes before it, not again inside a session of its ticket', () => {
  const commit = { key: 'DEMO-3', at: at(14), subject: 'Add the CSV writer' };
  const { rows: [r] } = suggestWorklog({ ...day, commits: [commit, { ...commit, at: at(14, 5) }, { ...commit, at: at(15), subject: 'Fix the header' }] });
  assert.deepEqual([r.from, r.to, r.seconds / 60], ['2026-12-11T13:31:00.000Z', '2026-12-11T15:01:00.000Z', 60]);
  assert.equal(r.summary, '- Add the CSV writer\n- Fix the header');
  assert.deepEqual(rows({ sessions: [session(['DEMO-3'], range(at(13), at(14)))], commits: [commit] }), [['DEMO-3', 60]]);
});

test('suggestWorklog: only the day, rounded to 15 minutes, what rounds to nothing is named', () => {
  const night = session(['DEMO-4'], range(at(-1), at(0, 59)));
  assert.deepEqual(rows({ sessions: [night] }), [['DEMO-4', 60]], 'the hour before midnight belongs to the day before');
  const got = suggestWorklog({ ...day, sessions: [session(['DEMO-5'], range(at(10), at(10, 6))), session(['DEMO-6'], range(at(11), at(11, 7)))] });
  assert.deepEqual(got.rows.map(r => [r.key, r.seconds]), [['DEMO-6', 900]]);
  assert.deepEqual(got.small, [{ key: 'DEMO-5', seconds: 420, logged: 0 }]);
});

test('suggestWorklog: logged time is taken off and the rest starts after it; more logged than worked is not suggested', () => {
  const work = session(['DEMO-7'], range(at(9), at(9, 25)).concat(range(at(9, 30), at(10, 59))), range(at(9), at(10, 59), 20));
  const [r] = suggestWorklog({ ...day, sessions: [work], logged: { 'DEMO-7': 3600 } }).rows;
  assert.deepEqual([r.from, r.seconds, r.logged], ['2026-12-11T10:00:00.000Z', 3600, 3600]);
  assert.deepEqual(suggestWorklog({ ...day, sessions: [work], logged: { 'DEMO-7': 3 * 3600 } }), { rows: [], small: [{ key: 'DEMO-7', seconds: 7200, logged: 10800 }] });
});

test('suggestWorklog: a long list of commits is cut to fit the comment limit', () => {
  const commits = Array.from({ length: 60 }, (_, i) => ({ key: 'DEMO-8', at: at(9, i), subject: `Step ${String(i).padStart(2, '0')}: ${'x'.repeat(40)}` }));
  const [r] = suggestWorklog({ ...day, commits }).rows;
  assert.ok(r.summary.length <= COMMENT_MAX);
  assert.match(r.summary, /^- Step 00: x+\n/);
  assert.match(r.summary, /\n- … and \d+ more$/);
  assert.equal(suggestWorklog({ ...day, commits: [{ ...commits[0], subject: 'y'.repeat(3000) }] }).rows[0].summary, '- … and 1 more');
});
