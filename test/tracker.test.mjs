// Jira adapter against a fake Jira, plus the board drift check.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createJira, markdownToWiki } from '../lib/tracker/jira.mjs';
import { createTracker, driftOf } from '../lib/tracker/index.mjs';
import { trackerContract } from './contracts/tracker.contract.mjs';

let server, url, calls = [];
const issue = (key, status, cat, subtask = false) => ({ key, fields: { summary: `S ${key}`, status: { name: status, statusCategory: { key: cat } }, issuetype: { name: subtask ? 'Sub-task' : 'Story', subtask } } });
const note = (id, body, day) => ({ id: String(id), body, author: { displayName: 'Grace' }, created: `${day}T10:00:00.000+0000` });
const busy = () => [...Array.from({ length: 300 }, (_, n) => issue(`PROJ-${1000 + n}`, 'Done', 'done')), issue('PROJ-7', 'In Progress', 'indeterminate')];
const work = (id, accountId, started, timeSpentSeconds = 3600) => ({ id: String(id), author: { accountId }, started, timeSpentSeconds, comment: 'x' });

before(async () => {
  server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: body && JSON.parse(body) });
    const json = (b, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(b));
    const u = req.url;
    if (u.startsWith('/rest/api/2/search/jql?')) return json({ issues: [issue('PROJ-9', 'To Do', 'new')] });
    if (u.startsWith('/rest/agile/1.0/issue/PROJ-9?')) return json({ fields: { status: { name: 'In progress' }, sprint: { name: 'Sprint 8', state: 'future' } } });
    if (u === '/rest/api/2/myself') return json({ displayName: 'Ada', accountId: 'acc-1', name: 'ada' });
    if (u.startsWith('/rest/agile/1.0/board?projectKeyOrId=PROJ')) return json({ values: [{ id: 42 }] });
    if (u.startsWith('/rest/agile/1.0/board?projectKeyOrId=NONE')) return json({ values: [] });
    if (u.startsWith('/rest/agile/1.0/board/42/sprint?state=active,future')) return json({ values: [
      { id: 7, name: 'Sprint 7', state: 'active', startDate: '2026-12-01T09:00:00.000Z', endDate: '2026-12-15T09:00:00.000Z' },
      { id: 8, name: 'Sprint 8', state: 'future' }] });
    if (u === '/rest/agile/1.0/board/42') return json({ id: 42, name: 'PROJ board', type: 'kanban' });
    if (u === '/rest/agile/1.0/board/43') return json({ id: 43, name: 'Busy board', type: 'kanban' });
    if (u.startsWith('/rest/agile/1.0/board/43/issue?')) {
      const q = new URL(u, url).searchParams, at = Number(q.get('startAt') ?? 0), all = busy();
      return json({ startAt: at, total: all.length, issues: all.slice(at, at + Math.min(Number(q.get('maxResults')), 50)) });
    }
    if (u === '/rest/agile/1.0/board/44') return json({ id: 44, name: 'Team scrum', type: 'scrum' });
    if (u.startsWith('/rest/agile/1.0/board/44/issue?')) return json({ issues: [issue('PROJ-9', 'To Do', 'new')] });
    if (u.startsWith('/rest/agile/1.0/board/42/issue?jql=assignee')) return json({ issues: [issue('PROJ-1', 'Done', 'done'), issue('PROJ-5', 'In Progress', 'indeterminate')] });
    if (u.startsWith('/rest/agile/1.0/board/42/issue?jql=updated')) return json({ issues: [
      { key: 'PROJ-1', fields: { summary: 'S PROJ-1', comment: { total: 3, comments: [
        note(1, 'cc [~accountid:acc-1]', '2026-12-01'), note(2, 'Ada, no mention', '2026-12-02'), note(3, '[~accountid:acc-10] someone else', '2026-12-03')] } } },
      { key: 'PROJ-2', fields: { summary: 'S PROJ-2', comment: { total: 120, comments: [] } } },
      { key: 'PROJ-3', fields: { summary: 'No comments' } }] });
    if (u.startsWith('/rest/api/2/issue/PROJ-2/comment?orderBy=-created')) return json({ comments: [note(9, 'ping [~Ada]', '2026-12-04')] });
    if (u.startsWith('/rest/agile/1.0/sprint/7/issue')) return json({ issues: [issue('PROJ-1', 'Done', 'done'), issue('PROJ-2', 'To Do', 'new'), issue('PROJ-3', 'Sub', 'new', true)] });
    if (u.startsWith('/rest/agile/1.0/sprint/8/issue')) return json({ issues: [issue('PROJ-9', 'To Do', 'new')] });
    if (u.startsWith('/rest/api/2/issue/PROJ-1?')) return json((i => ({ ...i, fields: { ...i.fields, description: 'h1. Goal\n* a' } }))(issue('PROJ-1', 'Done', 'done')));
    if (u.startsWith('/rest/api/2/issue/NOPE-1?')) return json({ errorMessages: ['Issue does not exist'] }, 404);
    if (u === '/rest/api/2/issue/PROJ-1/transitions' && req.method === 'GET') return json({ transitions: [{ id: '31', name: 'Reopen', to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } }] });
    if (u === '/rest/api/2/issue/PROJ-1/transitions') return res.writeHead(204).end();
    if (u.startsWith('/rest/api/2/issue/PROJ-1/comment') && req.method === 'GET') return json({ comments: [{ body: 'RELEASE INFO:\n- none', created: '2026-12-02T10:00:00.000+0000' }] });
    if (u === '/rest/api/2/issue/PROJ-1/comment') return json({ id: '1' }, 201);
    if (u.startsWith('/rest/api/2/issue/createmeta/PROJ/issuetypes')) return json({ issueTypes: [{ id: '10001', name: 'Bug', subtask: false }, { id: '10003', name: 'Sub-task', subtask: true }], total: 2 });
    if (u.startsWith('/rest/api/2/issue/createmeta/DC/issuetypes')) return json({ values: [{ id: '1', name: 'Bug', subtask: false }], isLast: true });
    if (u === '/rest/api/2/issue') {
      const { summary } = calls.at(-1).body.fields;
      if (summary === 'no answer') return req.socket.destroy();
      if (summary === 'gateway') return res.writeHead(504).end('<html>');
      if (summary === 'cut off') return res.writeHead(201, { 'content-type': 'application/json' }).end('{"key":');
      return summary === 'no team' ? json({ errorMessages: [], errors: { customfield_10050: 'Team is required.' } }, 400) : json({ id: '9', key: 'PROJ-10' }, 201);
    }
    if (u.startsWith('/rest/api/2/issue/PROJ-1/worklog?')) return json({ worklogs: [
      work(1, 'acc-1', '2026-11-30T23:59:00.000+0000'), work(2, 'acc-1', '2026-12-01T01:00:00.000+0100'), work(3, 'acc-10', '2026-12-01T09:00:00.000+0000'),
      work(4, 'acc-1', '2026-12-01T23:30:00.000+0000', 1800), work(5, 'acc-1', '2026-12-02T00:00:00.000+0000')] });
    if (u === '/rest/api/2/issue/PROJ-1/worklog') return json({ id: '6' }, 201);
    if (u.startsWith('/rest/api/2/issue/PROJ-2/worklog')) return json({ errorMessages: ['Time Tracking is not enabled.'] }, 404);
    res.writeHead(404).end();
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

