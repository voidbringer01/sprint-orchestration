// Parser tests against the sample workspace in fixtures/hq (sprint-57). Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePlan, parseSprintReadme, parseReposMd, parseQuestions, parsePrText, setPrText, parseFindings } from '../lib/parse.mjs';

const hq = p => readFileSync(new URL(`fixtures/hq/${p}`, import.meta.url), 'utf8');

test('sprint README board', () => {
  const b = parseSprintReadme(hq('sprint-57/README.md'));
  assert.match(b.title, /Sprint 57/);
  assert.deepEqual(b.tickets.map(t => t.key), ['DEMO-4109', 'DEMO-4094', 'DEMO-4033', 'DEMO-4122', 'DEMO-4123', 'DEMO-4061']);
  assert.equal(b.tickets[0].planFile, 'DEMO-4109.md');
});

test('PR text: one part per repo; other headings are text; an older file is one text for every repo', () => {
  const md = '# orders-service: DEMO-1 Retry\r\n\r\nWhy\r\n\r\n```sh\r\n# note: not a repo\r\n```\r\n\r\n# `Web-App`: DEMO-1 Button: blue\r\n\r\n## Testing\r\n- one\r\n';
  assert.deepEqual(parsePrText(md, ['orders-service', 'web-app', 'billing']), {
    'orders-service': { title: 'DEMO-1 Retry', description: 'Why\n\n```sh\n# note: not a repo\n```' },
    'web-app': { title: 'DEMO-1 Button: blue', description: '## Testing\n- one' } });
  const old = parsePrText(hq('sprint-57/DEMO-4109-pr.md'), ['a', 'b']);
  assert.equal(old.a.title, 'DEMO-4109: Handle a repeated payment callback');
  assert.match(old.a.description, /^A second payment callback[\s\S]*in a row\.$/);
  assert.deepEqual(old.a, old.b);
  assert.deepEqual(parsePrText('Just text\n', ['a']), { a: { title: null, description: 'Just text' } });
});

test('plan header, repos and questions', () => {
  const p = parsePlan(hq('sprint-57/DEMO-4122.md'));
  assert.equal(p.key, 'DEMO-4122');
  assert.equal(p.status, 'planned');
  assert.equal(p.branch, 'feature/DEMO-4122');
  assert.equal(p.link, 'https://tracker.example.com/browse/DEMO-4122');
  assert.equal(p.repos[0].name, 'simulator-common'); // "(`core`, …)" stripped
  assert.equal(p.repos[0].path, 'C:\\code\\demo\\simulator-common');
  assert.equal(p.repos[0].base, 'develop');
  assert.equal(p.repos.filter(r => r.path).length, 4); // "—" rows are "no change"
  assert.equal(parsePlan(hq('sprint-57/DEMO-4109.md')).branch, 'bugfix/DEMO-4109');
});

test('plan without a Repositories table', () => {
  const p = parsePlan(hq('sprint-57/DEMO-4061.md'));
  assert.equal(p.hasRepoTable, false);
  assert.equal(p.branch, 'feature/DEMO-4061');
});

test('questions: open/answered, who, continuation lines', () => {
  const qs = parseQuestions([
    '- [ ] Q1 Is it X? Who to ask: Ada Lovelace (reporter).',
    '- [ ] Q2 Which status',
    '  counts? — Grace Hopper',
    '- [x] Q3 done',
    '- [ ] Q4 ANSWERED: yes',
    '- [ ] (Claude, 2026-12-13) Which retries stay unanswered: the callback or the poll?',
  ].join('\n'));
  assert.deepEqual(qs.map(q => q.open), [true, true, false, false, true]);
  assert.equal(qs[0].who, 'Ada Lovelace (reporter)');
  assert.equal(qs[1].who, 'Grace Hopper');
  assert.match(qs[1].text, /Which status counts\?/);
});

test('REPOS.md: names, paths, bases', () => {
  const repos = parseReposMd(hq('REPOS.md'));
  const by = n => repos.find(r => r.name === n);
  assert.equal(by('legacy-gateway').path, 'C:\\code\\demo-old\\legacy-gateway');
  assert.equal(by('events-lib').base, 'develop-1.0');
  assert.equal(by('config-repo').base, 'master');
  assert.equal(by('api-gateway').base, null); // falls back to develop at scan time
  assert.ok(repos.length > 40);
});


test('setPrText: replaces or adds one repo\'s part and keeps the rest', () => {
  const folders = ['orders-service', 'web-app', 'billing'], text = { title: 'New', description: 'Now\n# billing: not a part\n## Testing' };
  const md = '# orders-service: Old\n\nText\n\n# web-app: Page\n\nKept\n# Not a repo: kept\n';
  const out = setPrText(md, folders, 'orders-service', text, 'x');
  assert.equal(out, '# orders-service: New\n\nNow\n## billing: not a part\n## Testing\n\n# web-app: Page\n\nKept\n# Not a repo: kept\n');
  assert.deepEqual(Object.keys(parsePrText(out, folders)), ['orders-service', 'web-app']);
  assert.match(setPrText(md, folders, 'billing', text, 'x'), /^# orders-service: Old[\s\S]*\n\n# billing: New\n\nNow/, 'a repo without a part gets one at the end');
  assert.equal(setPrText('', folders, 'billing', { title: 'New', description: '' }, 'x'), '# billing: New\n');
  assert.deepEqual(parsePrText(setPrText('One text\nfor all', folders, 'billing', text, 'DEMO-1 Export'), folders)['web-app'], { title: 'DEMO-1 Export', description: 'One text\nfor all' }, 'one text for all repos stays the text of the others');
  assert.equal(setPrText(md.replaceAll('\n', '\r\n'), folders, 'billing', text, 'x').replaceAll('\r\n', '').includes('\n'), false, 'line ends stay as they were');
});

test('parseFindings: the JSON a review run answers with, worst first; anything else is not "no findings"', () => {
  const f = (severity, issue) => ({ file: 'src/a.js', line: 3, severity, category: 'bug', issue, suggested_fix: 'Fix it' });
  const r = parseFindings('Here it is:\n```json\n' + JSON.stringify({ summary: 'Two', findings: [f('minor', 'b'), f('blocker', 'a'), { severity: 'huge', issue: 'c', line: 'x' }] }) + '\n```');
  assert.deepEqual([r.summary, r.findings.map(x => x.issue)], ['Two', ['a', 'b', 'c']]);
  assert.deepEqual(r.findings[2], { file: '', line: null, severity: 'minor', category: '', issue: 'c', suggested_fix: '' });
  assert.deepEqual(parseFindings('{"summary":"Fine","findings":[]}'), { summary: 'Fine', findings: [] });
  for (const bad of ['Looks fine', '{"summary":"x"}', '{"findings":["text"]}', '{"findings":[{"file":"a"}]}', '{"findings":[']) assert.equal(parseFindings(bad), null, bad);
});
