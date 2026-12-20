import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addBoundaryCases, archiveRows, setPlanStatus, setReadmeStatus, answerQuestion, addQuestion, addExclusion, checkExclusion, readmeNote, flatPrompt } from '../lib/edit.mjs';
import { parseCriteria, parsePlan, parseSprintReadme } from '../lib/parse.mjs';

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

test('an answer holds for the scope it was given for: a changed goal or criterion reopens it, formatting does not', () => {
  const md = '# DEMO-1: t\n\n## Goal\nExport the orders on the page.\n\n## Acceptance criteria\n- [ ] A **CSV** file\n\n## Open questions\n- [ ] Export which? — Ada\n- [x] Q2 ANSWERED: yes\n';
  const read = text => parsePlan(text, { clarify: true });
  const first = answerQuestion(md, 0, 'Export which? — Ada', 'Current page', '2026-12-01', read(md).scope);
  assert.match(first, /- \[x\] Export which\? — Ada\n {2}ANSWERED \(scope [0-9a-f]{8}, 2026-12-01\): Current page\n/);
  const answers = text => read(text).questions.map(q => q.open);
  assert.deepEqual(answers(first), [false, false]);

  const reformatted = first.replace('- [ ] A **CSV** file', '1. [x] A CSV\n   file').replaceAll('\n', '\r\n');
  assert.deepEqual(answers(reformatted), [false, false], 'ticks, marks, numbers and line breaks are not scope');
  assert.deepEqual(answers(first.replace('A **CSV**', 'An **Excel**')), [true, false], 'a criterion is scope; an answer without a scope stays');
  assert.deepEqual(answers(first.replace('# DEMO-1: t', '# DEMO-1: t2') + '\n## Plan\n1. step\n'), [false, false], 'the rest of the plan is not');

  const changed = first.replace('on the page', 'that match the filter'), q = read(changed).questions[0];
  assert.deepEqual([q.open, q.who, q.review.answer], [true, 'Ada', 'Current page']);
  assert.equal(parsePlan(changed).questions[0].open, false, 'switched off, it is answered');
  assert.throws(() => answerQuestion(changed, 0, q.text, 'All matching', 'd'), e => e.status === 409);
  const second = answerQuestion(changed, 0, q.text, 'All matching', '2026-12-05', q.scope);
  assert.deepEqual(answers(second), [false, false]);
  assert.match(second, /Current page\n {2}ANSWERED \(scope [0-9a-f]{8}, 2026-12-05\): All matching\n/);
  assert.throws(() => answerQuestion(second, 0, null, 'again', 'd', q.scope), e => e.status === 409);
});

test('addQuestion: a question of the user has no marker', () => {
  assert.equal(addQuestion('## Open questions\n', 'Export which?'), '## Open questions\n- [ ] Export which?\n');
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
    '- [ ] (Agent, 2026-12-13) Which tenant? Who to ask: Ada Lovelace.', '', '## Risks', '- r'].join('\r\n'));
  assert.deepEqual(parsePlan(out).questions.map(q => [q.open, q.who]), [[true, null], [true, 'Ada Lovelace']]);
  assert.throws(() => addQuestion(out, ' Which tenant?  Who to ask: Ada Lovelace. ', 'd'), e => e.status === 409);
  assert.equal(addQuestion('# DEMO-2: t\n\n## Goal\ng\n\n', 'Why?', '2026-12-13'), '# DEMO-2: t\n\n## Goal\ng\n\n## Open questions\n- [ ] (Agent, 2026-12-13) Why?\n');
  assert.throws(() => addQuestion(md, ' \n ', 'd'), e => e.status === 400);
  assert.throws(() => addQuestion(md, 'x'.repeat(1001), 'd'), e => e.status === 400);
});