trackerContract('Jira', { create: (a = {}) => createJira({ url, ...a }), auth: { user: 'a@x', token: 't' }, project: 'PROJ', key: 'PROJ-1', missing: 'NOPE-1' });

test('Jira: not configured without URL or token; Basic with an email, Bearer without', async () => {
  assert.equal(createJira({ url }).configured(), false);
  await assert.rejects(createJira({ url }).me(), /Jira is not set up/);
  calls = [];
  assert.deepEqual(await createJira({ url, user: 'a@x', token: 't' }).me(), { name: 'Ada' });
  assert.equal(calls[0].auth, `Basic ${Buffer.from('a@x:t').toString('base64')}`);
  await createJira({ url: url + '/', token: 'pat' }).me();
  assert.equal(calls[1].auth, 'Bearer pat');
});

test('Jira: sprints with my issues, active sprint, issue, transitions, comments, errors', async () => {
  const j = createJira({ url, user: 'a@x', token: 't' });
  const sprints = await j.sprints('PROJ');
  assert.deepEqual(sprints.map(s => [s.name, s.state, s.start, s.issues.length]), [['Sprint 7', 'active', '2026-12-01', 3], ['Sprint 8', 'future', null, 1]]);
  assert.match(calls.find(c => c.url.includes('/sprint/7/issue')).url, /jql=assignee%20%3D%20currentUser\(\)/);
  const active = await j.activeSprint('PROJ');
  assert.deepEqual(active.sprint, { name: 'Sprint 7', start: '2026-12-01', end: '2026-12-15' });
  assert.deepEqual(active.issues[0], { key: 'PROJ-1', summary: 'S PROJ-1', type: 'Story', subtask: false, status: 'Done', category: 'done' });
  assert.deepEqual(await j.issue('PROJ-1'), { key: 'PROJ-1', summary: 'S PROJ-1', type: 'Story', subtask: false, status: 'Done', category: 'done', description: 'h1. Goal\n* a' });
  await assert.rejects(j.issue('NOPE-1'), /Jira 404 — not found or not visible to you: Issue does not exist/);
  assert.deepEqual(await j.statusChoices('PROJ-1'), [{ id: '31', name: 'In Progress', action: 'Reopen', category: 'inprogress' }]);
  await j.transition('PROJ-1', '31');
  assert.deepEqual(calls.at(-1).body, { transition: { id: '31' } });
  assert.deepEqual(await j.comments('PROJ-1'), [{ text: 'RELEASE INFO:\n- none', createdAt: '2026-12-02T10:00:00.000+0000' }]);
  await j.addComment('PROJ-1', '**Test results (HQ)** · `x`');
  assert.deepEqual(calls.at(-1).body, { body: '*Test results (HQ)* · {{x}}' });
  assert.equal(j.browseUrl('PROJ-1'), `${url}/browse/PROJ-1`);
  await assert.rejects(createJira({ url, token: 't' }).sprints('NONE'), /no scrum board for project NONE/);
});

