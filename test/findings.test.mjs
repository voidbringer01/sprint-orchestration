import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFindings } from '../lib/services/findings.mjs';
import { parseCodeowners } from '../lib/codeowners.mjs';

const REPORT = { title: 'Refund mail has no order number', source: 'notification-service · mail/Refund.java:40', steps: 'Refund an order and read the mail.' };
const RUN = { id: 'run-12', repo: 'billing-service', commit: 'abcdef1234567890', about: 'Review of feature/DEMO-1', review: { findings: [
  { file: 'src/Retry.java', line: 12, severity: 'major', issue: 'Retries never stop.', suggested_fix: 'Cap them.' },
  { file: '', line: null, severity: 'minor', issue: 'x'.repeat(400), suggested_fix: '' }] } };

function inbox(t, { on = () => true, redact = x => x, reminders = () => true } = {}) {
  const dir = join(mkdtempSync(join(tmpdir(), 'hq-findings-')), 'findings');
  t.after(() => rmSync(join(dir, '..'), { recursive: true, force: true }));
  const open = () => createFindings({ dir, on, remindersOn: reminders, redact, runsOf: key => (['DEMO-1', 'api-PR7'].includes(key) ? [RUN] : []), changed() {}, httpError: (status, message) => Object.assign(new Error(message), { status }) });
  return { dir, open, findings: open() };
}

test('two sessions with the same problem: one finding with both origins, the same report twice counts once', t => {
  const { findings } = inbox(t);
  const first = findings.report(REPORT, { by: 'agent', id: 's1', key: 'DEMO-1' });
  const again = findings.report({ ...REPORT, title: '  refund mail has  no order number. ' }, { by: 'agent', id: 's2', key: 'DEMO-2' });
  findings.report(REPORT, { by: 'agent', id: 's2', key: 'DEMO-2' });
  assert.deepEqual([first.repeat, again.repeat], [false, true]);
  const [f, ...rest] = findings.list();
  assert.equal(rest.length, 0);
  assert.deepEqual(f.origins.map(o => [o.id, o.key]), [['s1', 'DEMO-1'], ['s2', 'DEMO-2']]);
  assert.deepEqual(f.titles, [REPORT.title]);
  assert.equal(findings.report({ ...REPORT, title: 'Total < 0 fails' }, { by: 'you' }).repeat, false);
  assert.equal(findings.report({ ...REPORT, title: 'Total > 0 fails' }, { by: 'you' }).repeat, false);
});

test('a dismissal needs a reason, survives a restart and a new report, and can be taken back', t => {
  const { findings, open } = inbox(t);
  const { id } = findings.report(REPORT, { by: 'you' }).finding;
  assert.throws(() => findings.dismiss(id, ' '), { status: 400 });
  findings.dismiss(id, 'Known and accepted');
  const later = open();
  later.report(REPORT, { by: 'agent', id: 's3', key: 'DEMO-3' });
  const [f] = later.list();
  assert.deepEqual([f.state, f.reason, f.origins.length, later.openCount()], ['dismissed', 'Known and accepted', 2, 0]);
  assert.throws(() => later.promote(id, 57, () => assert.fail('created')), { status: 409 });
  later.reopen(id);
  assert.deepEqual([later.list()[0].state, 'reason' in later.list()[0]], ['open', false]);
});

test('merging keeps every origin, and the merged wording is a repeat from then on', t => {
  const { findings } = inbox(t);
  const a = findings.report(REPORT, { by: 'you' }).finding;
  const b = findings.report({ ...REPORT, title: 'Order number missing in refund mail' }, { by: 'agent', id: 's1', key: 'DEMO-1' }).finding;
  assert.throws(() => findings.merge(a.id, a.id), { status: 400 });
  assert.throws(() => findings.merge(b.id, '../x'), { status: 404 });
  findings.merge(b.id, a.id);
  assert.deepEqual(findings.list().map(f => [f.id, f.titles.length, f.origins.length]), [[a.id, 2, 2]]);
  assert.equal(findings.report({ ...REPORT, title: b.titles[0] }, { by: 'agent', id: 's2' }).finding.id, a.id);
});

