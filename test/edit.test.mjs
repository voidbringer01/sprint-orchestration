import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setPlanStatus, setReadmeStatus, answerQuestion, addQuestion, readmeNote, flatPrompt } from '../lib/edit.mjs';
import { parsePlan, parseSprintReadme } from '../lib/parse.mjs';

const hq = p => readFileSync(new URL(`fixtures/hq/${p}`, import.meta.url), 'utf8');

test('setPlanStatus on a real plan; conflict when it changed', () => {
  const md = hq('sprint-57/DEMO-4122.md');
  const out = setPlanStatus(md, 'in progress', 'planned');
  assert.equal(parsePlan(out).status, 'in progress');
  assert.equal(out.split('\n').length, md.split('\n').length);
  assert.throws(() => setPlanStatus(md, 'done', 'PR'), e => e.status === 409);
  assert.equal(setPlanStatus('# x\n', 'done'), null, 'a linked file without a Status line (findings) only moves the README row');
});

test('setReadmeStatus keeps the table intact and other rows untouched', () => {
  const md = hq('sprint-57/README.md');
  const out = setReadmeStatus(md, 'DEMO-4094', 'in progress', 'API first | then rest');
  const before = parseSprintReadme(md).tickets, after = parseSprintReadme(out).tickets;
  assert.equal(after.find(t => t.key === 'DEMO-4094').status, 'in progress — API first / then rest');
  assert.deepEqual(after.filter(t => t.key !== 'DEMO-4094'), before.filter(t => t.key !== 'DEMO-4094'));
  assert.throws(() => setReadmeStatus(md, 'DEMO-1', 'done'), e => e.status === 400);
});

test('flatPrompt: one line, no double quotes, no %VAR% for cmd.exe to expand', () => {
  assert.equal(flatPrompt('DEMO-1: say "hi"\r\n  then 50% of %PATH%'), "DEMO-1: say 'hi' then 50 percent of  percentPATH percent");
});

test('readmeNote', () => {
  assert.equal(readmeNote('planned — 3 open questions for Ada'), '3 open questions for Ada');
  assert.equal(readmeNote('planned'), '');
});

test('answerQuestion: marks the right item, keeps its lines, appends answer; CRLF preserved', () => {
  const md = ['# DEMO-1: t', '', '## Open questions', '- [ ] Q1 first?', '  more of Q1', '- [ ] Q2 second?', '', '## Risks', '- r'].join('\r\n');
  const out = answerQuestion(md, 0, 'Q1 first? more of Q1', 'yes\nbecause', '2026-11-30');
  assert.equal(out, ['# DEMO-1: t', '', '## Open questions', '- [x] Q1 first?', '  more of Q1',
    '  ANSWERED (2026-11-30): yes', '  because', '- [ ] Q2 second?', '', '## Risks', '- r'].join('\r\n'));
  const qs = parsePlan(out).questions;
  assert.deepEqual(qs.map(q => q.open), [false, true]);
  assert.throws(() => answerQuestion(out, 0, 'Q1 first?', 'again', 'd'), e => e.status === 409); // already answered
  assert.throws(() => answerQuestion(md, 1, 'Q9 other', 'x', 'd'), e => e.status === 409);       // stale view
  assert.throws(() => answerQuestion(md, 5, null, 'x', 'd'), e => e.status === 409);             // gone
  assert.throws(() => answerQuestion(md, 0, null, '  ', 'd'), e => e.status === 400);            // empty
});

test('setPlanStatus: backticks in the status line do not count as a change (parsePlan drops them)', () => {
  const md = '# DEMO-1: x\n\n- **Status:** PR - GUI (worktree `_worktrees/DEMO-1-gui`)\n';
  assert.match(setPlanStatus(md, 'done', 'PR - GUI (worktree _worktrees/DEMO-1-gui)'), /^- \*\*Status:\*\* done$/m);
  assert.throws(() => setPlanStatus(md, 'done', 'in progress'), /meanwhile/);
});

test('addQuestion: appends to the open questions with a marker in front; adds the section when missing', () => {
  const md = ['# DEMO-1: t', '', '## Open questions', '- [ ] Q1 first?', '  more of Q1', '', '## Risks', '- r'].join('\r\n');
  const out = addQuestion(md, 'Which tenant?\nWho to ask: Ada Lovelace.', '2026-12-13');
  assert.equal(out, ['# DEMO-1: t', '', '## Open questions', '- [ ] Q1 first?', '  more of Q1',
    '- [ ] (Claude, 2026-12-13) Which tenant? Who to ask: Ada Lovelace.', '', '## Risks', '- r'].join('\r\n'));
  assert.deepEqual(parsePlan(out).questions.map(q => [q.open, q.who]), [[true, null], [true, 'Ada Lovelace']]);
  assert.throws(() => addQuestion(out, ' Which tenant?  Who to ask: Ada Lovelace. ', 'd'), e => e.status === 409);
  assert.equal(addQuestion('# DEMO-2: t\n\n## Goal\ng\n\n', 'Why?', '2026-12-13'), '# DEMO-2: t\n\n## Goal\ng\n\n## Open questions\n- [ ] (Claude, 2026-12-13) Why?\n');
  assert.throws(() => addQuestion(md, ' \n ', 'd'), e => e.status === 400);
  assert.throws(() => addQuestion(md, 'x'.repeat(1001), 'd'), e => e.status === 400);
});
