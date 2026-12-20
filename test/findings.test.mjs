import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFindings } from '../lib/services/findings.mjs';

const REPORT = { title: 'Refund mail has no order number', source: 'notification-service · mail/Refund.java:40', steps: 'Refund an order and read the mail.' };
const RUN = { id: 'run-12', repo: 'billing-service', commit: 'abcdef1234567890', about: 'Review of feature/DEMO-1', review: { findings: [
  { file: 'src/Retry.java', line: 12, severity: 'major', issue: 'Retries never stop.', suggested_fix: 'Cap them.' },
  { file: '', line: null, severity: 'minor', issue: 'x'.repeat(400), suggested_fix: '' }] } };

function inbox(t, { on = () => true, redact = x => x } = {}) {
  const dir = join(mkdtempSync(join(tmpdir(), 'hq-findings-')), 'findings');
  t.after(() => rmSync(join(dir, '..'), { recursive: true, force: true }));
  const open = () => createFindings({ dir, on, redact, runsOf: key => (key === 'DEMO-1' ? [RUN] : []), changed() {}, httpError: (status, message) => Object.assign(new Error(message), { status }) });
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