test('Jira: mentions of me by account id or username, newest first, since a time, from the cache', async () => {
  const j = createJira({ url, user: 'a@x', token: 't' });
  const all = await j.mentions('PROJ', '2026-11-30T00:00:00Z');
  assert.deepEqual(all.map(m => [m.key, m.id]), [['PROJ-2', '9'], ['PROJ-1', '1']]);
  assert.deepEqual(all[1], { id: '1', key: 'PROJ-1', title: 'S PROJ-1', text: 'cc [~accountid:acc-1]', by: 'Grace', url: `${url}/browse/PROJ-1?focusedCommentId=1`, at: '2026-12-01T10:00:00.000Z' });
  const asked = j.stats.requests;
  assert.deepEqual((await j.mentions('PROJ', '2026-11-30T00:00:01Z')).length, 2);
  assert.equal(j.stats.requests, asked);
  assert.deepEqual((await j.mentions('PROJ', '2026-12-02T00:00:00Z')).map(m => m.key), ['PROJ-2']);
});

test('Jira: issue types of Cloud and Data Center; a sub-task and a bug as Jira gets them', async () => {
  const j = createJira({ url, token: 't' });
  assert.deepEqual(await j.issueTypes('PROJ'), [{ id: '10001', name: 'Bug', subtask: false }, { id: '10003', name: 'Sub-task', subtask: true }]);
  assert.deepEqual(await j.issueTypes('DC'), [{ id: '1', name: 'Bug', subtask: false }]);
  assert.deepEqual(await j.createIssue({ project: 'PROJ', type: '10003', parent: 'PROJ-1', summary: 'Add the index' }), { key: 'PROJ-10', url: `${url}/browse/PROJ-10` });
  assert.deepEqual(calls.at(-1).body, { fields: { project: { key: 'PROJ' }, issuetype: { id: '10003' }, summary: 'Add the index', parent: { key: 'PROJ-1' } } });
  await j.createIssue({ project: 'PROJ', type: '10001', summary: 'Export fails', description: '**Steps**\n1. Open' });
  assert.deepEqual(calls.at(-1).body, { fields: { project: { key: 'PROJ' }, issuetype: { id: '10001' }, summary: 'Export fails', description: '*Steps*\n# Open' } });
});

