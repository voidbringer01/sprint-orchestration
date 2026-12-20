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
