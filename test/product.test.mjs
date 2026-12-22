import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addLocalWork } from '../lib/services/issue-import.mjs';
import { readyCheck } from '../lib/ready.mjs';
import { handle } from '../lib/ws/product/routes.mjs';
import { inspect, readIdea } from '../lib/ws/product/ideas.mjs';
import { acceptInPlan, acceptInSnapshot, briefChanges, snapshot } from '../lib/ws/product/drift.mjs';
import { parseCriteria, parsePlan } from '../lib/parse.mjs';
import { brief } from '../public/ws/product/brief.js';

test('ready check blocks missing facts and XL, but a vague word only warns', () => {
  const issues = readyCheck({ size: 'XL', story: 'Fast results', questions: [{ answer: '' }] });
  assert.equal(issues.filter(f => f.level === 'error').length, 5);
  assert.equal(issues.filter(f => f.level === 'warning').length, 1);
  const draft = { title: 'Export', size: 'S', story: 'Make export easy', criteria: 'Given a filter when exporting then omit unmatched rows', repos: ['api'], impact: 'Reuse query' };
  assert.deepEqual(readyCheck(draft).map(f => f.level), ['warning']);
  assert.deepEqual(readyCheck({ ...draft, story: 'Finish in 3 seconds' }), []);
});

test('shaping launches in HQ, publishing uses the exact reviewed snapshot once and persists the link', async t => {
  const root = mkdtempSync(join(tmpdir(), 'hq-product-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(new URL('./fixtures/hq/product', import.meta.url), join(root, 'product'), { recursive: true });
  const sent = [];
  const tracker = {
    name: 'Test', capabilities: { create: true, product: true }, browseUrl: key => 'https://example.test/browse/' + key,
    issueTypes: () => [{ id: '9', name: 'Story' }], search: () => [{ key: 'DEMO-111', summary: 'Export' }],
    createIssue(fields) { sent.push(fields); return { key: 'DEMO-123', url: this.browseUrl('DEMO-123') }; },
    delivery: () => ({ status: 'To do', sprint: null }),
    issue: () => ({ summary: 'Export filtered orders', description: 'Reviewed ticket' }),
  };
  const ctx = {
    root, app: process.cwd(), settings: {}, tracker: () => tracker, trackerConfigured: () => true,
    httpError: (status, message) => Object.assign(new Error(message), { status }),
    json: (_, status, data) => data,
    launchAgent: (agent, cwd, prompt) => { assert.equal(agent, 'codex'); assert.equal(cwd, root); assert.match(prompt, /product\/ideas\/export-orders\.md/); },
  };
  const current = () => readIdea(root, 'export-orders');
  const call = (action, data = {}, method = 'POST') => handle({ method }, null, 'ideas/export-orders/' + action,
    { ...ctx, readBody: () => ({ version: current().version, index: 0, ...data }) });
  await call('shape', { agent: 'codex' });
  await assert.rejects(call('review'), /blocking/);
  await call('answer', { answer: 'All pages' });
  const old = await call('review');
  await call('answer', { answer: 'Every page' });
  await assert.rejects(call('publish', { token: old.token }), /changed/);
  ctx.settings.features = { sharingreview: true, product: true };
  const sanitized = await call('review', { omit: current().tickets[0].title });
  assert.equal(sanitized.fields.summary, '[excluded]');
  const preview = await call('review');
  assert.equal(preview.duplicates[0].key, 'DEMO-111');
  assert.equal(sent.length, 0);
  assert.ok(!preview.fields.description.includes('yesterday'));
  const body = { token: preview.token, summary: 'unreviewed' };
  await call('publish', body);
  await assert.rejects(call('publish', body), /Review/);
  assert.deepEqual(sent, [preview.fields]);
  assert.equal(inspect(current()).stage, 'pushed');
  assert.equal(current().tickets[0].key, 'DEMO-123');
  assert.deepEqual(await call('delivery/0', {}, 'GET'), { status: 'To do', sprint: null });
  const linked = await handle({ method: 'GET' }, null, 'ticket/DEMO-123', { ...ctx, sprintForKey: () => null });
  assert.equal(linked.source, 'export-orders');
  assert.equal(linked.linked, true);
  assert.equal(linked.sprint, null);
  assert.equal(linked.description, 'Reviewed ticket');
  assert.equal(sent.length, 1);
});

test('a failed Product link rolls back the new local plan and board row', t => {
  const root = mkdtempSync(join(tmpdir(), 'hq-product-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'sprint-57');
  cpSync(new URL('./fixtures/hq/sprint-57', import.meta.url), dir, { recursive: true });
  const board = () => readFileSync(join(dir, 'README.md'), 'utf8');
  const before = board();
  assert.throws(() => addLocalWork(root, 57, { title: 'Export', description: 'Selected orders' }, [], () => {
    throw new Error('Idea changed');
  }), /Idea changed/);
  assert.equal(board(), before);
  assert.equal(existsSync(join(dir, 'DEMO-L1.md')), false);
});

const empty = { problem: 'Exports are slow', who: 'Managers', evidence: '', success: '', scope: '', risk: 'Large files', impact: '', questions: [] };
const planOf = (idea, criteria = '') => `# DEMO-L1: Export\n\n- **Status:** planned\n\n## Goal\n\n${brief(idea)}\n\n## Acceptance criteria\n\n${criteria}\n\n## Plan\n1. Export current page\n\n## Open questions\n`;
const drift = (was, now, md = planOf({ ...empty, ...was })) => briefChanges({ ...empty, ...now }, { submitted: snapshot({ ...empty, ...was }) }, md);

test('brief changes: each changed line is one change, formatting is none', () => {
  const was = { success: 'The export has the current page.\nNo manual cleanup.', scope: 'PDF\nEmailing the file to\nthe customer' };
  assert.deepEqual(drift(was, was), []);
  assert.deepEqual(drift(was, { success: '- No  manual cleanup.\r\n- The **export** has the\r\n  current page.', scope: '1. Emailing the file to the customer\n2. `PDF`' }), []);
  const list = drift(was, { success: 'The export has all matching pages.\nNo manual cleanup.', scope: 'Emailing the file to the customer\nArchived orders' });
  assert.deepEqual(list.map(c => [c.label, c.was, c.now, c.how]), [
    ['Success measure', 'The export has the current page.', 'The export has all matching pages.', 'replace'],
    ['Out of scope', 'PDF', 'Archived orders', 'replace']]);
  assert.deepEqual(drift(was, { ...was, scope: 'PDF' }).map(c => [c.was, c.now, c.how]), [['Emailing the file to the customer', '', 'remove']]);
  assert.deepEqual(briefChanges({ ...empty, success: 'New' }, {}, planOf(empty)), [], 'built before HQ kept what was submitted');
});

test('brief changes: accepting one changes only its line; text a developer changed stays and gets the new line next to it', () => {
  const was = { success: 'The export has the current page.', scope: 'PDF' }, now = { success: 'The export has all matching pages.', scope: 'PDF' };
  const md = planOf({ ...empty, ...was }, '- A manager exports the list').replaceAll('\n', '\r\n');
  const [c] = drift(was, now, md), after = acceptInPlan(md, c);
  assert.equal(after, md.replace('has the current page.', 'has all matching pages.'));
  assert.deepEqual(briefChanges({ ...empty, ...now }, { submitted: acceptInSnapshot(snapshot(was), c) }, after), []);
  assert.deepEqual(drift(was, now, after), [], 'a plan that already says it has nothing to accept');

  const edited = md.replace('has the current page.', 'has the current page, 50 rows at most.'), [d] = drift(was, now, edited);
  assert.equal(d.how, 'add');
  assert.equal(acceptInPlan(edited, d), edited.replace('50 rows at most.', '50 rows at most.\r\n\r\nThe export has all matching pages.'));
  const rewritten = '## Goal\nExport one page.\n\n## Plan\n1. Export\n', [e] = drift(was, now, rewritten);
  assert.equal(acceptInPlan(rewritten, e), '## Goal\nExport one page.\n\nSuccess measure\nThe export has all matching pages.\n\n## Plan\n1. Export\n');
  assert.equal(drift(was, { ...was, scope: '' }, rewritten)[0].how, 'hand', 'nothing to remove');
  assert.equal(drift(was, now, '# Plan\n')[0].how, 'hand', 'no Goal to add it to');

  const same = { success: 'None', scope: 'None' }, [n] = drift(same, { ...same, scope: 'PDF' });
  assert.match(acceptInPlan(planOf({ ...empty, ...same }), n), /Success measure\nNone\n\nOut of scope\nPDF\n/, 'the same words in another section stay');
  assert.equal(drift(same, { ...same, scope: 'PDF' }, '## Goal\nSuccess measure\nNone\n')[0].how, 'add');
});

test('brief changes and "Must exclude" lines: they and their checks stay under the changed criterion, and HQ never takes the criterion away from them', () => {
  const was = { success: '- Export the current page\n- No manual cleanup' };
  const md = planOf({ ...empty, ...was }).replace('current page\n', 'current page\n  - Must exclude: Deleted orders\n    - CLEAR (by hand, 2026-12-20): looked at 3 files\n');
  const [c] = drift(was, { success: '- Export all matching pages\n- No manual cleanup' }, md);
  assert.deepEqual([c.how, c.checked], ['replace', true]);
  const [first, second] = parseCriteria(acceptInPlan(md, c));
  assert.deepEqual([first.text, first.exclusions[0].text, first.exclusions[0].check.result, second.text], ['Export all matching pages', 'Deleted orders', 'clear', 'No manual cleanup']);
  const gone = drift(was, { success: '- No manual cleanup' }, md);
  assert.deepEqual(gone.map(x => x.how), ['hand']);
  const [more] = drift(was, { success: was.success + '\n- One row per order' }, md), added = acceptInPlan(md, more);
  assert.deepEqual(parseCriteria(added).map(x => [x.text, x.exclusions.length]), [['Export the current page', 1], ['No manual cleanup', 0], ['One row per order', 0]]);
  const scope = text => parsePlan(text, { clarify: true }).scope;
  assert.notEqual(scope(added), scope(md));
});

test('review a filtered CSV split before scheduling large downloads', async t => {
  const root = mkdtempSync(join(tmpdir(), 'hq-split-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(new URL('./fixtures/hq/product', import.meta.url), join(root, 'product'), { recursive: true });
  const current = () => readIdea(root, 'export-orders');
  const original = current().tickets;
  const features = { product: true };
  const call = (action, fields) => handle({ method: 'POST' }, null, 'ideas/export-orders/' + action, {
    root, settings: { features }, json: (_, status, data) => data,
    httpError: (status, message) => Object.assign(new Error(message), { status }),
    readBody: () => ({ version: current().version, index: 0, ...fields }),
  });
  const assumption = { claim: 'Managers open Excel', owner: 'Product', expiry: '2026-01-01', check: 'Observe a download' };
  const questions = current().questions;
  await assert.rejects(call('assumption', assumption));
  features.assumptions = true;
  await assert.rejects(call('assumption', { ...assumption, expiry: '2026-02-30' }));
  await call('assumption', assumption);
  assert.deepEqual(current().questions, questions);
  assert.equal(current().assumptions[0].claim, assumption.claim);
  const split = { first: 'Filtered CSV', later: 'Schedule large downloads', shared: 'Filter query',
    reason: 'Small exports need no queue', alternative: 'Queue every request' };
  await assert.rejects(call('split', split), /unavailable/);
  features.slices = true;
  await assert.rejects(call('split', { ...split, shared: '' }), /shared/);
  await call('split', split);
  await call('rejectDesign', { decision: 'Review limits' });
  assert.deepEqual(current().tickets, original);
  await call('split', split);
  const accept = () => call('acceptDesign', { index: 1, decision: 'Limits agreed' });
  await accept();
  await assert.rejects(accept(), /pending/);
  assert.deepEqual(current().tickets.slice(original.length).map(d => [d.title, d.design, d.key]),
    [[split.first, 2, undefined], [split.later, 2, undefined]]);
});

test('repository workflow defaults are advisory and plan fields override them', async () => {
  const { previewDefaults } = await import('../public/ws/sprint/defaults.js');
  const raw = '{"checks":["lint"],"roles":["reviewer"],"actions":["read"]}';
  const { defaults, effective } = previewDefaults(raw, '~~~workflow\n{"checks":["test"]}\n~~~');
  assert.deepEqual(effective, { ...defaults, checks: ['test'] });
  assert.throws(() => previewDefaults('{"actions":["write"]}'));
  assert.throws(() => previewDefaults(raw, '~~~workflow\n{"execute":true}\n~~~'));
  assert.deepEqual(defaults.checks, ['lint']);
});

test('a synthetic contract distinguishes page sizes without running an export', async () => {
  const { examples } = await import('../public/ws/product/examples.js');
  const rows = examples('2 | visible | 1,2\n3 | visible | 1,2,3');
  assert.deepEqual(rows.map(r => r.expected), ['1,2', '1,2,3']);
  assert.throws(() => examples('2 | visible | '));
});

test('checklists strip project details, skipped steps and previous permissions', async () => {
  const { playbook } = await import('../public/ws/sprint/playbook.js');
  const ticket = key => ({ key, done: true, workflow: { steps: [
    { id: 'pr', state: 'done', label: 'Publish private export' }, { id: 'review', state: 'skipped' },
  ] } });
  const checklist = playbook(ticket('EXPORT-1'), ticket('EXPORT-2'));
  assert.match(checklist, /fresh approval/);
  assert.doesNotMatch(checklist, /private|EXPORT|Review the diff/);
  assert.throws(() => playbook(ticket('A'), ticket('A')));
});

test('group by confirmed job, count distinct codes and expose missing customer segments', async () => {
  const { groupFor, related } = await import('../public/ws/product/demand.js');
  const all = ['filtered', 'filtered', 'invoice'].map((job, id) => ({ id, title: 'Download ' + job,
    demand: { job, kind: id ? 'internal' : 'customer', sourceId: 'A', segment: id ? 'warehouse' : 'shops', targets: 'shops,warehouse' } }));
  assert.equal(related(all[0], all).length, 2);
  const group = groupFor(all[0], all);
  assert.equal(group.members.length, 2);
  assert.equal(group.sources, 1);
  assert.deepEqual(group.gaps, ['warehouse']);
});

test('scout names a repo that is not cloned instead of failing on it', async () => {
  const { scout } = await import('../lib/ws/product/scout.mjs');
  const idea = (id, sourceId) => ({ id, title: id, tickets: [], demand: { job: 'Scout ideas', kind: 'customer', sourceId } });
  const all = [idea('one', 'shop-1'), idea('two', 'shop-2')], app = fileURLToPath(new URL('..', import.meta.url));
  const found = await scout({ findingTitles: () => [], repoList: () => [{ label: 'app', path: app }, { label: 'gone', path: join(app, 'no-such-repo') }] }, all[0], all);
  assert.match(found.evidence[0], /^app: .*scout\.mjs/);
  assert.equal(found.evidence[1], 'gone: not cloned here');
});

test('scout abstains on thin, dismissed and duplicate requests', async () => {
  const { candidate } = await import('../lib/ws/product/scout.mjs');
  const all = ['a', 'b'].map(id => ({ id, tickets: [], demand: { sourceId: id, kind: 'customer', job: 'Filtered exports' } }));
  assert.equal(candidate(all[0], [], []), null);
  assert.deepEqual(candidate(all[0], all, []).sources, ['a', 'b']);
  assert.equal(candidate(all[0], all, [{ titles: ['filtered exports.'] }]), null);
  all[1].dropped = true;
  assert.equal(candidate(all[0], all, []), null);
});

test('Product trials store only consented observations and keep a peer rejection local', async t => {
  const root = mkdtempSync(join(tmpdir(), 'hq-demand-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(new URL('./fixtures/hq/product', import.meta.url), join(root, 'product'), { recursive: true });
  const current = () => readIdea(root, 'export-orders');
  const features = { product: true };
  const call = (action, fields) => handle({ method: 'POST' }, null, 'ideas/export-orders/' + action, {
    root, settings: { features }, json: (_, status, data) => data,
    httpError: (status, message) => Object.assign(new Error(message), { status }),
    readBody: () => ({ version: current().version, ...fields }),
  });
  const attempt = { consent: 'yes', minutes: '4', success: 'yes', customerRows: 'private' };
  await assert.rejects(call('trial', attempt));
  features.demand = true;
  await assert.rejects(call('trial', { ...attempt, consent: 'no' }));
  for (let i = 0; i < 5; i++) await call('trial', attempt);
  await assert.rejects(call('trial', attempt));
  assert.deepEqual(current().trials[0], { minutes: 4, success: true });
  await call('demand', { kind: 'customer', job: 'Filtered CSV', reason: 'Hidden menu' });
  await call('peer', { verdict: 'drop', capability: 'Fleet inventory', url: 'https://example.org/peer', reason: 'Hosted fleets only' });
  assert.equal(current().peer.verdict, 'drop');
  assert.equal(current().demand.reason, 'Hidden menu');
  assert.equal(current().tickets.length, 1);
});

test('Product escapes ticket metadata and highlights Unicode evidence across case and punctuation', async t => {
  const { highlightEvidence, ideaPage } = await import('../public/ws/product/pages.js');
  const highlighted = highlightEvidence('Northwind, Árvíz!', 'NORTHWIND (árvíz) <img>');
  assert.match(highlighted, /<mark>NORTHWIND<\/mark> \(<mark>árvíz<\/mark>\)/);
  assert.doesNotMatch(highlighted, /<img>/);
  const root = mkdtempSync(join(tmpdir(), 'hq-escape-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(new URL('./fixtures/hq/product', import.meta.url), join(root, 'product'), { recursive: true });
  const { saveIdea } = await import('../lib/ws/product/ideas.mjs');
  const original = readIdea(root, 'export-orders');
  Object.assign(original.tickets[0], { design: '<img>', type: '<img>', size: '<img>' });
  saveIdea(root, original);
  const idea = inspect(readIdea(root, original.id));
  assert.equal(idea.tickets[0].design, undefined);
  const el = { querySelector: () => null, querySelectorAll: () => [] };
  // As in the shell: the page gets an object that inherits everything but `stale`.
  const shell = { settings: {}, setTitle() {}, api: async () => ({ idea, slices: true, tracker: { supported: true } }) };
  await ideaPage(el, [idea.id], Object.assign(Object.create(shell), { stale: () => false }));
  assert.doesNotMatch(el.innerHTML, /<img>/);
  assert.match(el.innerHTML, /&lt;img&gt;/);
});