test('archiveRows moves done rows to a new archive, then appends to it; the rest of the board stays', () => {
  const md = hq('sprint-57/README.md');
  const keys = parseSprintReadme(md).tickets.map(t => t.key);
  const first = archiveRows(md, '', [keys[0]], 'DEMO done in 2026-12');
  assert.deepEqual(parseSprintReadme(first.readme).tickets.map(t => t.key), keys.slice(1));
  assert.equal(first.readme.split('\n').length, md.split('\n').length - 1, 'only the row goes');
  assert.match(first.archive, /^# DEMO done in 2026-12\n/);
  assert.deepEqual(parseSprintReadme(first.archive).tickets.map(t => t.key), [keys[0]]);
  const second = archiveRows(first.readme, first.archive + '\nNotes kept below.\n', [keys[2], keys[1]], 'unused');
  assert.deepEqual(parseSprintReadme(second.archive).tickets.map(t => t.key), keys.slice(0, 3), 'rows keep their board order');
  assert.match(second.archive, /Notes kept below\./);
  assert.deepEqual(parseSprintReadme(second.readme).tickets.map(t => t.key), keys.slice(3));
  assert.throws(() => archiveRows(first.readme, '', [keys[0]], 'x'), e => e.status === 409, 'a row no longer on the board');
  assert.throws(() => archiveRows('# x\n', '', [keys[0]], 'x'), e => e.status === 400);
});

test('archiveRows matches a row by the key in its Ticket cell; a duplicated row goes too', () => {
  const head = '| Ticket | Status |\n|---|---|\n';
  const md = `${head}| DEMO-9 | done |\n| DEMO-12 (from DEMO-9) | PR |\n| DEMO-9 | done |\n`;
  const out = archiveRows(md, '', ['DEMO-9'], 'DEMO done in 2026-12');
  assert.equal(out.readme, `${head}| DEMO-12 (from DEMO-9) | PR |\n`);
  assert.deepEqual(parseSprintReadme(out.archive).tickets.map(t => t.key), ['DEMO-9', 'DEMO-9']);
  assert.throws(() => archiveRows(md, '', ['DEMO-9', 'DEMO-1'], 'x'), e => e.status === 409);
});

test('archiveRows keeps the archive\'s line endings', () => {
  const md = '| Ticket | Status |\n|---|---|\n| DEMO-9 | done |\n';
  const out = archiveRows(md, '# Done\r\n\r\nNotes\r\n', ['DEMO-9'], 'x');
  assert.equal(out.archive, '# Done\r\n\r\nNotes\r\n\r\n| Ticket | Status |\r\n|---|---|\r\n| DEMO-9 | done |\r\n');
});

test('exclusions: added under their criterion and checked again and again; the rest of the plan and its CRLF stay', () => {
  const md = '# DEMO-1: T\r\n\r\n## Acceptance criteria\r\n1. Export CSV\r\n\r\n2. Button\r\n\r\n## Plan\r\n1. x\r\n';
  const one = addExclusion(md, 0, 'Export CSV', ' Hidden\n columns ');
  assert.equal(one, md.replace('1. Export CSV\r\n', '1. Export CSV\r\n   - Must exclude: Hidden columns\r\n'));
  const two = addExclusion(one, 0, 'Export CSV', 'Emails'), expect = { criterion: 'Export CSV', exclusion: 'Hidden columns' };
  const bad = checkExclusion(two, 0, 0, expect, { result: 'violated', note: 'margin is in the file', source: 'by hand', date: '2026-12-20' });
  assert.ok(bad.includes('   - Must exclude: Hidden columns\r\n     - VIOLATED (by hand, 2026-12-20): margin is in the file\r\n   - Must exclude: Emails\r\n'));
  assert.deepEqual(parseCriteria(bad)[0].exclusions.map(x => x.check?.result), ['violated', undefined]);
  const fixed = checkExclusion(bad, 0, 0, expect, { result: 'clear', note: 'new export', source: 'by hand', date: '2026-12-21' });
  assert.match(fixed, /VIOLATED [^\n]*\n     - CLEAR \(by hand, 2026-12-21\): new export/);
  assert.equal(parseCriteria(fixed)[0].exclusions[0].check.result, 'clear');

  assert.throws(() => addExclusion(one, 0, 'Export CSV', 'hidden columns'), { status: 409 });
  assert.throws(() => addExclusion(md, 1, 'Export CSV', 'x'), { status: 409 });
  assert.throws(() => addExclusion(md, 0, 'Export CSV', '  '), { status: 400 });
  assert.throws(() => checkExclusion(two, 0, 1, expect, { result: 'clear', note: 'x' }), { status: 409 });
  assert.throws(() => checkExclusion(two, 0, 0, expect, { result: 'passed', note: 'x' }), { status: 400 });
  assert.throws(() => checkExclusion(two, 0, 0, expect, { result: 'clear', note: '' }), { status: 400 }, 'never clear without saying what was checked');
});

test('recording what an exclusion check found is no scope change; a new exclusion is', () => {
  const read = text => parsePlan(text, { clarify: true }), open = text => read(text).questions.map(q => q.open);
  for (const heading of ['Acceptance criteria', 'Goal']) {
    const md = `# DEMO-1: T\r\n\r\n## ${heading}\r\n- Export CSV\r\n  - Must exclude: Hidden columns\r\n\r\n## Open questions\r\n- [ ] Export which?\r\n`;
    const answered = answerQuestion(md, 0, 'Export which?', 'All matching', '2026-12-01', read(md).scope);
    const check = { source: 'by hand', date: '2026-12-02', note: 'margin is in the file' }, expect = { criterion: 'Export CSV', exclusion: 'Hidden columns' };
    const bad = checkExclusion(answered, 0, 0, expect, { ...check, result: 'violated' });
    const fixed = checkExclusion(bad, 0, 0, expect, { ...check, result: 'clear' });
    assert.deepEqual([open(answered), open(bad), open(fixed)], [[false], [false], [false]], heading);
    assert.deepEqual(open(addExclusion(fixed, 0, 'Export CSV', 'Emails')), [true], heading);
  }
});

test('boundary cases: their own table under Test cases, not run yet; the rows that are there and the CRLF stay, none is added twice', () => {
  const t = { key: 'DEMO-1', title: 'Order list', planFile: 'DEMO-1.md' }, criterion = 'The list shows pages of 50';
  const cases = [{ name: 'Number of matches: 49, page size 50', expected: '1 page, 49 on it' }, { name: 'Number of matches: 50, page size 50', expected: 'one page | no\nsecond ✅' }];
  const md = '# DEMO-1 test plan\r\n\r\n## Test cases\r\n\r\n| # | Case | Level | Steps | Expected | Result |\r\n|---|---|---|---|---|---|\r\n| T1 | a | L1 | x | y | ✅ |\r\n\r\n## Results log\r\n- T1 ran\r\n';
  const one = addBoundaryCases(md, t, criterion, cases, '2026-12-20');
  const [before, after] = md.split('\r\n\r\n## Results log');
  const block = ['### Boundary cases: The list shows pages of 50', 'Expected results confirmed by hand, 2026-12-20.', '', '| # | Case | Level | Steps | Expected | Result |', '|---|---|---|---|---|---|',
    '| B1 | Number of matches: 49, page size 50 |  |  | 1 page, 49 on it | ⏳ |', '| B2 | Number of matches: 50, page size 50 |  |  | one page / no second | ⏳ |'];
  assert.equal(one, [before, '', ...block, '', '## Results log' + after].join('\r\n'), 'a pass mark in the expected result never lands in the file');

  assert.throws(() => addBoundaryCases(one, t, criterion, [cases[1], { name: 'new', expected: 'x' }], '2026-12-21'), { status: 409, message: /Already in the test plan: Number of matches: 50/ });
  const two = addBoundaryCases(one, t, 'Another criterion', [cases[0]], '2026-12-21');
  assert.match(two, /\| B3 \| Number of matches: 49, page size 50 \|/, 'the same values for another criterion are other cases');
  assert.throws(() => addBoundaryCases(md, t, criterion, [cases[0], cases[0]], '2026-12-20'), { status: 409 });
  for (const bad of [[], undefined, [{ name: 'x', expected: ' ' }], [{ name: 'x', expected: '✅' }], [{ name: '', expected: 'x' }]]) assert.throws(() => addBoundaryCases(md, t, criterion, bad, '2026-12-20'), { status: 400 });

  assert.match(addBoundaryCases(null, t, criterion, [cases[0]], '2026-12-20'), /^# DEMO-1 test plan: Order list\n\nPlan: \[DEMO-1\.md\]\(DEMO-1\.md\)\n[^]*\n## Test cases\n\n### Boundary cases: The list shows pages of 50\n[^]*\| ⏳ \|\n?$/);
  assert.match(addBoundaryCases('# Notes only\n', t, criterion, [cases[0]], '2026-12-20'), /^# Notes only\n\n## Test cases\n\n### Boundary cases/);
});