test('a run spots a bug, it is triaged later: only the picked findings are saved, with where and how', t => {
  const { findings } = inbox(t);
  const [{ finding }] = findings.fromRun('DEMO-1', 'run-12', [0]);
  assert.deepEqual([finding.titles, finding.origins[0].source], [['Retries never stop.'], 'billing-service · src/Retry.java:12']);
  assert.match(finding.origins[0].steps, /Suggested fix: Cap them\.\nSeen at commit abcdef123456\./);
  assert.equal(findings.fromRun('DEMO-1', 'run-12', [0, 1]).filter(r => r.repeat).length, 1);
  assert.equal(findings.list().length, 2);
  for (const [key, run, picked] of [['DEMO-1', 'run-12', []], ['DEMO-1', 'run-12', ['length']], ['DEMO-1', 'gone', [0]], ['DEMO-2', 'run-12', [0]], ['DEMO-1', 'run-12', null]]) {
    assert.throws(() => findings.fromRun(key, run, picked), { status: 409 });
  }
});

const note = (n, text, more = {}) => ({ id: `bitbucket/acme/billing/87/${n}`, repo: 'billing', pr: 87, path: null, line: null, url: `https://bitbucket.org/acme/billing/pull-requests/87/_/diff#comment-${n}`,
  comments: [{ id: n, author: 'Ana', text }], ...more });
const NOTES = [note(1, 'Waits a fixed 5 s.', { path: 'it/ReconnectIT.java', line: 42, side: 'new', comments: [{ id: 1, author: 'Ana', text: 'Waits a fixed 5 s.' }, { id: 2, author: 'Ben', text: 'Later.' }] }),
  note(3, 'OrderEventsIT sleeps too.'), note(4, 'One helper should wait for the consumer.')];
const open = threads => async () => ({ key: 'DEMO-1', threads });
const ids = NOTES.map(n => n.id);

test('findings of a run about a pull request belong to no ticket', t => {
  const { findings } = inbox(t);
  assert.equal(findings.fromRun('api-PR7', 'run-12', [0])[0].finding.origins[0].key, null);
});

test('three PR notes with the same cause: one finding that links to each thread; importing them again adds nothing', async t => {
  const { findings } = inbox(t);
  const first = await findings.fromThreads('Broker tests wait a fixed time', ids, open(NOTES));
  assert.deepEqual([first.saved, first.repeat], [3, false]);
  const [f, ...rest] = findings.list();
  assert.equal(rest.length, 0);
  assert.deepEqual(f.origins.map(o => [o.by, o.id, o.key, o.source]), NOTES.map(n => ['review', n.id, 'DEMO-1', n.url]));
  assert.equal(f.origins[0].steps, 'billing #87 · it/ReconnectIT.java:42\n\nAna: Waits a fixed 5 s.\n\nBen: Later.');
  const edited = NOTES.map(n => ({ ...n, comments: [{ id: 9, author: 'Ana', text: 'Edited' }] }));
  assert.deepEqual([(await findings.fromThreads('Other words', ids, open(edited))).saved, findings.list()], [0, [f]]);
  assert.equal((await findings.fromThreads('broker tests wait a fixed time.', ['github/acme/orders/5/1'], open([note(1, 'Sleeps', { id: 'github/acme/orders/5/1' })]))).repeat, true);
  assert.deepEqual(findings.list().map(x => x.origins.length), [4], 'the same cause in another pull request');
});