test('Product searches Jira by summary, sends labels and reads delivery independently of assignee', async () => {
  const j = createJira({ url, token: 't' });
  assert.equal((await j.search('Export "orders"', 'PROJ'))[0].key, 'PROJ-9');
  assert.equal(new URL(calls.at(-1).url, url).searchParams.get('jql'), 'project = "PROJ" AND summary ~ "Export" AND summary ~ "orders"');
  await j.createIssue({ project: 'PROJ', type: '10001', summary: 'Export orders', labels: ['export'], description: '**Criteria**' });
  const fields = calls.at(-1).body.fields;
  assert.deepEqual(fields.labels, ['export']);
  assert.equal(fields.description, '*Criteria*');
  assert.equal(fields.sprint, undefined);
  assert.deepEqual(await j.delivery('PROJ-9'), { status: 'In progress', sprint: 'Sprint 8' });
});

test('Jira: a refused write says why; one without an answer says to look first and clears the cache', async () => {
  const j = createJira({ url, token: 't' });
  const create = summary => j.createIssue({ project: 'PROJ', type: '10001', summary });
  await assert.rejects(create('no team'), /^Error: Jira 400: Team is required\.$/);
  for (const summary of ['no answer', 'cut off', 'gateway']) {
    await j.issue('PROJ-1');
    const asked = j.stats.requests;
    await assert.rejects(create(summary), e => e.status === 502 && /may or may not have made the change/.test(e.message));
    await j.issue('PROJ-1');
    assert.equal(j.stats.requests, asked + 2, 'the issue is asked again');
  }
});

test('Jira: a write that never reached Jira says so and why', async () => {
  const closed = http.createServer().listen(0, '127.0.0.1');
  await new Promise(r => closed.once('listening', r));
  const { port } = closed.address();
  await new Promise(r => closed.close(r));
  for (const [to, why] of [[`http://127.0.0.1:${port}`, 'ECONNREFUSED'], ['jira.example.com', 'ERR_INVALID_URL'], ['jira.example.com:8080', 'unknown scheme']]) {
    await assert.rejects(createJira({ url: to, token: 't' }).addComment('PROJ-1', 'x'),
      e => e.status === 502 && e.message.startsWith(`Jira could not be reached (${why}), so nothing was changed.`));
  }
});

test('Jira: a ticket without a project, type or summary is a 400 and no request', async () => {
  const j = createJira({ url, token: 't' });
  for (const gap of [{ project: '' }, { type: '' }, { summary: ' ' }]) {
    await assert.rejects(j.createIssue({ project: 'PROJ', type: '10001', summary: 'x', ...gap }), e => e.status === 400);
  }
  assert.equal(j.stats.requests, 0);
});

test('markdownToWiki: numbered lists, also mixed with bullets', () => {
  assert.equal(markdownToWiki('1. a\n   - b\n   - c\n2. d\n\n- e\n  1. f'), '# a\n#* b\n#* c\n# d\n\n* e\n*# f');
});

test('markdownToWiki: numbers stay right, as Jira counts every list from 1', () => {
  const cases = {
    '1. a\n\n2. b\n\n   - c\n\n3. d': '# a\n# b\n#* c\n# d',
    '1. a\n   more\n2. b': '# a\n   more\n# b',
    '15. December release': '15. December release',
    '3. c\n   - d\n4. e': '3. c\n* d\n\n4. e',
    '- a\n2. b': '* a\n\n2. b',
    '- a\n  3. b\n- c': '* a\n  3. b\n* c',
    '1. a\n```text\nx\n```\n2. b': '# a\n{noformat}\nx\n{noformat}\n2. b',
    '1. a\n\nText\n\n2. b': '# a\n\nText\n\n2. b',
  };
  for (const [md, wiki] of Object.entries(cases)) assert.equal(markdownToWiki(md), wiki);
});