test('a saved thread stays known after its finding was merged, dismissed or made local work, and after a restart', async t => {
  const { findings, open: again } = inbox(t);
  const other = findings.report(REPORT, { by: 'you' }).finding, { finding } = await findings.fromThreads('Fixed waits', [ids[0]], open(NOTES));
  const nothingNew = async () => {
    const r = await again().fromThreads('Once more', [ids[0]], open(NOTES));
    assert.deepEqual([r.saved, r.finding.id, findings.list().length], [0, other.id, 1]);
  };
  findings.merge(finding.id, other.id);
  await nothingNew();
  findings.dismiss(other.id, 'Known');
  await nothingNew();
  assert.equal(findings.list()[0].state, 'dismissed');
  findings.reopen(other.id);
  findings.promote(other.id, 57, link => link('DEMO-L1'));
  await nothingNew();
});

test('threads: a resolved one, none, no problem line or a code host that is down save nothing; only http links are kept', async t => {
  const { findings } = inbox(t);
  await assert.rejects(findings.fromThreads('Fixed waits', ids, open(NOTES.slice(1))), e => e.status === 409 && /resolved or deleted/.test(e.message));
  for (const [title, picked] of [['', ids], ['x', []], ['x', null]]) await assert.rejects(findings.fromThreads(title, picked, open(NOTES)), { status: 400 });
  await assert.rejects(findings.fromThreads('x', ids, async () => { throw new Error('503'); }), /503/);
  assert.deepEqual(findings.list(), []);
  await assert.rejects(inbox(t, { on: () => false }).findings.fromThreads('x', ids, () => assert.fail('asked the code host')), { status: 409 });
  const { finding } = await findings.fromThreads('Odd link', [ids[1]], open([note(3, 'x', { url: 'javascript:alert(1)' })]));
  assert.equal(finding.origins[0].source, 'billing #87');
});

test('promoting closes the finding only once the local work exists', t => {
  const { findings } = inbox(t);
  const { id } = findings.report(REPORT, { by: 'you' }).finding;
  assert.throws(() => findings.promote(id, 57, () => { throw new Error('no board'); }), /no board/);
  assert.equal(findings.list()[0].state, 'open');
  findings.promote(id, 57, link => link('DEMO-L1'));
  assert.deepEqual([findings.list()[0].state, findings.list()[0].draft], ['promoted', { key: 'DEMO-L1', sprint: 57 }]);
});

test('turned off: nothing is written; tokens are masked; a damaged file hides only itself', t => {
  const off = inbox(t, { on: () => false });
  assert.throws(() => off.findings.report(REPORT, { by: 'you' }), { status: 409 });
  assert.throws(() => readdirSync(off.dir), { code: 'ENOENT' });
  assert.equal(off.findings.openCount(), null);

  const { findings, dir } = inbox(t, { redact: text => text.replaceAll('s3cret', '[redacted]') });
  findings.report({ ...REPORT, steps: 'Call it with s3cret' }, { by: 'you' });
  t.mock.method(console, 'warn', () => {});
  writeFileSync(join(dir, 'broken.json'), '{');
  assert.deepEqual(findings.list().map(f => f.origins[0].steps), ['Call it with [redacted]']);
  for (const bad of [{ title: '' }, { source: null }, { steps: 'x'.repeat(5001) }]) assert.throws(() => findings.report({ ...REPORT, ...bad }, { by: 'you' }), { status: 400 });
});

const SORT = { id: 'acme git/acme/orders/5/7', repo: 'orders', pr: 5, path: 'src/orders/OrderList.js', line: 18, side: 'new', outdated: false,
  url: 'https://git.example.com/acme/orders/pull/5#7', comments: [{ id: 7, author: 'Ana', text: 'Sorting by createdAt alone is not stable across pages: add id as a secondary key.' },
    { id: 8, author: 'Ben', text: 'Done: createdAt, id.' }] };
const TREE = ['CODEOWNERS', 'src/orders/OrderList.js', 'src/orders/OrderSearch.js', 'src/billing/Invoice.js'];
const OWNERS = parseCodeowners('src/orders/ @orders-team\nsrc/billing/ @billing-team');
const resolvedNow = (tree = TREE, rules = OWNERS) => async () => ({ key: 'DEMO-1', repo: 'orders', to: 'develop', threads: [SORT], tree, rules });

test('an earlier review required a stable secondary sort key: later PRs on those paths show it with the link, until owners or paths change', async t => {
  const { findings } = inbox(t);
  const kept = await findings.remember({ title: 'Sort lists by a stable secondary key', thread: SORT.id, paths: 'src/orders/\n\n' }, resolvedNow());
  assert.equal(kept.repeat, false);
  assert.deepEqual([kept.finding.state, kept.finding.remind], ['reminder', { repo: 'orders', paths: ['src/orders/'], owners: ['@orders-team'], at: kept.finding.createdAt }]);
  assert.equal(findings.openCount(), 0, 'a reminder is not a problem to sort');

  let asked = 0;
  const later = (repo, changed, tree = TREE, rules = OWNERS) => findings.reminders(repo, changed, async () => { asked++; return { tree, rules }; });
  const [shown, ...more] = await later('orders', ['README.md', 'src/orders/OrderSearch.js']);
  assert.equal(more.length, 0);
  assert.deepEqual([shown.title, shown.url, shown.files, shown.expired], ['Sort lists by a stable secondary key', SORT.url, ['src/orders/OrderSearch.js'], null]);
  assert.match(kept.finding.origins[0].steps, /add id as a secondary key/);

  asked = 0;
  assert.deepEqual(await later('orders', ['src/billing/Invoice.js']), [], 'an unrelated change shows nothing');
  assert.deepEqual(await later('billing', ['src/orders/OrderSearch.js']), [], 'nor does the same path in another repo');
  assert.equal(asked, 0, 'without a matching reminder the branch is not read');

  const [owners] = await later('orders', ['src/orders/OrderSearch.js'], TREE, parseCodeowners('src/orders/ @platform-team'));
  assert.equal(owners.expired, 'its owners changed: @orders-team → @platform-team');
  const [moved] = await later('orders', ['src/orders/OrderSearch.js'], ['src/sales/OrderList.js'], OWNERS);
  assert.equal(moved.expired, 'none of its paths are in the repo any more');
  assert.equal((await later('orders', ['src/orders/OrderSearch.js'], [...TREE, 'src/orders/OrderExport.js']))[0].expired, null, 'a new file with the same owners keeps it');
});

test('reminders: off, no matching file, a thread open again or bad paths save nothing; a thread in the inbox gets the reminder there', async t => {
  const { dir, findings } = inbox(t), off = inbox(t, { reminders: () => false }).findings;
  const remember = (fields, now = resolvedNow()) => findings.remember({ title: 'Stable sort', thread: SORT.id, paths: 'src/orders/', ...fields }, now);
  await assert.rejects(off.remember({ title: 'Stable sort', thread: SORT.id, paths: 'src/orders/' }, resolvedNow()), e => e.status === 409 && /turned off/.test(e.message));
  await assert.rejects(remember({ paths: 'src/sales/' }), e => e.status === 400 && /No file/.test(e.message));
  await assert.rejects(remember({ paths: ' ' }), e => e.status === 400);
  await assert.rejects(remember({ paths: '!src/orders/' }), e => e.status === 400);
  await assert.rejects(remember({ thread: 'acme git/acme/orders/5/9' }), e => e.status === 409);
  await assert.rejects(remember({ title: '' }), e => e.status === 400);
  assert.throws(() => readdirSync(dir), 'nothing written');

  const saved = findings.report({ title: 'Order list jumps between pages', source: SORT.url, steps: 'Page through orders.' }, { by: 'review', id: SORT.id });
  const other = findings.report({ title: 'Search results jump too', source: 'x', steps: 'y' }, { by: 'you' });
  const again = await remember({});
  assert.deepEqual([again.repeat, again.finding.id, again.finding.state, again.finding.titles], [true, saved.finding.id, 'open', ['Order list jumps between pages', 'Stable sort']]);
  assert.deepEqual(findings.merge(saved.finding.id, other.finding.id).remind.paths, ['src/orders/'], 'merging keeps the reminder');
  assert.equal(findings.list().length, 1);
});