test('markdownToWiki: an item is nested under its own list only, one level at any indent', () => {
  const cases = {
    '1. a\n\nText\n\n  - b': '# a\n\nText\n\n* b',
    '1. a\n# T\n  - b': '# a\nh1. T\n* b',
    '1. a\n    - b\n        - c\n    - d\n2. e': '# a\n#* b\n#** c\n#* d\n# e',
    '- a\n\t- b': '* a\n** b',
  };
  for (const [md, wiki] of Object.entries(cases)) assert.equal(markdownToWiki(md), wiki);
});

test('Jira: my work log entries of a day, without those of others or of the days around it', async () => {
  const j = createJira({ url, user: 'a@x', token: 't' });
  assert.deepEqual(await j.worklogs('PROJ-1', '2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z'), [
    { id: '2', started: '2026-12-01T00:00:00.000Z', seconds: 3600 }, { id: '4', started: '2026-12-01T23:30:00.000Z', seconds: 1800 }]);
  const asked = new URL(url + calls.findLast(c => c.url.includes('/worklog')).url).searchParams;
  assert.ok(Number(asked.get('startedAfter')) < Date.parse('2026-12-01T00:00:00Z'), 'an entry at midnight is part of the day');
  assert.equal(Number(asked.get('startedBefore')), Date.parse('2026-12-02T00:00:00Z'));
  await assert.rejects(j.worklogs('PROJ-2', '2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z'), /Jira 404 .*Time Tracking is not enabled/);
});

test('Jira: adds a work log entry; no comment is left out', async () => {
  const j = createJira({ url, user: 'a@x', token: 't' });
  await j.addWorklog('PROJ-1', { started: '2026-12-01T10:10:00+01:00', seconds: 9000, comment: '- Add `x`' });
  assert.deepEqual([calls.at(-1).method, calls.at(-1).url], ['POST', '/rest/api/2/issue/PROJ-1/worklog']);
  assert.deepEqual(calls.at(-1).body, { started: '2026-12-01T09:10:00.000+0000', timeSpentSeconds: 9000, comment: '* Add {{x}}' });
  await j.addWorklog('PROJ-1', { started: '2026-12-01T09:10:00.000Z', seconds: 900, comment: '' });
  assert.deepEqual(calls.at(-1).body, { started: '2026-12-01T09:10:00.000+0000', timeSpentSeconds: 900 });
  await assert.rejects(j.addWorklog('PROJ-2', { started: '2026-12-01T09:10:00.000Z', seconds: 900 }), /Time Tracking is not enabled/);
});

test('markdownToWiki: headings, lists, code blocks, tables, links', () => {
  assert.equal(markdownToWiki('# T\n- a **b**\n  - c\n```text\nx | y\n```\n| A | B |\n|---|---|\n| 1 | 2 |\n[l](https://e.x)'),
    'h1. T\n* a *b*\n** c\n{noformat}\nx | y\n{noformat}\n|| A || B ||\n| 1 | 2 |\n[l|https://e.x]');
});

test('createTracker picks the adapter; unknown type or no URL is not configured', () => {
  const t = createTracker({ type: 'jira', url, token: 't' });
  assert.equal(t.name, 'Jira');
  assert.equal(t.configured(), true);
  assert.equal(createTracker({ type: 'nope', url }), null);
  assert.equal(createTracker({}).configured(), false);
});

test('driftOf: missing, extra, and statuses worth fixing', () => {
  const sprint = { issues: [{ key: 'P-1', status: 'Done', category: 'done' }, { key: 'P-2', status: 'To Do', category: 'todo' }, { key: 'P-3', category: 'todo' }, { key: 'P-4', subtask: true }] };
  const d = driftOf([{ key: 'P-1', status: 'PR' }, { key: 'P-2', status: 'in progress' }, { key: 'P-9', title: 'x', status: 'planned' }], sprint, 'Jira');
  assert.deepEqual(d.missing.map(i => i.key), ['P-3']);
  assert.deepEqual(d.extra, [{ key: 'P-9', title: 'x' }]);
  assert.deepEqual(d.status.map(s => s.hint), ['done in Jira, not on the board', 'work started, Jira still to do']);
});

test('Jira kanban: the project\'s Kanban board, my issues, done ones only when recent', async () => {
  const j = createJira({ url, user: 'a@x', token: 't' });
  calls = [];
  const k = await j.kanban('PROJ', { doneDays: 7 });
  assert.deepEqual(k.board, { id: 42, name: 'PROJ board' });
  assert.deepEqual(k.issues.map(i => [i.key, i.category]), [['PROJ-1', 'done'], ['PROJ-5', 'inprogress']]);
  assert.match(calls.find(c => c.url.startsWith('/rest/agile/1.0/board?')).url, /type=kanban/);
  assert.equal(decodeURIComponent(calls.find(c => c.url.includes('/issue?jql=')).url.split('jql=')[1].split('&')[0]),
    'assignee = currentUser() AND (statusCategory != Done OR updated >= -7d) ORDER BY updated DESC');
  calls = [];
  await j.kanban('PROJ', { doneDays: 0 });
  assert.equal(decodeURIComponent(calls.find(c => c.url.includes('/issue?jql=')).url.split('jql=')[1].split('&')[0]), 'assignee = currentUser() ORDER BY updated DESC', '0 keeps every done issue');
  await assert.rejects(j.kanban('NONE'), e => e.status === 409 && /no kanban board/.test(e.message));
});

test('Jira kanban: reads past the first page, so open work behind many done issues is not lost', async () => {
  const k = await createJira({ url, user: 'a@x', token: 't', board: 43 }).kanban('PROJ', { doneDays: 0 });
  assert.equal(k.issues.length, 301);
  assert.ok(k.issues.some(i => i.key === 'PROJ-7'));
});

test('Jira kanban: a board id that names a scrum board is an error the card shows, not its backlog', async () => {
  await assert.rejects(createJira({ url, user: 'a@x', token: 't', board: 44 }).kanban('PROJ'),
    e => e.status === 409 && /board 44 \(Team scrum\) is a scrum board/.test(e.message));
});

test('Jira kanban: the local board\'s open tickets are asked for by key, also when done long ago', async () => {
  calls = [];
  await createJira({ url, user: 'a@x', token: 't' }).kanban('PROJ', { doneDays: 7, keys: ['PROJ-3', 'PROJ-4'] });
  assert.equal(decodeURIComponent(calls.find(c => c.url.includes('/issue?jql=')).url.split('jql=')[1].split('&')[0]),
    'assignee = currentUser() AND (statusCategory != Done OR updated >= -7d OR key in ("PROJ-3", "PROJ-4")) ORDER BY updated DESC');
  assert.match(calls.find(c => c.url.includes('/issue?jql=')).url, /validateQuery=false/, 'a key Jira no longer has must not fail the query');
});

test('driftOf on a Kanban board: a done ticket on one side only has aged out, not drifted', () => {
  const board = { issues: [{ key: 'P-1', status: 'Done', category: 'done' }, { key: 'P-2', status: 'Done', category: 'done' }, { key: 'P-3', status: 'To Do', category: 'todo' }] };
  const tickets = [{ key: 'P-1', status: 'in progress' }, { key: 'P-8', title: 'old', status: 'done — shipped' }, { key: 'P-9', title: 'x', status: 'planned' }];
  const d = driftOf(tickets, board, 'Jira', { kanban: true });
  assert.deepEqual(d.missing.map(i => i.key), ['P-3']);
  assert.deepEqual(d.extra, [{ key: 'P-9', title: 'x' }]);
  assert.deepEqual(d.status.map(s => s.hint), ['done in Jira, not on the board']);
  const scrum = driftOf(tickets, board, 'Jira');
  assert.deepEqual([scrum.missing.map(i => i.key), scrum.extra.map(x => x.key)], [['P-2', 'P-3'], ['P-8', 'P-9']]);
});
