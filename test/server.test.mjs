// End-to-end: the real server on a throwaway copy of the HQ (sprint-57 + REPOS.md in a fresh git repo).
import './setup.mjs'; // first, also when this file is run without --import
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { appendFileSync, existsSync, mkdtempSync, mkdirSync, cpSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { workdays } from '../lib/risk.mjs';
import { brief as handoff } from '../public/ws/product/brief.js';
import { briefCard } from '../public/ws/sprint/brief.js';
import { capacityCard, deadlineCard, kpis, lanes, nextCard, planning } from '../public/ws/sprint/board.js';
import { reviewNote, wipNote } from '../public/ws/sprint/dialogs.js';
import sessionRoutes from '../lib/routes/sessions.mjs';
import { boundaryCases, readLimit } from '../public/ws/sprint/boundary.js';
import { criteriaCard } from '../public/ws/sprint/criteria.js';
import { measureCard } from '../public/ws/sprint/measure.js';
import { replyCard, replyText } from '../public/ws/sprint/reply.js';
import { waitCard } from '../public/ws/sprint/waits.js';
import { freePort } from './fixtures/free-port.mjs';

const SRC = fileURLToPath(new URL('fixtures/hq/', import.meta.url)); // frozen copy: live plans keep changing
const APP = fileURLToPath(new URL('../server.mjs', import.meta.url));
const PORT = 4900 + Math.floor(Math.random() * 100);
const BASE = `http://127.0.0.1:${PORT}`;
let dir, server, serverEnv;

const gitEnv = { GIT_AUTHOR_NAME: 'hq-test', GIT_AUTHOR_EMAIL: 'hq-test@localhost', GIT_COMMITTER_NAME: 'hq-test', GIT_COMMITTER_EMAIL: 'hq-test@localhost' };
const git = (...args) => execFileSync('git', ['-C', dir, ...args], { env: { ...process.env, ...gitEnv } }).toString();
const post = (path, body, headers = { 'content-type': 'application/json', 'x-hq': '1' }) =>
  fetch(BASE + path, { method: 'POST', headers, body: JSON.stringify({ sprint: 57, ...body }) });
const read = p => readFileSync(join(dir, p), 'utf8');

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'hq-test-'));
  cpSync(join(SRC, 'sprint-57'), join(dir, 'sprint-57'), { recursive: true });
  cpSync(join(SRC, 'REPOS.md'), join(dir, 'REPOS.md'));
  mkdirSync(join(dir, 'projects'));
  writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { tracker: { command: 'x' } } }));
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-q', '-m', 'fixture');
  server = spawn(process.execPath, [APP], { env: serverEnv = { ...process.env, ...gitEnv, HQ_DIR: dir, PORT: String(PORT), CLAUDE_PROJECTS: join(dir, 'projects'), CODEX_SESSIONS: join(dir, 'codex'), COPILOT_SESSIONS: join(dir, 'copilot'),
    HQ_CODEX: 'hq-test-no-such-codex-cli', HQ_CLAUDE: 'hq-test-no-such-claude-cli', // never launch a real terminal from tests
    HQ_LEGACY_ENV: 'off', // nor call the real Bitbucket or Jenkins with tokens from the Windows environment
    HQ_FETCH_MINUTES: '0', // nor fetch the real repos
    HQ_SETTINGS: join(dir, '.config', 'settings.json'), // nor touch the app's own workspace settings
    HQ_NOTES_DATA: join(dir, 'notes-data'),
    HQ_SECRETS: join(dir, '.config', 'secrets.bin'), // nor read the real tokens
    HQ_REPOS_ROOT: fileURLToPath(new URL('../../../', import.meta.url)) } }); // the real repo root, not the temp dir's parent
  let startup = '';
  server.stderr.on('data', chunk => { startup = (startup + chunk).slice(-1000); });
  for (let i = 0; i < 150 && server.exitCode === null; i++) {
    try { await fetch(BASE + '/api/sprints'); return; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('server did not start ' + startup);
});
after(() => { server?.kill(); rmSync(dir, { recursive: true, force: true }); });

test('POSTs from other sites are refused', async () => {
  assert.equal((await post('/api/refresh', {}, { 'content-type': 'text/plain' })).status, 403); // simple cross-site form/fetch
  assert.equal((await post('/api/refresh', {}, { 'content-type': 'application/json', 'x-hq': '1', origin: 'https://evil.example' })).status, 403);
  assert.equal((await post('/api/refresh', {})).status, 200);
});

test('local tasks require an existing ticket, a server-side preview and same-origin confirmation', async () => {
  const res = await fetch(BASE + '/api/tasks?sprint=57&key=4033');
  assert.equal(res.status, 200);
  assert.ok((await res.json()).repos.length > 0);
  assert.equal((await post('/api/tasks/run', { key: '4033', repo: 0, command: 'npm run build' })).status, 400);
  assert.equal((await post('/api/tasks/run', { key: '4033', repo: 0, task: 'build', fingerprint: 'stale' })).status, 409);
  assert.equal((await post('/api/tasks/stop', { key: '4033', id: 'missing' })).status, 404);
  assert.equal((await post('/api/tasks/run', { key: '4033' }, { 'content-type': 'application/json' })).status, 403);
  assert.equal((await fetch(BASE + '/api/tasks/output?sprint=57&key=4033&id=missing')).status, 404);
});

test('a character split across two chunks of a request arrives whole', async () => {
  const body = Buffer.from(JSON.stringify({ renameProfile: 'Work ✅' })), at = body.indexOf('✅') + 1;
  const status = await new Promise((done, fail) => {
    const req = http.request(BASE + '/api/settings', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hq': '1' } }, res => done(res.resume().statusCode)).on('error', fail);
    req.write(body.subarray(0, at));
    setTimeout(() => req.end(body.subarray(at)), 100);
  });
  assert.equal(status, 200);
  assert.equal((await (await fetch(BASE + '/api/settings')).json()).profiles[0].name, 'Work ✅');
  assert.equal((await post('/api/settings', { renameProfile: 'Default' })).status, 200);
});

test('set status writes plan + README row; stale expectation is a 409 and writes nothing', async () => {
  const before = read('sprint-57/README.md');
  const stale = await post('/api/ticket/status', { key: '4122', status: 'done', expect: 'PR' });
  assert.equal(stale.status, 409);
  assert.equal(read('sprint-57/README.md'), before);

  const ok = await post('/api/ticket/status', { key: '4122', status: 'in progress', note: 'simulators first', expect: 'planned' });
  assert.equal(ok.status, 200);
  assert.match(read('sprint-57/DEMO-4122.md'), /^- \*\*Status:\*\* in progress$/m);
  assert.match(read('sprint-57/README.md'), /\| DEMO-4122 \|.*\| in progress — simulators first \|/);
  assert.equal((await post('/api/ticket/status', { key: '4122', status: 'shipped' })).status, 400);
});

test('handover: one Markdown note from the ticket view, with plan steps, open questions and repos', async () => {
  const { markdown } = await (await fetch(`${BASE}/api/handover?key=4033&sprint=57`)).json();
  assert.match(markdown, /^# Handover: DEMO-4033 Export a customer's data on request\n/);
  assert.match(markdown, /## Plan steps\n\n1\. Export endpoint in customer-service\./);
  assert.match(markdown, /- Q1 Which permission guards the export\?/);
  assert.match(markdown, /### customer-service\n- Stage: /);
  assert.equal((await (await fetch(`${BASE}/api/handover?key=9999&sprint=57`)).json()).error !== undefined, true);
});

test('decisions: listed per repo, written only to a worktree of the ticket, learned notes only from the sprint', async () => {
  assert.ok(Array.isArray((await (await fetch(`${BASE}/api/decisions?key=4033&sprint=57`)).json()).repos));
  const r = await post('/api/decisions', { key: '4033', repo: 'no-such-repo', decision: 'Stream it' });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /no worktree for DEMO-4033/);
  assert.ok(Array.isArray((await (await fetch(`${BASE}/api/learned?sprint=57`)).json()).notes));
  assert.equal((await post('/api/learned', { texts: ['Not a note of this sprint'] })).status, 400);
});

test('flow: a logged status move and PR make the ticket measured; the others are listed as not measured', async () => {
  const month = new Date().toISOString().slice(0, 7);
  const ago = d => new Date(Date.now() - d * 864e5).toISOString();
  mkdirSync(join(dir, 'events'), { recursive: true });
  appendFileSync(join(dir, 'events', `${month}.jsonl`), [
    { at: ago(3), kind: 'hq.ticket.status', key: 'DEMO-4061', text: 'Status → in progress' },
    { at: ago(2), kind: 'pr.opened', key: 'DEMO-4061', repo: 'api-gateway', text: 'api-gateway PR #1 opened' },
  ].map(e => JSON.stringify(e)).join('\n') + '\n');
  const f = await (await fetch(`${BASE}/api/flow?sprint=57`)).json();
  const t = f.tickets.find(x => x.key === 'DEMO-4061');
  assert.ok(t.working >= 0 && t.age >= t.working && t.pickup != null && t.review === undefined);
  assert.ok(f.unmeasured.includes('DEMO-4109'));
  assert.deepEqual(f.sprints.map(s => s.n), [57]);
});

test('answer a question', async () => {
  const t = await (await fetch(`${BASE}/api/ticket?key=4123&sprint=57`)).json();
  const q = t.plan.questions[1];
  const r = await post('/api/ticket/answer', { key: '4123', index: 1, expect: q.text, answer: 'Keep settings.global.manage.' });
  assert.equal(r.status, 200);
  const after = await (await fetch(`${BASE}/api/ticket?key=4123&sprint=57`)).json();
  assert.equal(after.plan.questions[1].open, false);
  assert.match(after.md, /ANSWERED \(scope [0-9a-f]{8}, \d{4}-\d{2}-\d{2}\): Keep settings\.global\.manage\./);
});

test('clarify: export which? → ask the owner → a changed goal asks for a review → all matching; off, plans work as before', async () => {
  const plan = 'sprint-57/DEMO-4061.md', before = read(plan), other = read('sprint-57/DEMO-4033.md');
  const ticket = async () => (await fetch(`${BASE}/api/ticket?key=4061&sprint=57`)).json();
  const asked = t => t.plan.questions.findIndex(q => q.text.startsWith('Export which'));
  const board = async () => (await (await fetch(`${BASE}/api/sprint?sprint=57`)).json()).tickets.find(t => t.key === 'DEMO-4061').openQuestions;
  const answer = (index, q, text) => post('/api/ticket/answer', { key: '4061', index, expect: q.text, scope: q.scope, answer: text });
  const open = await board();
  try {
    assert.equal((await post('/api/ticket/question', { key: '4061', text: 'Export which? Who to ask: Ada.' })).status, 200);
    let t = await ticket();
    const i = asked(t), q = t.plan.questions[i];
    assert.deepEqual([q.open, q.who, await board()], [true, 'Ada', open + 1], 'a missing answer stays visible');
    assert.equal((await answer(i, q, 'Current page')).status, 200);
    assert.deepEqual([(await ticket()).plan.questions[i].open, await board()], [false, open]);

    writeFileSync(join(dir, plan), read(plan).replace(/^## Goal\r?\n/m, '$&Managers export every matching order. '));
    assert.equal((await answer(i, q, 'Current page')).status, 409, 'a page from before the change cannot confirm it');
    t = await ticket();
    const stale = t.plan.questions[i];
    assert.deepEqual([stale.open, stale.who, stale.review.answer, await board()], [true, 'Ada', 'Current page', open + 1]);
    const people = await (await fetch(`${BASE}/api/questions?sprint=57`)).json();
    assert.ok(people.find(g => g.person.startsWith('Ada')).questions.some(x => x.key === 'DEMO-4061' && x.review));
    assert.match((await (await fetch(`${BASE}/api/mcp/read?key=4061&part=questions`)).json()).text, /Answered on .*"Current page".*confirm it before use/);

    assert.equal((await post('/api/settings', { features: { clarify: false } })).status, 200);
    t = await ticket();
    assert.deepEqual([t.plan.scope, t.plan.questions[i].open, t.plan.questions[i].review, await board()], [undefined, false, undefined, open]);
    assert.ok(!(await (await fetch(`${BASE}/api/session?key=4061&sprint=57`)).json()).presets.some(p => p.id === 'clarify'));
    const text = read(plan);
    assert.equal((await post('/api/ticket/question', { key: '4061', text: 'Another?' })).status, 409);
    assert.equal(read(plan), text);

    assert.equal((await post('/api/settings', { features: { clarify: true } })).status, 200);
    assert.equal((await answer(i, stale, 'All matching')).status, 200);
    assert.deepEqual([(await ticket()).plan.questions[i].open, await board()], [false, open]);
    assert.match(read(plan), /ANSWERED \(scope [^)]*\): Current page\r?\n {2}ANSWERED \(scope [^)]*\): All matching/, 'the earlier answer stays in the plan');
    assert.equal(read('sprint-57/DEMO-4033.md'), other);
  } finally {
    await post('/api/settings', { features: { clarify: true } });
    writeFileSync(join(dir, plan), before);
  }
});

test('board lanes: by status, a note after the status is ignored, an unknown status gets a lane and no ticket is lost', () => {
  const t = (key, status, done = false) => ({ key, status, done });
  const show = tickets => lanes(tickets).map(l => [l.title, l.tickets.map(x => x.key).join(' ')]);
  assert.deepEqual(show([]), [['Planned', ''], ['In progress', ''], ['PR', ''], ['Done', '']]);
  assert.deepEqual(show([t('DEMO-1', 'in progress — waits for the API'), t('DEMO-2', 'PR'), t('DEMO-3', 'done — released', true), t('DEMO-4', 'On hold'),
    t('DEMO-5', 'Blocked'), t('DEMO-6', undefined), t('DEMO-7', 'planned'), t('DEMO-8', 'In progress (backend)')]),
  [['Planned', 'DEMO-6 DEMO-7'], ['In progress', 'DEMO-1 DEMO-8'], ['PR', 'DEMO-2'], ['Blocked', 'DEMO-5'], ['on hold', 'DEMO-4'], ['Done', 'DEMO-3']]);
  assert.deepEqual(lanes([], true).map(l => l.id), ['planned', 'in progress', 'pr', 'blocked', 'done'], 'every status is there to drop a card on');
});

test('one export answer unblocks both API work and QA: on, its questions free both tickets; off, the questions are as before', async () => {
  const plans = ['sprint-57/DEMO-4061.md', 'sprint-57/DEMO-4122.md'], before = plans.map(read);
  const questions = async () => (await (await fetch(`${BASE}/api/questions?sprint=57`)).json()).flatMap(g => g.questions);
  const blockedBy = (i, keys) => writeFileSync(join(dir, plans[i]), before[i].replace(/^- \*\*Status:\*\*.*$/m, `$&\n- **Blocked by:** ${keys}`));
  const off = await questions();
  try {
    blockedBy(0, 'DEMO-4033');
    blockedBy(1, 'DEMO-4033, DEMO-4061');
    assert.deepEqual(await questions(), off, 'off by default: the lines change nothing');

    await post('/api/settings', { features: { unblock: true } });
    const on = await questions();
    assert.deepEqual(on.filter(q => q.key === 'DEMO-4033').map(q => [q.unblocks.toSorted(), q.cycles]), Array(3).fill([['DEMO-4061', 'DEMO-4122'], []]));
    assert.ok(on.filter(q => q.key === 'DEMO-4123').every(q => !q.unblocks.length && !q.cycles.length), 'an unrelated ticket frees nothing');
    assert.deepEqual(on.map(({ unblocks: _u, cycles: _c, ...q }) => q), off, 'the questions themselves stay as they were');
  } finally {
    await post('/api/settings', { features: { unblock: false } });
    plans.forEach((p, i) => writeFileSync(join(dir, p), before[i]));
  }
});

test('start next: on, the board offers the one ready ticket and says why the others wait; the button only opens the start dialog; off, the board is as before', async () => {
  const plans = ['sprint-57/DEMO-4061.md', 'sprint-57/DEMO-4122.md', 'sprint-57/DEMO-4123.md', 'sprint-57/DEMO-4033.md'], before = plans.map(read);
  const sprint = async () => (await fetch(`${BASE}/api/sprint?sprint=57`)).json();
  const blockedBy = (i, keys) => writeFileSync(join(dir, plans[i]), before[i].replace(/^- \*\*Status:\*\*.*$/m, `- **Status:** planned\n- **Blocked by:** ${keys}`));
  const working = t => !t.done && /^(in progress|pr)\b/i.test(t.planStatus ?? t.status);
  const volatile = ({ next: _n, scannedAt: _s, ...view }) => view;
  try {
    blockedBy(0, 'DEMO-4033, DEMO-4122');
    blockedBy(1, 'DEMO-4061');
    writeFileSync(join(dir, plans[2]), before[2].replace(/^\| (calendar-service|web-app) \|.*\n/gm, ''));
    writeFileSync(join(dir, plans[3]), before[3].replace(/`C:\\code\\demo\\([\w-]+)`/g, '`C:\\no-such-root\\$1-gone`'));
    const off = await sprint();
    assert.ok(!('next' in off), 'off by default: no suggestion');

    await post('/api/settings', { features: { unblock: true } });
    const on = await sprint();
    assert.deepEqual(volatile(on), volatile(off), 'the board itself stays as it was');
    assert.deepEqual([on.next.next, on.next.wip, on.next.full], ['DEMO-4123', on.tickets.filter(working).length, false]);
    assert.deepEqual(on.next.ready.map(r => [r.key, r.why]), [['DEMO-4123', 'Low priority']]);
    const reasons = Object.fromEntries(on.next.skipped.map(s => [s.key, s.reason]));
    assert.deepEqual(Object.keys(reasons).sort(), ['DEMO-4033', 'DEMO-4061', 'DEMO-4122'], 'done DEMO-4109 and DEMO-4094 in review are not offered');
    assert.equal(reasons['DEMO-4061'], 'in a cycle: DEMO-4061 → DEMO-4122 → DEMO-4061');
    assert.equal(reasons['DEMO-4122'], 'in a cycle: DEMO-4122 → DEMO-4061 → DEMO-4122');
    assert.match(reasons['DEMO-4033'], /^repository unavailable: customer-service: path not found; web-app: path not found; config-repo: path not found$/);

    const card = nextCard(on.next);
    assert.match(card, /data-act="start-next" data-key="DEMO-4123"/);
    assert.equal(card.match(/data-act=/g).length, 1, 'one button, and it only opens the start dialog');
    assert.match(card, /cycle<\/span>/);
    assert.doesNotMatch(nextCard({ ...on.next, next: null, full: true, wip: 3, wipLimit: 3 }), /data-act/, 'at the limit nothing can be started from here');
    assert.equal(nextCard(off.next), '');
    assert.deepEqual(planning(off, null), [], 'no Planning row when nothing is turned on');
    assert.deepEqual(planning({ next: { ...on.next, next: null, full: true, wip: 3, wipLimit: 3 } }, { name: 'Jira', drift: { missing: [{ key: 'DEMO-9' }], extra: [], status: [] } }).map(x => [x.id, x.says, x.attn]),
      [['next', 'at limit 3/3', true], ['drift', '1 to look at', true]]);
  } finally {
    await post('/api/settings', { features: { unblock: false } });
    plans.forEach((p, i) => writeFileSync(join(dir, p), before[i]));
  }
});

test('board numbers: only filters appear above the board', () => {
  const t = (key, extra) => ({ key, status: 'planned', done: false, openQuestions: 0, risks: [], checks: [], repos: [], sessions: { active: 0, waiting: 0 }, ...extra });
  const html = kpis({ method: 'scrum', tickets: [t('DEMO-1', { repos: [{ stage: 'commits', dirty: 2 }] }), t('DEMO-2', { sessions: { active: 1, waiting: 0, build: { ok: false } } })] });
  assert.deepEqual([...html.matchAll(/data-kpi="(\w+)"/g)].map(m => m[1]), ['all', 'working', 'build', 'dirty']);
  assert.doesNotMatch(html, /<a /);
});

test('waiting reasons: off, no waits and marking is refused; on, a wait is marked once, ended, logged without a name and counted in workdays', async () => {
  const ticket = async () => (await fetch(`${BASE}/api/ticket?key=4122&sprint=57`)).json();
  const flow = async () => (await fetch(`${BASE}/api/flow?sprint=57`)).json();
  const mark = { key: '4122', for: 'customer', note: 'missing sample file', since: '2026-12-14' };
  try {
    assert.ok(!('waits' in await ticket()), 'off by default: the ticket view has no waits');
    assert.ok(!('waits' in await flow()), 'off by default: the Flow page is as before');
    assert.equal((await post('/api/ticket/wait', mark)).status, 409);

    await post('/api/settings', { features: { waits: true } });
    assert.deepEqual((await ticket()).waits.marked, []);
    assert.equal((await flow()).waits, true);
    assert.equal((await post('/api/ticket/wait', { ...mark, for: 'Alex' })).status, 400, 'a reason, not a person');
    assert.equal((await post('/api/ticket/wait/end', { key: '4122' })).status, 409, 'nothing to end');
    assert.equal((await post('/api/ticket/wait', mark)).status, 200);
    assert.equal((await post('/api/ticket/wait', mark)).status, 409, 'not started twice');
    assert.equal((await ticket()).waits.marked[0].to, null, 'open: still waiting');
    assert.equal((await post('/api/ticket/wait/end', { key: '4122', until: '2026-12-13' })).status, 400, 'not before it started');
    assert.equal((await post('/api/ticket/wait/end', { key: '4122', until: '2026-12-16' })).status, 200);

    const [w] = (await ticket()).waits.marked;
    assert.deepEqual([w.reason, w.days], ['customer: missing sample file', 2]);
    const logged = readdirSync(join(dir, 'events')).filter(f => f.endsWith('.jsonl')).flatMap(f => read(join('events', f)).trim().split('\n')).map(l => JSON.parse(l))
      .filter(e => e.kind.startsWith('hq.ticket.wait'));
    assert.deepEqual(logged.map(e => [e.key, e.text, Object.keys(e.data ?? {}).sort()]), [
      ['DEMO-4122', 'Waiting for customer: missing sample file', ['for', 'note', 'since']],
      ['DEMO-4122', 'Wait ended: customer: missing sample file', ['until']],
    ]);
    assert.match(waitCard((await ticket()).waits), /customer: missing sample file[\s\S]*2026-12-14 → 2026-12-16 · 2 d[\s\S]*Mark waiting/);
    assert.equal(waitCard(undefined), '');
  } finally {
    await post('/api/settings', { features: { waits: false } });
  }
});

test('prerequisite deadlines: on, the board dates each open blocker back from the waiting ticket and flags a missing estimate; off, the board is as before', async () => {
  const plans = ['sprint-57/DEMO-4122.md', 'sprint-57/DEMO-4123.md'], before = plans.map(read);
  const sprint = async () => (await fetch(`${BASE}/api/sprint?sprint=57`)).json();
  const volatile = ({ deadlines: _d, scannedAt: _s, ...view }) => view;
  try {
    writeFileSync(join(dir, plans[0]), before[0].replace(/^- \*\*Status:\*\*.*$/m, '$&\n- **Blocked by:** DEMO-4061\n- **Needed by:** 2026-12-11\n- **Estimate:** 2-3 days\n- **Buffer:** 1 day'));
    writeFileSync(join(dir, plans[1]), before[1].replace(/^- \*\*Status:\*\*.*$/m, '$&\n- **Blocked by:** DEMO-4033'));
    const off = await sprint();
    assert.ok(!('deadlines' in off), 'off by default: no deadlines');

    await post('/api/settings', { features: { deadlines: true } });
    const on = await sprint();
    assert.deepEqual(volatile(on), volatile(off), 'the board itself stays as it was');
    assert.equal(on.deadlines.release, '2026-12-14', 'the sprint end from the board title');
    const rows = Object.fromEntries(on.deadlines.rows.map(r => [r.key, r]));
    assert.deepEqual(Object.keys(rows).sort(), ['DEMO-4033', 'DEMO-4061'], 'only the two prerequisites');
    assert.deepEqual(rows['DEMO-4061'].last, { earliest: '2026-12-07', latest: '2026-12-08' });
    assert.deepEqual([rows['DEMO-4033'].last, rows['DEMO-4033'].missing], [null, ['DEMO-4123']]);

    const card = deadlineCard(on.deadlines);
    assert.match(card, /done by 2026-12-07 to 2026-12-08/);
    assert.match(card, /no estimate<\/span> <span class="muted">DEMO-4123 has none/);
    assert.doesNotMatch(card, /data-act/, 'read only: no button');
    assert.equal(deadlineCard(off.deadlines), '');
  } finally {
    await post('/api/settings', { features: { deadlines: false } });
    plans.forEach((p, i) => writeFileSync(join(dir, p), before[i]));
  }
});

test('reviewer capacity: on, three PRs for one data team with one slot a day leave two waiting, on the board and in the start dialog; off, both are as before', async () => {
  const plans = ['sprint-57/DEMO-4033.md', 'sprint-57/DEMO-4094.md', 'sprint-57/DEMO-4122.md'], before = plans.map(read), settingsFile = join(dir, '.config', 'settings.json'), settings = existsSync(settingsFile) ? read('.config/settings.json') : null;
  const sprint = async () => (await fetch(`${BASE}/api/sprint?sprint=57`)).json();
  const session = async key => (await fetch(`${BASE}/api/session?key=${key}&sprint=57`)).json();
  const volatile = ({ capacity: _c, scannedAt: _s, ...view }) => view;
  try {
    plans.forEach((p, i) => writeFileSync(join(dir, p), before[i].replace(/^- \*\*Status:\*\*.*$/m, '$&\n- **Review team:** @acme/data')));
    const [off, offSession] = [await sprint(), await session('4033')];
    assert.ok(!('capacity' in off) && !('review' in offSession), 'off by default: no capacity');

    assert.equal((await post('/api/settings', { instance: { reviewSlots: '@linus: Mon 1' } })).status, 400, 'a person gets no slots');
    await post('/api/settings', { features: { reviewcap: true }, instance: { reviewSlots: '@acme/data: Mon 1, Tue 1, Wed 1, Thu 1, Fri 1' } });
    const on = await sprint();
    assert.deepEqual(volatile(on), volatile(off), 'the board itself stays as it was');
    const [data] = on.capacity.teams, first = data.cells[0];
    assert.deepEqual([data.team, data.entered, first.arrive.sort(), first.slots, first.waiting], ['@acme/data', true, ['DEMO-4033', 'DEMO-4094', 'DEMO-4122'], 1, 2]);
    assert.deepEqual(on.capacity.unknown.map(u => [u.key, u.missing]).sort(), [['DEMO-4061', 'team'], ['DEMO-4123', 'team']], 'no team line, nothing changed: named, not guessed');
    assert.match(capacityCard(on.capacity), /2 waiting/);
    assert.doesNotMatch(capacityCard(on.capacity), /data-act/, 'read only: no button');

    const note = (await session('4033')).review;
    assert.deepEqual([note.short[0].team, note.short[0].waiting], ['@acme/data', 2]);
    assert.match(reviewNote(note), /@acme\/data: 3 pull requests expected .* for 1 slot, 2 waiting/);
    assert.equal((await session('4123')).review.missing, 'team');

    await post('/api/settings', { instance: { reviewSlots: '@acme/web: Mon 5' } });
    const unowned = (await sprint()).capacity.teams[0];
    assert.deepEqual([unowned.entered, unowned.cells[0].slots, unowned.cells[0].waiting], [false, 0, 3], 'a code owner team without slots has none');
    assert.equal(capacityCard(off.capacity), '');
    assert.equal(reviewNote(offSession.review), '');
  } finally {
    await post('/api/settings', { features: { reviewcap: false }, instance: { reviewSlots: '' } });
    if (settings === null) rmSync(settingsFile);
    else writeFileSync(settingsFile, settings);
    plans.forEach((p, i) => writeFileSync(join(dir, p), before[i]));
  }
});

test('work in progress warning: on, starting one more names the ticket in review that could move and allows an incident; off, the start dialog is as before', async () => {
  const session = async key => (await fetch(`${BASE}/api/session?key=${key}&sprint=57`)).json();
  const volatile = ({ snapshot: _s, context: _c, ...s }) => s;
  const off = await session('4123'), settings = read('.config/settings.json');
  assert.ok(!('wip' in off), 'off by default: no warning');
  try {
    await post('/api/settings', { features: { wipwarn: true }, instance: { reviewLimit: 1 } });
    const on = await session('4123');
    assert.deepEqual(volatile({ ...on, wip: undefined }), volatile({ ...off, wip: undefined }), 'the rest of the dialog stays as it was');
    assert.ok(on.wip.over.includes('1 of 1 in review'));
    assert.deepEqual([on.wip.move.key, on.wip.move.status], ['DEMO-4094', 'PR']);
    assert.match(on.wip.move.why, /pull request waits for review/);
    assert.equal((await session('4094')).wip, null, 'the ticket in review itself adds nothing');
    const note = wipNote(on.wip);
    assert.match(note, /Could move instead: <b>DEMO-4094<\/b>/);
    assert.match(note, /name="incident"/);
    assert.doesNotMatch(note, /required/, 'advice only: Start works without the box');
    assert.equal(wipNote(off.wip), '');
  } finally {
    await post('/api/settings', { features: { wipwarn: false }, instance: { reviewLimit: '' } });
    writeFileSync(join(dir, '.config', 'settings.json'), settings);
  }
  const start = sessionRoutes({}).find(r => r.method === 'POST' && r.path === '/api/session');
  const result = { agent: 'claude', folder: 'C:\\hq' };
  assert.equal(start.audit({ b: { incident: true }, result }), 'Started claude in C:\\hq · incident: started past the work in progress limit');
  assert.equal(start.audit({ b: {}, result }), 'Started claude in C:\\hq', 'without the box the log line is as before');
});

test('the Plan tab omits acceptance criteria when the server leaves them out', () => {
  assert.equal(criteriaCard(undefined), '');
});

test('Export CSV → Hidden columns → Must exclude: an export that passes its tests shows the violation beside the criterion; off, nothing of it shows', async () => {
  const ticket = async key => (await fetch(`${BASE}/api/ticket?key=${key}&sprint=57`)).json();
  const codes = t => t.checks.map(c => c.code).filter(c => c.startsWith('exclusion'));
  const plan = 'sprint-57/DEMO-4033.md', tests = 'sprint-57/DEMO-4033-test-plan.md', before = read(plan), other = await ticket('4123');
  writeFileSync(join(dir, tests), '| T1 | Export CSV | L2 | export | 86 rows | ✅ |\n');
  globalThis.marked = await import('marked');
  try {
    const start = (await ticket('4033')).criteria[0], expect = { criterion: start.text, exclusion: 'Hidden columns' };
    assert.match(criteriaCard([start]), /Export CSV[^]*not checked[^]*Hidden columns/);
    assert.doesNotMatch(criteriaCard([start]), /not found/, 'unchecked never shows as passed');

    const note = 'Column internal_margin is hidden on the page and is in the file';
    assert.equal((await post('/api/ticket/exclusion/check', { key: '4033', criterion: 0, exclusion: 0, expect, result: 'violated', note })).status, 200);
    const bad = await ticket('4033');
    assert.deepEqual(codes(bad), ['exclusion-violated']);
    const [first, second] = [criteriaCard([bad.criteria[0]]), criteriaCard([bad.criteria[1]])];
    assert.match(first, /Export CSV[^]*violated[^]*Hidden columns[^]*internal_margin[^]*Recorded by hand · \d{4}-/);
    assert.doesNotMatch(second, /violated/);
    assert.match(read(plan), /  - Must exclude: Hidden columns\n    - VIOLATED \(by hand, \d{4}-\d{2}-\d{2}\): Column internal_margin/);

    assert.equal((await post('/api/ticket/exclusion', { key: '4033', criterion: 0, expect: start.text, text: 'Deleted orders' })).status, 200);
    assert.deepEqual((await ticket('4033')).criteria[0].exclusions.map(x => [x.text, x.check?.result ?? null]), [['Hidden columns', 'violated'], ['Deleted orders', null]]);
    assert.equal((await post('/api/ticket/exclusion/check', { key: '4033', criterion: 0, exclusion: 1, expect, result: 'clear', note: 'x' })).status, 409);

    const saved = read(plan);
    assert.equal((await post('/api/settings', { features: { exclusions: false } })).status, 200);
    const off = await ticket('4033');
    assert.deepEqual([off.criteria, codes(off), criteriaCard(off.criteria)], [[], [], '']);
    assert.equal((await post('/api/ticket/exclusion', { key: '4033', criterion: 0, expect: start.text, text: 'Emails' })).status, 409);
    assert.equal((await post('/api/ticket/exclusion/check', { key: '4033', criterion: 0, exclusion: 0, expect, result: 'clear', note: 'x' })).status, 409);
    assert.equal(read(plan), saved, 'off leaves the plan file alone');
  } finally {
    delete globalThis.marked;
    await post('/api/settings', { features: { exclusions: true } });
    writeFileSync(join(dir, plan), before);
    rmSync(join(dir, tests));
    await post('/api/refresh', {});
  }
  const { plan: p, md, checks } = await ticket('4123');
  assert.deepEqual([p, md, checks], [other.plan, other.md, other.checks], 'a ticket without exclusions stays as it was');
});

test('a file with 86 copies of the first order still has 86 rows: HQ asks for that wrong result, keeps it and reopens the answers; off or done, it does not ask', async () => {
  const ticket = async key => (await fetch(`${BASE}/api/ticket?key=${key}&sprint=57`)).json();
  const asks = t => criteriaCard(t.criteria, t.done).match(/Name a wrong result/g)?.length ?? 0;
  const plan = 'sprint-57/DEMO-4033.md', tests = 'sprint-57/DEMO-4033-test-plan.md', before = read(plan);
  writeFileSync(join(dir, tests), '| T1 | Count the rows | L2 | export | 86 rows | ✅ |\n');
  globalThis.marked = await import('marked');
  try {
    const start = await ticket('4033'), expect = start.criteria[2].text, text = '86 copies of the first order';
    assert.deepEqual(start.criteria.map(c => [c.numeric, c.exclusions.length]), [[true, 1], [false, 0], [true, 0]]);
    assert.equal(asks(start), 1, 'not for the criterion without an amount, nor the one that excludes something already');
    assert.match(criteriaCard([start.criteria[2]], start.done), /86 order rows[^]*Which one would still meet this\?[^]*Name a wrong result/);
    assert.deepEqual([asks({ ...start, done: true }), asks(await ticket('4123'))], [0, 0]);

    assert.equal((await post('/api/ticket/answer', { key: '4033', index: 0, expect: start.plan.questions[0].text, scope: start.plan.scope, answer: 'export:read' })).status, 200);
    assert.equal((await ticket('4033')).plan.questions[0].open, false);
    assert.equal((await post('/api/ticket/exclusion', { key: '4033', criterion: 2, expect, text })).status, 200);
    const named = await ticket('4033');
    assert.match(read(plan), /has 86 order rows\n  - Must exclude: 86 copies of the first order\n/);
    assert.equal(asks(named), 0);
    assert.equal(named.plan.questions[0].review.answer, 'export:read', 'a named wrong result narrows the scope, so the answer waits for review');

    assert.equal((await post('/api/ticket/exclusion/check', { key: '4033', criterion: 2, exclusion: 0, expect: { criterion: expect, exclusion: text }, result: 'violated', note: 'All 86 rows have order id 1001' })).status, 200);
    const bad = await ticket('4033');
    assert.match(criteriaCard([bad.criteria[2]]), /86 order rows[^]*violated[^]*86 copies of the first order[^]*order id 1001/);
    assert.deepEqual(bad.checks.map(c => c.code).filter(c => /^(exclusion|test)/.test(c)), ['exclusion-violated'], 'although the row count passes');

    writeFileSync(join(dir, plan), before);
    assert.equal((await post('/api/settings', { features: { exclusions: false } })).status, 200);
    assert.equal(asks(await ticket('4033')), 0);
    assert.equal(read(plan), before);
  } finally {
    delete globalThis.marked;
    await post('/api/settings', { features: { exclusions: true } });
    writeFileSync(join(dir, plan), before);
    rmSync(join(dir, tests));
    await post('/api/refresh', {});
  }
});

test('page size of 50, tried with 0, 1, 49, 50 and 51 matches: only confirmed cases reach the test plan, not run yet, and the plan keeps its scope; off, nothing shows or is written', async () => {
  const ticket = async key => (await fetch(`${BASE}/api/ticket?key=${key}&sprint=57`)).json();
  const plan = 'sprint-57/DEMO-4033.md', tests = 'sprint-57/DEMO-4033-test-plan.md', before = read(plan), criterion = 'The order list has a page size of 50', other = await ticket('4123');
  const button = /data-act="boundary"/;
  globalThis.marked = await import('marked');
  try {
    writeFileSync(join(dir, plan), before.replace('## Repositories', `- ${criterion}\n\n## Repositories`));
    await post('/api/refresh', {});
    const start = await ticket('4033'), index = start.criteria.findIndex(c => c.text === criterion);
    assert.match(criteriaCard(start.criteria, start.done, true), button);
    assert.equal((await post('/api/ticket/answer', { key: '4033', index: 0, expect: start.plan.questions[0].text, scope: start.plan.scope, answer: 'export:read' })).status, 200);
    const planned = read(plan), { cases } = boundaryCases({ what: 'matches', ...readLimit(criterion) });
    assert.deepEqual(cases.map(c => Number(/: (\d+),/.exec(c.name)[1])), [0, 1, 49, 50, 51]);

    const add = list => post('/api/ticket/boundary', { key: '4033', criterion: index, expect: criterion, cases: list.map(c => ({ name: c.name, expected: c.suggested })) });
    const blank = await add(cases);
    assert.deepEqual([blank.status, existsSync(join(dir, tests))], [400, false], 'no expected result for 0 matches: nothing is written');
    cases[0].suggested = 'The text "No orders found"';
    assert.equal((await add(cases.slice(0, 4))).status, 200);
    const added = await ticket('4033');
    assert.equal(added.testPlan.match(/\| ⏳ \|/g).length, 4);
    assert.match(added.testPlan, /\| B1 \| Number of matches: 0, page size 50 \|  \|  \| The text "No orders found" \| ⏳ \|/);
    assert.doesNotMatch(added.testPlan, /\|\s*✅\s*\||Number of matches: 51/);
    assert.notEqual(added.workflow.steps.find(s => s.id === 'testplan').state, 'done');
    assert.deepEqual([read(plan), added.plan.scope, added.plan.questions[0].open], [planned, start.plan.scope, false]);

    const saved = read(tests);
    assert.equal((await add(cases)).status, 409);
    assert.equal((await post('/api/ticket/boundary', { key: '4033', criterion: 0, expect: criterion, cases: [{ name: 'x', expected: 'y' }] })).status, 409);
    assert.equal(read(tests), saved);
    assert.equal((await add(cases.slice(4))).status, 200);
    assert.ok(read(tests).startsWith(saved.trimEnd()), 'the rows that were there stay');

    const last = read(tests);
    for (const id of ['boundary', 'exclusions']) {
      assert.equal((await post('/api/settings', { features: { [id]: false } })).status, 200);
      assert.equal((await post('/api/ticket/boundary', { key: '4033', criterion: index, expect: criterion, cases: [{ name: 'x', expected: 'y' }] })).status, 409);
      await post('/api/settings', { features: { [id]: true } });
    }
    assert.equal(read(tests), last);
    assert.doesNotMatch(criteriaCard(start.criteria, start.done, false), button);
  } finally {
    delete globalThis.marked;
    await post('/api/settings', { features: { exclusions: true, boundary: true } });
    writeFileSync(join(dir, plan), before);
    rmSync(join(dir, tests), { force: true });
    await post('/api/refresh', {});
  }
  const { plan: p, testPlan, checks, workflow } = await ticket('4123');
  assert.deepEqual([p, testPlan, checks, workflow], [other.plan, other.testPlan, other.checks, other.workflow], 'another ticket stays as it was');
});

test('minutes spent cleaning a download: off, nothing shows or is written; on, a baseline and a follow-up of the same task are compared and a new unit is refused', async () => {
  const ticket = async key => (await fetch(`${BASE}/api/ticket?key=${key}&sprint=57`)).json();
  const file = join(dir, 'measures', 'DEMO-4033.json'), other = await ticket('4123');
  const measure = { key: '4033', statement: 'Cleaning a download takes less time', task: 'Clean one monthly download until it imports', unit: 'minutes',
    counts: 'From opening the file to a clean import; one person; the March download', decision: 'Keep it if it saves 10 minutes', by: '2027-02-01' };
  try {
    assert.equal('measure' in other, false, 'off by default: the ticket view is as before');
    assert.equal(measureCard(other.measure), '');
    assert.equal((await post('/api/ticket/measure', { ...measure, baseline: { value: 42 } })).status, 409);
    assert.equal(existsSync(file), false);

    await post('/api/settings', { features: { measure: true } });
    assert.equal((await ticket('4123')).measure, null);
    assert.match(measureCard(null), /data-act="measure"/);
    assert.equal((await post('/api/ticket/measure', { ...measure, unit: '' })).status, 400);
    const saved = await post('/api/ticket/measure', { ...measure, baseline: { value: 42, at: '2026-12-01' } });
    assert.deepEqual([saved.status, (await saved.json()).path], [200, 'measures/DEMO-4033.json']);
    const { measure: m } = await ticket('4033');
    assert.deepEqual([m.baseline.value, m.followups, JSON.parse(read('measures/DEMO-4033.json')).observations.length], [42, [], 1]);

    const follow = body => post('/api/ticket/measure/observe', { key: '4033', kind: 'followup', scope: m.scope, ...body });
    assert.equal((await follow({ value: 15, at: '2026-12-02' })).status, 200);
    assert.equal((await post('/api/ticket/measure', { ...measure, unit: 'seconds' })).status, 409, 'the baseline fixed the unit');
    const after = await ticket('4033');
    assert.deepEqual([after.measure.unit, after.measure.followups.map(o => o.change)], ['minutes', [-27]]);
    assert.match(measureCard(after.measure), /-27 minutes \(-64 %\)/);

    assert.equal((await post('/api/ticket/measure', { ...measure, unit: 'seconds', baseline: { value: 2520, at: '2026-12-03' } })).status, 200);
    assert.equal((await follow({ value: 900 })).status, 409, 'a follow-up for what the page showed before is refused');
    const now = (await ticket('4033')).measure;
    assert.deepEqual([now.baseline.value, now.followups, now.other.map(o => o.value)], [2520, [], [42, 15]]);
    assert.match(measureCard(now), /2 not compared/);

    const kept = read('measures/DEMO-4033.json');
    await post('/api/settings', { features: { measure: false } });
    assert.equal((await follow({ value: 900, scope: now.scope })).status, 409);
    assert.equal(read('measures/DEMO-4033.json'), kept);
    assert.equal('measure' in await ticket('4033'), false);
  } finally {
    await post('/api/settings', { features: { measure: false } });
    rmSync(join(dir, 'measures'), { recursive: true, force: true });
  }
  const { plan, checks, workflow } = await ticket('4123');
  assert.deepEqual([plan, checks, workflow], [other.plan, other.checks, other.workflow], 'another ticket stays as it was');
});

test('tell the requester how to export only yesterday\'s shipments: after the release is confirmed, one local draft per requester, nothing sent', async () => {
  const ticket = async key => (await fetch(`${BASE}/api/ticket?key=${key}&sprint=57`)).json();
  const other = await ticket('4123'), source = 'https://tracker.example.com/browse/DEMO-4109';
  const files = ['sprint-57/README.md', 'sprint-57/DEMO-4109.md'].map(read);
  const mira = t => ({ key: '4109', requester: 'Mira', source,
    text: replyText(t, 'Mira', source).replace('How to use it:', 'How to use it: open Shipments, set the date filter to Yesterday and choose Export.') });
  try {
    const off = await ticket('4109');
    assert.equal('replies' in off, false, 'off by default: the ticket view is as before');
    assert.equal(replyCard(off.replies), '');
    assert.equal((await post('/api/ticket/reply', mira(off))).status, 409);

    await post('/api/settings', { features: { replies: true } });
    const shipped = await ticket('4109');
    assert.deepEqual(shipped.replies, { drafts: [], path: 'replies/DEMO-4109.json', released: false }, 'done, but the release info step is not');
    assert.equal(replyCard(shipped.replies), '');
    assert.equal((await post('/api/ticket/reply', mira(shipped))).status, 409);

    assert.equal((await post('/api/workflow/mark', { key: '4109', step: 'release', state: 'done' })).status, 200);
    const released = await ticket('4109');
    assert.match(replyCard(released.replies), /data-act="reply"/);
    const saved = await post('/api/ticket/reply', mira(released));
    assert.deepEqual([saved.status, (await saved.json()).path], [200, 'replies/DEMO-4109.json']);
    assert.equal((await post('/api/ticket/reply', { key: '4109', requester: 'Jon', source, text: 'Hi Jon, Mira asked for this too.' })).status, 409, 'no combined details');
    assert.equal((await post('/api/ticket/reply', { key: '4109', requester: 'Mira and Jon', source, text: 'Hi both' })).status, 400, 'no combined message');
    assert.equal((await post('/api/ticket/reply', { key: '4109', requester: 'Jon', source: 'a message in the support chat', text: 'Hi Jon, it is released.' })).status, 200);

    const stored = JSON.parse(read('replies/DEMO-4109.json'));
    assert.deepEqual(stored.drafts.map(d => [d.requester, d.source, d.release]), [['Mira', source, null], ['Jon', 'a message in the support chat', null]]);
    assert.match(stored.drafts[0].text, /^Hi Mira,\n\nyou asked for this in https:\/\/tracker\.example\.com\/browse\/DEMO-4109\. It is released now: .*\(DEMO-4109\)\.\n\nHow to use it: open Shipments, set the date filter to Yesterday and choose Export\./);
    const card = replyCard((await ticket('4109')).replies);
    assert.equal(card.match(/data-copy=/g).length, 2, 'one reply to copy per person');
    assert.deepEqual(['sprint-57/README.md', 'sprint-57/DEMO-4109.md'].map(read), files, 'nothing else is written');

    const kept = read('replies/DEMO-4109.json');
    await post('/api/settings', { features: { replies: false } });
    assert.equal('replies' in await ticket('4109'), false);
    assert.equal((await post('/api/ticket/reply', mira(released))).status, 409);
    assert.equal(read('replies/DEMO-4109.json'), kept);
  } finally {
    await post('/api/settings', { features: { replies: false } });
    await post('/api/workflow/mark', { key: '4109', step: 'release', state: null });
    rmSync(join(dir, 'replies'), { recursive: true, force: true });
  }
  const { plan, checks, workflow } = await ticket('4123');
  assert.deepEqual([plan, checks, workflow], [other.plan, other.checks, other.workflow], 'another ticket stays as it was');
});

test('ask whether the manager still deletes rows by hand: after the release is confirmed, one check-in shows when due and its answer leaves delivery as it was', async () => {
  const ticket = async key => (await fetch(`${BASE}/api/ticket?key=${key}&sprint=57`)).json();
  const due = async () => (await (await fetch(`${BASE}/api/measures/due`)).json()).checkins;
  const day = new Date().toLocaleDateString('sv-SE'), other = await ticket('4123');
  const ask = { key: '4109', question: 'Does the manager still delete rows by hand?', owner: 'Ada', due: day };
  try {
    assert.deepEqual(await due(), [], 'off by default');
    assert.equal((await post('/api/ticket/measure/checkin', ask)).status, 409);
    await post('/api/settings', { features: { measure: true } });
    assert.equal((await post('/api/ticket/measure', { key: '4109', statement: 'The manager no longer deletes rows by hand', task: 'Clean the weekly order list',
      unit: 'rows deleted by hand', counts: 'One weekly list, the manager', decision: 'Keep the import filter if no rows are deleted by hand' })).status, 200);
    const shipped = await ticket('4109');
    assert.deepEqual([shipped.done, shipped.measure.released], [true, false], 'done, but the release info step is not');
    assert.doesNotMatch(measureCard(shipped.measure), /measure-checkin/);
    assert.equal((await post('/api/ticket/measure/checkin', ask)).status, 409);

    assert.equal((await post('/api/workflow/mark', { key: '4109', step: 'release', state: 'done' })).status, 200);
    const released = await ticket('4109');
    assert.equal(released.measure.released, true);
    assert.match(measureCard(released.measure), /data-act="measure-checkin"/);
    assert.equal((await post('/api/ticket/measure/checkin', { ...ask, owner: '' })).status, 400);
    assert.equal((await post('/api/ticket/measure/checkin', ask)).status, 200);
    assert.deepEqual(await due(), [{ key: 'DEMO-4109', statement: 'The manager no longer deletes rows by hand', question: ask.question, owner: 'Ada', due: day }]);
    assert.match(measureCard((await ticket('4109')).measure), /Does the manager still delete rows by hand\?.*due/);

    const files = ['sprint-57/README.md', 'sprint-57/DEMO-4109.md'].map(read);
    assert.equal((await post('/api/ticket/measure/answer', { key: '4109', result: 'yes' })).status, 400);
    assert.equal((await post('/api/ticket/measure/answer', { key: '4109', result: 'not solved', note: 'Still deletes duplicates on Mondays' })).status, 200);
    assert.equal((await post('/api/ticket/measure/answer', { key: '4109', result: 'solved' })).status, 409, 'one answer');
    const after = await ticket('4109');
    assert.deepEqual([after.readmeStatus, after.plan?.status, after.done, after.workflow.steps, after.workflow.current],
      [released.readmeStatus, released.plan?.status, true, released.workflow.steps, released.workflow.current], 'not solved does not undo the delivery');
    assert.deepEqual(['sprint-57/README.md', 'sprint-57/DEMO-4109.md'].map(read), files);
    assert.deepEqual([after.measure.checkin.answer.result, await due()], ['not solved', []]);
    assert.match(measureCard(after.measure), /Not solved/);

    await post('/api/settings', { features: { measure: false } });
    assert.deepEqual(await due(), []);
    assert.equal((await post('/api/ticket/measure/answer', { key: '4109', result: 'solved' })).status, 409);
  } finally {
    await post('/api/settings', { features: { measure: false } });
    await post('/api/workflow/mark', { key: '4109', step: 'release', state: null });
    rmSync(join(dir, 'measures'), { recursive: true, force: true });
  }
  const { plan, checks, workflow } = await ticket('4123');
  assert.deepEqual([plan, checks, workflow], [other.plan, other.checks, other.workflow], 'another ticket stays as it was');
});

test('workflow: the ticket says where it stands; skipping a step moves it on, is kept and logged; undo brings it back', async () => {
  const ticket = async () => (await (await fetch(`${BASE}/api/ticket?key=4122&sprint=57`)).json()).workflow;
  const w = await ticket();
  assert.equal(w.steps[0].id, 'plan');
  const at = w.steps.findIndex(s => s.id === w.current);
  assert.ok(at >= 0);
  const r = await post('/api/workflow/mark', { key: '4122', step: w.current, state: 'skipped' });
  assert.equal(r.status, 200);
  const moved = await r.json();
  assert.equal(moved.steps[at].state, 'skipped');
  assert.notEqual(moved.current, w.current);
  assert.equal(JSON.parse(read('workflows/DEMO-4122.json')).marks[w.current].state, 'skipped');
  assert.equal((await ticket()).current, moved.current);
  assert.equal((await post('/api/workflow/mark', { key: '4122', step: 'nope', state: 'done' })).status, 400);
  assert.equal((await (await post('/api/workflow/mark', { key: '4122', step: w.current, state: null })).json()).current, w.current);
  const kinds = (await (await fetch(`${BASE}/api/events/recent?key=4122&kinds=hq.workflow.mark,workflow.step`)).json()).events.map(e => e.kind);
  assert.deepEqual(kinds, ['hq.workflow.mark', 'workflow.step', 'hq.workflow.mark', 'workflow.step']);
});

test('a dialog write goes into the event log once, and open pages get it; a refused write does not', async () => {
  const stream = await fetch(BASE + '/api/events');
  const reader = stream.body.getReader();
  // The observer may record session events meanwhile; only HQ's own writes are counted.
  const logged = () => readdirSync(join(dir, 'events')).filter(f => f.endsWith('.jsonl'))
    .flatMap(f => read(join('events', f)).trim().split('\n')).map(l => JSON.parse(l)).filter(e => e.kind.startsWith('hq.'));
  const before = logged().length;
  assert.equal((await post('/api/ticket/status', { key: '4123', status: 'shipped' })).status, 400);
  assert.equal(logged().length, before, 'a refused write is not logged');
  assert.equal((await post('/api/ticket/status', { key: '4123', status: 'blocked' })).status, 200);
  const all = logged();
  assert.equal(all.length, before + 1);
  assert.deepEqual((({ kind, key, text }) => ({ kind, key, text }))(all.at(-1)), { kind: 'hq.ticket.status', key: 'DEMO-4123', text: 'Status → blocked' });
  let seen = '';
  while (!seen.includes('hq.ticket.status')) seen += new TextDecoder().decode((await reader.read()).value);
  assert.match(seen, /"kind":"event".*"key":"DEMO-4123"/);
  await reader.cancel();

  const recent = q => fetch(`${BASE}/api/events/recent?${q}`).then(async r => [r.status, await r.json()]);
  const [, mine] = await recent('key=4123&kinds=hq.ticket.status,hq.ticket.answer');
  assert.deepEqual(mine.events.map(e => e.kind), ['hq.ticket.status', 'hq.ticket.answer'], 'newest first, this ticket, these kinds');
  assert.deepEqual((await recent(`since=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`))[1].events, []);
  assert.equal((await recent('limit=1'))[1].events.length, 1);
  assert.equal((await recent('since=yesterday-ish'))[0], 400);
  const today = await (await fetch(BASE + '/api/today')).json();
  assert.ok(today.recent.some(e => e.kind === 'hq.ticket.status'), 'Today gets the last day of events');
  assert.equal(today.polls.length, 6);

  const board = await (await fetch(BASE + '/api/sprint')).json();
  const risks = key => board.tickets.find(t => t.key === key).risks;
  assert.deepEqual(risks('DEMO-4123').find(r => r.reason === 'blocked'),
    { reason: 'blocked', text: 'Blocked', since: all.at(-1).at, next: { label: 'Answer the questions', tab: 'questions' } }, 'blocked since HQ set it; its questions are open');
  assert.ok(risks('DEMO-4061').some(r => r.reason === 'question'));
  assert.ok(board.tickets.filter(t => t.done).every(t => !t.risks.length));
});

test('start session: preview offers HQ folder + prompt with the ticket key; launch refused without CLI', async () => {
  const s = await (await fetch(`${BASE}/api/session?key=4109&sprint=57`)).json();
  assert.equal(s.preferred, 'claude');
  assert.deepEqual(s.agents.map(a => [a.id, a.ready]), [['claude', false], ['codex', false], ['copilot', false]]);
  const launch = agent => post('/api/session', { key: '4109', agent, path: dir, task: 'review', prompt: 'review' });
  assert.equal((await launch('unknown')).status, 400);
  assert.equal((await launch('codex')).status, 409);
  assert.equal((await post('/api/session', { key: '4109', path: dir + '-stale', prompt: 'test' })).status, 400);
  assert.equal(s.folders[0].path, dir);
  assert.match(s.prompt, /^DEMO-4109: /);
  assert.deepEqual(s.presets.map(p => p.id), ['implement', 'testplan', 'review', 'pr', 'fixbuild', 'prcomments', 'posttask', 'refresh', 'clarify']);
  // Workflow: implementing ends with writing and running the test plan.
  assert.match(s.presets[0].prompt, /write the full test plan sprint-57\/DEMO-4109-test-plan\.md in .* from templates\/test-plan\.md.*Then execute it/);
  assert.match(s.presets.find(p => p.id === 'testplan').prompt, /^DEMO-4109: .*set ✅\/❌ per case/);
  for (const p of s.presets) assert.match(p.prompt, /^DEMO-4109: .*Read CLAUDE\.md/); // every preset links to the ticket
  assert.equal(s.prompt, s.presets[0].prompt);
  assert.match(s.presets.find(p => p.id === 'pr').prompt, /to sprint-57\/DEMO-4109-pr\.md in .*"# <repo folder>: <pull request title>"/);
  assert.match(s.presets.find(p => p.id === 'refresh').prompt, /the Jira MCP tools/);
  assert.equal(s.context.file, 'context/DEMO-4109.md');
  assert.match(read(s.context.file), /^Written by Sprint HQ at .*\n\n# DEMO-4109: .*\n\n## Ticket\n\nNot set up\./);
  for (const p of s.presets.filter(x => x.id !== 'release')) assert.match(p.prompt, /Also read context\/DEMO-4109\.md in the same folder/);
  assert.equal(git('status', '--porcelain', '--', 'context'), '', 'the context file is git-ignored');
  assert.equal((await fetch(`${BASE}/api/session?key=4109&sprint=57&repo=repo-a&pr=1&comment=1`)).status, 409); // no Bitbucket in tests
  assert.equal((await post('/api/session', { key: '4109', folder: 99, prompt: 'x' })).status, 400);
  assert.equal((await post('/api/session', { key: '4109', folder: 0, prompt: 'DEMO-4109: go' })).status, 400, 'no agent is assumed');
  const r = await post('/api/session', { key: '4109', agent: 'claude', folder: 0, prompt: 'DEMO-4109: go' });
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /CLI not found/);
  assert.deepEqual(readdirSync(join(dir, '.config', 'sessions')).filter(f => f.endsWith('.prompt')), [], 'a refused launch leaves no prompt file behind');
});

test('task presets: edit one in Settings, a session uses it; bad saves are refused; reset brings the built-in back', async () => {
  const presets = async () => (await (await fetch(BASE + '/api/settings/presets')).json());
  const first = await presets();
  assert.deepEqual(first.presets.map(p => [p.id, p.builtin, p.edited]), ['implement', 'testplan', 'review', 'pr', 'fixbuild', 'prcomments', 'reviewnotes', 'posttask', 'refresh', 'clarify'].map(id => [id, true, false]));
  assert.ok(first.vars.some(([name]) => name === 'branches'));
  const file = join('templates', 'presets', 'review.md');

  const saved = await post('/api/settings/presets', { id: 'review', text: '---\r\nlabel: Quick review\r\nwhen: Any time.\r\n---\r\nReview {{branches}} for {{key}}.\r\n' });
  assert.equal(saved.status, 200);
  assert.equal(read(file), '---\nlabel: Quick review\nwhen: Any time.\n---\nReview {{branches}} for {{key}}.\n');
  assert.deepEqual((await saved.json()).presets.filter(p => p.edited).map(p => p.id), ['review']);
  const s = await (await fetch(`${BASE}/api/session?key=4109&sprint=57`)).json();
  const review = s.presets.find(p => p.id === 'review');
  assert.equal(review.label, 'Quick review');
  assert.match(review.prompt, /^DEMO-4109: .*\. Review (No repo has a branch|The ticket's branches).* for DEMO-4109\.$/);

  const refused = await post('/api/settings/presets', { id: 'review', text: 'Use {{nope}} and {{key}}.' });
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /Unknown placeholder: \{\{nope\}\}\. Known: key, /);
  assert.equal((await post('/api/settings/presets', { id: '../x', text: 'x' })).status, 400);
  assert.equal((await post('/api/settings/presets', { id: 'review', text: '---\nlabel: x\n---\n  ' })).status, 400);
  assert.equal((await post('/api/settings/presets', { id: 'review', text: 'x'.repeat(8001) })).status, 400);
  assert.equal(read(file), '---\nlabel: Quick review\nwhen: Any time.\n---\nReview {{branches}} for {{key}}.\n', 'a refused save writes nothing');

  assert.equal((await post('/api/settings/presets', { id: 'notes', text: 'Write notes.' })).status, 200);
  assert.equal((await presets()).presets.at(-1).id, 'notes');
  assert.equal((await (await fetch(`${BASE}/api/session?key=4109&sprint=57`)).json()).presets.at(-1).prompt.endsWith('. Write notes.'), true);

  const reset = await post('/api/settings/presets/reset', { id: 'review' });
  assert.equal(reset.status, 200);
  assert.equal((await reset.json()).builtin, true);
  assert.equal(existsSync(join(dir, file)), false);
  assert.equal((await post('/api/settings/presets/reset', { id: 'notes' })).status, 200);
  assert.equal((await post('/api/settings/presets/reset', { id: 'notes' })).status, 200, 'a missing file is fine');
  assert.equal((await post('/api/settings/presets/reset', { id: '../x' })).status, 400);
  const back = await presets();
  assert.deepEqual([back.presets.length, back.presets.find(p => p.id === 'review').label, back.presets.some(p => p.edited)], [10, 'Review the branch', false]);
  const texts = readdirSync(join(dir, 'events')).filter(f => f.endsWith('.jsonl')).flatMap(f => read(join('events', f)).trim().split('\n')).map(l => JSON.parse(l).text);
  for (const t of ['Saved task preset review', 'Reset task preset review to built-in', 'Deleted task preset notes']) assert.ok(texts.includes(t), t);
});

test('new sprint wizard: next number and dates from the latest sprint, prompt, launch refused without CLI', async () => {
  const d = await (await fetch(`${BASE}/api/newsprint`)).json();
  assert.deepEqual([d.n, d.start, d.end, d.prev, d.exists, d.agents.some(a => a.ready)], [58, '2026-12-14', '2026-12-28', 57, false, false]);
  assert.match(d.prompt, /^Sprint 58 planning \(2026-12-14 → 2026-12-28\)\. Work in /);
  assert.match(d.prompt, /every ticket assigned to me in Sprint 58/);
  assert.match(d.prompt, /# DEMO Sprint 58 — 2026-12-14 → 2026-12-28/);
  assert.match(d.prompt, /use sprint-57\/ \(README\.md/);
  const k = await (await fetch(`${BASE}/api/newsprint?num=57&keys=DEMO-4150,%204151&notes=skip%20docs`)).json();
  assert.equal(k.exists, true);
  assert.match(k.prompt, /Read these tickets \(DEMO-4150, DEMO-4151\) with the Jira MCP tools, fully: description, acceptance criteria/);
  assert.match(k.prompt, /Plan first, write later/);
  assert.match(k.prompt, /one read-only subagent per repo, in parallel/);
  assert.match(k.prompt, /Present for approval: the board, the plans in full/);
  assert.match(k.prompt, /\nAlso: skip docs$/);
  assert.equal((await post('/api/newsprint', { num: 'x', prompt: 'p' })).status, 400);
  assert.equal((await post('/api/newsprint', { num: 58, agent: 'claude', prompt: d.prompt })).status, 409); // no CLI in tests
  assert.equal((await post('/api/newsprint', { num: 58, agent: 'codex', prompt: d.prompt })).status, 409);
});

test('commit plans: lists only plan files, commits exactly those, 409 when the list is stale', async () => {
  const h = await (await fetch(`${BASE}/api/hq`)).json();
  assert.deepEqual(h.files.map(f => f.file).sort(), ['sprint-57/DEMO-4122.md', 'sprint-57/DEMO-4123.md', 'sprint-57/README.md']);
  assert.equal(h.message, 'Update sprint-57 plans: DEMO-4122, DEMO-4123');
  assert.equal((await post('/api/hq/commit', { files: ['sprint-57/README.md'], message: 'x' })).status, 409);
  const ok = await post('/api/hq/commit', { files: h.files.map(f => f.file), message: h.message });
  assert.equal(ok.status, 200);
  assert.match(git('log', '-1', '--format=%s'), /Update sprint-57 plans/);
  assert.deepEqual((await (await fetch(`${BASE}/api/hq`)).json()).files, []);
});

// The server keeps a transcript scan for up to a second, unless its folder watcher sees the new file first.
async function sessionSeen(id) {
  for (let i = 0; i < 100; i++) {
    const { sessions } = await (await fetch(`${BASE}/api/sessions?sprint=57`)).json();
    if (sessions.some(s => s.id === id)) return;
    await new Promise(r => setTimeout(r, 50));
  }
  assert.fail(`session ${id} did not show up`);
}

test('attention: a ticket session whose turn ended is waiting, with its last build', async () => {
  const at = new Date().toISOString();
  const l = o => JSON.stringify({ timestamp: at, cwd: dir, ...o });
  mkdirSync(join(dir, 'projects', 'C--x'), { recursive: true });
  writeFileSync(join(dir, 'projects', 'C--x', 's1.jsonl'), [
    l({ type: 'user', message: { content: 'DEMO-4122: implement' } }),
    l({ type: 'assistant', message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'mvn verify' } }] } }),
    l({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'u1', content: '[INFO] BUILD FAILURE' }] } }),
    l({ type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Tests fail, see above.' }] } }),
  ].join('\n'));
  await sessionSeen('s1');
  const a = await (await fetch(`${BASE}/api/attention?sprint=57`)).json();
  assert.deepEqual(a.map(s => [s.key, s.state, s.lastBuild.ok, s.lastBuild.command]), [['DEMO-4122', 'waiting', false, 'mvn verify']]);
  const board = (await (await fetch(`${BASE}/api/sprint?sprint=57`)).json()).tickets;
  const t = board.find(x => x.key === 'DEMO-4122');
  assert.deepEqual([t.sessions.waiting, t.sessions.build.ok, t.done], [1, false, false]);
  const key = t.key.split('-').at(-1);
  const ticket = await (await fetch(BASE + '/api/ticket?sprint=57&key=' + key)).json();
  const [repo] = ticket.repos;
  const plan = await fetch(BASE + '/api/worktree?sprint=57&repo=0&key=' + key);
  assert.equal(plan.status, 409, 'missing fixture clone cannot start a worktree');
  const draft = await (await fetch(BASE + '/api/prs/text?sprint=57&key=' + key + '&repo=' + encodeURIComponent(repo.name))).json();
  assert.equal(draft.file, 'sprint-57/' + t.key + '-pr.md', 'the same waiting ticket still has a local draft');
  assert.equal(board.find(x => x.key === 'DEMO-4109').done, true); // README says done

  // A done ticket's sessions stop asking for attention.
  writeFileSync(join(dir, 'projects', 'C--x', 's2.jsonl'), JSON.stringify({ timestamp: at, cwd: dir, type: 'custom-title', customTitle: 'DEMO-4109: x' }) + '\n'
    + JSON.stringify({ timestamp: at, cwd: dir, type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] } }));
  await sessionSeen('s2');
  assert.deepEqual((await (await fetch(`${BASE}/api/attention?sprint=57`)).json()).map(s => s.key), ['DEMO-4122']);
});

test('standup: plans committed after the date count as new; open questions by person', async () => {
  const today = new Date().toLocaleDateString('sv-SE');
  const s = await (await fetch(`${BASE}/api/standup?sprint=57&since=${today}`)).json();
  assert.equal(s.since, today);
  assert.match(s.markdown, /^# Standup — /);
  assert.match(s.markdown, /^- \*\*DEMO-4122\*\* .* — new plan, \*\*in progress\*\*$/m); // fixture repo was created today
  assert.match(s.markdown, /^- Waiting on \*\*Ada[^*]*\*\*: \d+ open questions/m);
  assert.ok(s.talk.tickets.some(t => t.key === 'DEMO-4122' && t.status.startsWith('I started on this.')));
  assert.deepEqual([s.reworded, s.run], [null, null]);
  assert.match((await (await fetch(`${BASE}/api/standup?sprint=57&since=junk`)).json()).since, /^\d{4}-\d{2}-\d{2}$/);
});

test('global search finds ticket text, plans and conversation turns but excludes tool output and deleted sessions', async () => {
  const search = async q => (await (await fetch(`${BASE}/api/search?sprint=57&q=${encodeURIComponent(q)}`)).json()).results;
  assert.deepEqual(await search(' '), []);
  assert.ok((await search('public holidays')).some(r => r.kind === 'Ticket' && r.link === '#/sprint/t/4123/plan'));
  assert.ok((await search('payment_pending')).some(r => r.kind === 'Plan' && r.link === '#/sprint/t/4109/plan'));
  const folder = join(dir, 'projects', 'search-test');
  mkdirSync(folder);
  try {
    writeFileSync(join(folder, 'demo.jsonl'), [
      { type: 'user', message: { content: 'Searchable user phrase' } },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'Searchable assistant phrase' }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', content: 'Searchable tool phrase' }] } },
    ].map(m => JSON.stringify({ ...m, timestamp: '2026-12-02T09:00:00Z' })).join('\n') + '\n');
    assert.ok((await search('user phrase')).some(r => r.link === '#/agents/sessions/demo'));
    assert.ok((await search('assistant phrase')).some(r => r.kind === 'Session'));
    assert.deepEqual(await search('tool phrase'), []);
    appendFileSync(join(folder, 'demo.jsonl'), JSON.stringify({ type: 'user', message: { content: 'Later searchable phrase' }, timestamp: '2026-12-02T09:05:00Z' }) + '\n');
    assert.ok((await search('later searchable')).some(r => r.link === '#/agents/sessions/demo'));
  } finally { rmSync(folder, { recursive: true }); }
  assert.deepEqual(await search('assistant phrase'), []);
});

test('palette lists tickets, open questions and repos; sprint review renders every ticket', async () => {
  const p = await (await fetch(`${BASE}/api/palette?sprint=57`)).json();
  assert.ok(p.tickets.some(t => t.key === 'DEMO-4122'));
  assert.ok(p.questions.length > 0 && p.questions.every(q => q.open && q.key.startsWith('DEMO-')));
  assert.ok(p.repos.includes('orders-service'));
  const r = await (await fetch(`${BASE}/api/review?sprint=57`)).json();
  assert.match(r.markdown, /^# Sprint review — /);
  assert.match(r.markdown, /## Release notes/);
  assert.equal(r.talk.counts.reduce((n, c) => n + c.count, 0), p.tickets.length);
  assert.deepEqual([r.reworded, r.run], [null, null]);
  assert.match(r.talk.opening, /^We finished \d+ of \d+ tickets\./);
  for (const t of p.tickets) assert.match(r.markdown, new RegExp(`### ${t.key} — `));
});

test('sessions page: every session with state and tickets; resume checks the id', async () => {
  const { sessions } = await (await fetch(`${BASE}/api/sessions?sprint=57`)).json();
  const s1 = sessions.find(s => s.id === 's1');
  assert.deepEqual([s1.state, s1.keys.map(k => [k.key, k.onBoard, k.done])], ['waiting', [['DEMO-4122', true, false]]]);
  assert.deepEqual(sessions.find(s => s.id === 's2').keys.map(k => k.done), [true]); // 4109 is done on the board
  assert.equal((await post('/api/sessions/resume', { id: 'nope' })).status, 400);
  assert.equal((await post('/api/sessions/resume', { id: '00000000-0000-0000-0000-000000000000' })).status, 409);
});

test('hooks: a session event needs the secret from .config/hook.json, changes the state at once, and the transcript takes over again', async () => {
  const hook = body => post('/api/hooks', { session_id: 's1', ...body });
  const s1 = async () => (await (await fetch(`${BASE}/api/sessions?sprint=57`)).json()).sessions.find(s => s.id === 's1');
  assert.equal((await hook({ hook_event_name: 'Stop' })).status, 403);
  assert.equal((await hook({ hook_event_name: 'Stop', secret: 'f'.repeat(64) })).status, 403);
  assert.equal((await s1()).live, false);

  const { secret, url } = JSON.parse(read('.config/hook.json'));
  assert.equal(url, `${BASE}/api/hooks`);
  assert.match(secret, /^[0-9a-f]{64}$/);
  const ac = new AbortController();
  const reader = (await fetch(`${BASE}/api/events`, { signal: ac.signal })).body.getReader();
  await reader.read();
  const r = await hook({ secret, hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' });
  assert.deepEqual(await r.json(), { ok: true, state: 'approval' });
  let text = '';
  const deadline = Date.now() + 1000;
  while (!text.includes('"sessions"') && Date.now() < deadline) text += new TextDecoder().decode((await reader.read()).value);
  ac.abort();
  assert.match(text, /data: \{"kind":"sessions"\}/, 'pushed within a second, not after the 5 s transcript debounce');
  assert.deepEqual([(await s1()).state, (await s1()).live, (await s1()).pendingTool], ['approval', true, 'Bash'], 'the tool the prompt names');
  const attention = await (await fetch(`${BASE}/api/attention?sprint=57`)).json();
  assert.deepEqual(attention.map(s => [s.id, s.state, s.live]), [['s1', 'approval', true]]);
  assert.deepEqual(await (await hook({ secret, hook_event_name: 'Stop' })).json(), { ok: true, state: 'waiting' });
  assert.equal((await s1()).state, 'waiting');

  await new Promise(res => setTimeout(res, 5));
  const file = join(dir, 'projects', 'C--x', 's1.jsonl');
  writeFileSync(file, read(join('projects', 'C--x', 's1.jsonl')) + '\n' + JSON.stringify({ timestamp: new Date().toISOString(), cwd: dir, type: 'assistant',
    message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'u9', name: 'Bash', input: { command: 'mvn verify' } }] } }));
  assert.deepEqual([(await s1()).state, (await s1()).pendingTool], ['working', 'Bash'], 'the newer transcript decides');
  assert.equal((await hook({ secret, hook_event_name: 'Stop' })).status, 200);
});

test('hooks: a second start on the same port fails without replacing the running server\'s secret', async () => {
  const { secret } = JSON.parse(read('.config/hook.json'));
  const second = spawn(process.execPath, [APP], { env: serverEnv, stdio: 'ignore' });
  assert.notEqual(await new Promise(done => second.on('exit', done)), 0);
  assert.equal(JSON.parse(read('.config/hook.json')).secret, secret);
  assert.equal((await post('/api/hooks', { secret, session_id: 's9', hook_event_name: 'Stop' })).status, 200);
});

test('a fresh workspace: no sessions without a sprint, and the setup wizard writes hook.json', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hq-fresh-')), fresh = join(root, 'workspace'), port = await freePort(5600, 100), base = `http://127.0.0.1:${port}`;
  const second = spawn(process.execPath, [APP], { stdio: 'ignore', env: { ...serverEnv, HQ_DIR: fresh, PORT: String(port),
    HQ_SETTINGS: join(fresh, '.config', 'settings.json'), HQ_SECRETS: join(fresh, '.config', 'secrets.bin'), HQ_NOTES_DATA: join(root, 'notes-data') } });
  try {
    let sessions = null;
    for (let i = 0; i < 150 && !sessions; i++) sessions = await fetch(`${base}/api/sessions`).then(r => r.json(), () => new Promise(r => setTimeout(r, 100, null)));
    assert.deepEqual(sessions, { sessions: [] });
    const r = await fetch(`${base}/api/settings/setup`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hq': '1' },
      body: JSON.stringify({ instance: { projectKey: 'DEMO', reposRoot: root }, gitInit: false }) });
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(readFileSync(join(fresh, '.config', 'hook.json'), 'utf8')).url, `${base}/api/hooks`);
    assert.ok(existsSync(join(fresh, '.config', 'sessions')), 'sessions can start without a restart');
  } finally {
    second.kill();
    rmSync(root, { recursive: true, force: true });
  }
});

test('hooks: the settings card shows the snippet without the secret; Turn on writes it to .config and logs it', async () => {
  const h = await (await fetch(`${BASE}/api/hooks`)).json();
  const { secret } = JSON.parse(read('.config/hook.json'));
  assert.equal(h.installed, false);
  assert.ok(!JSON.stringify(h).includes(secret), 'the secret never goes to the page');
  assert.match(h.command, /^node ".*\/scripts\/hq-hook\.mjs" ".*"$/);
  assert.deepEqual(Object.keys(h.settings.hooks), ['UserPromptSubmit', 'Notification', 'Stop', 'SessionEnd']);
  assert.equal(h.settings.hooks.Stop[0].hooks[0].command, h.command);

  assert.deepEqual(await (await post('/api/hooks/install', {})).json(), { file: h.file });
  assert.deepEqual(JSON.parse(read('.config/claude-hooks.json')), h.settings);
  assert.equal((await (await fetch(`${BASE}/api/hooks`)).json()).installed, true);
  const logged = readdirSync(join(dir, 'events')).filter(f => f.endsWith('.jsonl')).flatMap(f => read(join('events', f)).trim().split('\n')).map(l => JSON.parse(l));
  assert.ok(logged.some(e => e.kind === 'hq.hooks.install' && e.text === 'Turned on live session state (Claude Code hooks)'));
  assert.equal(git('status', '--porcelain', '--', '.config'), '', '.config is git-ignored');

  assert.equal((await post('/api/settings', { features: { claude: false } })).status, 200);
  assert.deepEqual(await (await fetch(`${BASE}/api/hooks`)).json(), { configured: false });
  assert.deepEqual(await (await post('/api/hooks', { secret, session_id: 's1', hook_event_name: 'Stop' })).json(), { configured: false });
  assert.equal((await post('/api/hooks/install', {})).status, 409);
  assert.equal((await post('/api/settings', { features: { claude: true } })).status, 200);
});

test('sync status: fetch, scan, Bitbucket/Jenkins off in tests, watchers, last HQ commit', async () => {
  const s = await (await fetch(`${BASE}/api/sync`)).json();
  assert.equal(s.fetch.every, 0); // HQ_FETCH_MINUTES=0 in tests
  assert.deepEqual(s.polls.map(p => [p.id, p.enabled, p.nextAt]), [['git', false, null], ['tracker', false, null], ['prs', false, null], ['builds', false, null], ['running', false, null], ['errors', false, null]]);
  assert.deepEqual(await (await fetch(`${BASE}/api/polls`)).json(), s.polls);
  assert.ok(s.fetch.repos > 0);
  assert.deepEqual([s.bitbucket.configured, s.jenkins.configured], [false, false]);
  assert.deepEqual([s.live.watchers.plans.active, s.live.watchers.sessions.map(w => w.active)], [true, [true]]);
  assert.match(s.plans.lastCommit.subject, /\S/);
});

test('post-completion result is separate from archived release notes', async () => {
  const s = await (await fetch(`${BASE}/api/session?key=4109&sprint=57`)).json();
  const p = s.presets.find(x => x.id === 'posttask').prompt;
  assert.match(p, /Save the final result as Markdown in sprint-57\/DEMO-4109-post-task\.md/);
  // Sprint reads are cached until the plans watcher observes each file change.
  async function afterWrite(field, value) {
    for (let i = 0; i < 30; i++) {
      const view = await (await fetch(`${BASE}/api/ticket?key=4109&sprint=57`)).json();
      if (view[field] === value) return view;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.fail(`Watcher did not refresh ${field}`);
  }
  const file = join(dir, 'sprint-57', 'DEMO-4109-post-task.md');
  writeFileSync(file, '# Handoff');
  try {
    const result = await afterWrite('result', '# Handoff');
    assert.equal(result.result, '# Handoff');
    assert.equal(result.workflow.current, null);
    const board = await (await fetch(`${BASE}/api/sprint?sprint=57`)).json();
    assert.equal(board.tickets.find(t => t.key === 'DEMO-4109').workflow.current, null);
  } finally { rmSync(file); }
  const before = (await (await fetch(`${BASE}/api/sprint?sprint=57`)).json()).tickets.find(t => t.key === 'DEMO-4109');
  assert.deepEqual([before.done, before.release], [true, false]);
  writeFileSync(join(dir, 'sprint-57', 'DEMO-4109-release.md'), 'RELEASE INFO:\n- Config/ENV: none\n');
  const t = await afterWrite('release', 'RELEASE INFO:\n- Config/ENV: none\n');
  assert.deepEqual([t.done, t.releasePath, t.release], [true, 'sprint-57/DEMO-4109-release.md', 'RELEASE INFO:\n- Config/ENV: none\n']);
  const flag = { key: '4109', sprint: 57, name: 'legacy.csv', owner: 'Ana', condition: 'All tenants migrated', review: '2020-01-01', state: 'pending', revision: 0 };
  const save = patch => post('/api/release/flag', { ...flag, ...patch });
  const flags = async () => (await (await fetch(BASE + '/api/release/flags')).json()).flags;
  assert.equal((await save({})).status, 409);
  assert.equal((await post('/api/settings', { features: { flagreviews: true } })).status, 200);
  assert.equal((await save({})).status, 200);
  assert.equal((await flags()).find(f => f.name === flag.name).due, true);
  assert.equal((await save({})).status, 409);
  assert.equal((await save({ revision: 1, expected: { ...flag, owner: 'Different' } })).status, 409);
  assert.equal((await save({ revision: 1, expected: flag, review: '2099-01-01' })).status, 200);
  assert.equal((await flags()).find(f => f.name === flag.name).due, false);
  assert.equal((await save({ revision: 2, expected: { ...flag, review: '2099-01-01' }, review: '2099-01-01', state: 'removed' })).status, 200);
  assert.ok(!(await flags()).some(f => f.name === flag.name));
  const { totals } = await (await fetch(BASE + '/api/release/flags')).json();
  assert.deepEqual(totals.find(x => x.sprint === 57), { sprint: 57, renewals: 1, removed: 1 });
  assert.match(read(t.releasePath), /^RELEASE INFO:/);
  assert.equal((await post('/api/settings', { features: { flagreviews: false } })).status, 200);
});

test('live updates: editing a plan file sends a "plans" event', async () => {
  const ac = new AbortController();
  const res = await fetch(`${BASE}/api/events`, { signal: ac.signal });
  const reader = res.body.getReader();
  await reader.read(); // ": connected"
  writeFileSync(join(dir, 'sprint-57', 'DEMO-4109.md'), read('sprint-57/DEMO-4109.md') + '\n');
  let text = '';
  const deadline = Date.now() + 5000;
  while (!text.includes('"plans"') && Date.now() < deadline) text += new TextDecoder().decode((await reader.read()).value);
  ac.abort();
  assert.match(text, /data: \{"kind":"plans"\}/);
});

test('usage per ticket and session, timeline, add ticket, PRs without a token', async () => {
  const at = new Date().toISOString();
  const day = new Date(at).toLocaleDateString('sv-SE');
  mkdirSync(join(dir, 'projects', 'C--x'), { recursive: true });
  writeFileSync(join(dir, 'projects', 'C--x', 's3.jsonl'), [
    { type: 'user', message: { content: 'DEMO-4123: go' } },
    { type: 'assistant', message: { id: 'm1', model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'done' }],
      usage: { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 30, cache_read_input_tokens: 40 } } },
  ].map(o => JSON.stringify({ timestamp: at, cwd: dir, ...o })).join('\n'));
  mkdirSync(join(dir, 'runs'), { recursive: true });
  for (const [key, costUsd] of [['DEMO-4123', 0.25], ['DEMO-1', 0.5]])
    writeFileSync(join(dir, 'runs', `${day}_${key}_x.json`), JSON.stringify({ key, startedAt: at, costUsd, kind: 'fixbuild', ok: true, verdict: 'green' }));
  const u = await (await fetch(`${BASE}/api/usage?sprint=57`)).json();
  const results = await (await fetch(`${BASE}/api/usage/results?sprint=57`)).json();
  rmSync(join(dir, 'runs'), { recursive: true });
  const { usd, ...tokens } = u.tickets.find(t => t.key === 'DEMO-4123').usage[day];
  assert.deepEqual(tokens, { input: 10, output: 20, cacheWrite: 30, cacheRead: 40 });
  assert.ok(Math.abs(usd - (10 * 4 + 30 * 5 + 20 * 20 + 40 * 0.2) / 1e6) < 1e-12);
  assert.equal(u.sessions.find(s => s.id === 's3').usage[day].output, 20);
  const { budget } = u.tickets.find(t => t.key === 'DEMO-4123');
  assert.ok(budget.usd > 0.25 && budget.budgetUsd === 100 && budget.level === null);
  assert.deepEqual([results.ci, results.codeHost], [null, null]);
  const { title, done, ...r } = results.tickets.find(t => t.key === 'DEMO-4123');
  assert.deepEqual(r, { key: 'DEMO-4123', sessions: 1, tokens: 100, models: ['claude-opus-5-5'], builds: null, fixRuns: { passed: 1, failed: 0, waiting: 0 }, changesRequested: null },
    'without CI or a code host their columns are not available and the rest still answers');
  assert.deepEqual([u.runs, u.tickets.find(t => t.key === 'DEMO-4123').runs, u.tickets.find(t => t.key === 'DEMO-4033').runs, u.other.runs],
    [{ [day]: 0.75 }, { [day]: 0.25 }, {}, { [day]: 0.5 }]);
  const agents = (await (await fetch(`${BASE}/api/sessions?sprint=57`)).json()).sessions.find(s => s.id === 's3');
  assert.equal(agents.usage[day].output, 20);
  assert.equal(agents.usage[day].usd, usd);
  assert.ok((await (await fetch(`${BASE}/api/sprint?sprint=57`)).json()).tickets.every(t => t.repos.every(r => Array.isArray(r.prs) && 'ci' in r)));

  const tl = await (await fetch(`${BASE}/api/timeline?key=4123&sprint=57`)).json();
  assert.ok(tl.events.some(e => e.kind === 'plan' && e.text === 'fixture'));
  assert.ok(tl.events.some(e => e.kind === 'session' && e.tokens === 100));
  assert.deepEqual(tl.events.map(e => e.at), tl.events.map(e => e.at).sort().reverse());

  const a = await (await fetch(`${BASE}/api/addticket?sprint=57&keys=${encodeURIComponent('DEMO-4150, 4123')}`)).json();
  assert.deepEqual([a.n, a.keys, a.onBoard, a.preferred], [57, ['DEMO-4150', 'DEMO-4123'], ['DEMO-4123'], 'claude']);
  assert.match(a.prompt, /^DEMO-4150: add to Sprint 57 \(scope change/);
  assert.match(a.prompt, /add the rows to sprint-57\/README\.md/);
  assert.match(a.prompt, /Plan steps end with the two test-plan steps of the template/);
  assert.match(a.prompt, /one read-only subagent per repo.*\n.*\n4\. Sprint impact: story points added/);
  assert.match(a.prompt, /DEMO-4123 is already on the board, so only refresh its plan/);
  const empty = await (await fetch(`${BASE}/api/addticket?sprint=57`)).json();
  assert.match(empty.prompt, /^DEMO-<ticket>: add to Sprint 57/); // a full prompt before any key is typed
  assert.equal((await post('/api/addticket', { keys: '4150', prompt: empty.prompt })).status, 400);
  assert.equal((await post('/api/addticket', { keys: '', prompt: 'x' })).status, 400);
  assert.equal((await post('/api/addticket', { keys: '4150', agent: 'claude', prompt: a.prompt })).status, 409); // no CLI in tests

  const prs = await (await fetch(`${BASE}/api/prs?sprint=57`)).json();
  assert.deepEqual([prs.configured, prs.prs], [false, []]);
  assert.equal((await fetch(`${BASE}/api/prs/review?sprint=57&repo=x;rm&id=1`)).status, 400);
  assert.equal((await post('/api/prs/review', { repo: '..\\evil', id: 1 })).status, 400);
  assert.equal((await post('/api/prs/decide', { repo: 'repo-a', id: 1, decision: 'merge' })).status, 400);
  assert.equal((await post('/api/prs/decide', { repo: '..\\evil', id: 1, decision: 'approve' })).status, 400);
  assert.deepEqual(await (await fetch(`${BASE}/api/prs/create?sprint=57&key=4109&repo=0`)).json(), { configured: false, name: 'Bitbucket' });
  assert.deepEqual(await (await fetch(`${BASE}/api/prs/changes?sprint=57&repo=repo-a&id=1`)).json(), { configured: false, name: 'Bitbucket' });
  assert.equal((await fetch(`${BASE}/api/prs/changes?sprint=57&repo=x;rm&id=1`)).status, 400);
  assert.equal((await fetch(`${BASE}/api/prs/changes/file?sprint=57&repo=x;rm&id=1&path=a`)).status, 400);
  const mark = { repo: 'repo-a', id: 1, path: 'a.js', blob: 'a'.repeat(40), read: true };
  assert.equal((await post('/api/prs/changes/read', { ...mark, repo: '..\\evil' })).status, 400);
  assert.equal((await post('/api/prs/changes/read', { ...mark, blob: 'x' })).status, 400);
  assert.deepEqual(await (await post('/api/prs/changes/read', mark)).json(), { round: null });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'local-reviews', 'repo-a-PR1.json'), 'utf8')).repos['repo-a'].read, { 'a.js': mark.blob });
  assert.equal((await post('/api/prs/reply', { repo: 'repo-a', id: 1, comment: 1, text: ' ' })).status, 400);
  assert.equal((await post('/api/prs/reply', { repo: 'repo-a', id: 1, comment: 1, text: 'x' })).status, 409);
  assert.equal((await fetch(`${BASE}/api/prs/merge?sprint=57&repo=repo-a&id=1`)).status, 409);
  assert.equal((await post('/api/prs/merge', { repo: 'repo-a', id: 1, version: 'x' })).status, 409);
  assert.equal((await post('/api/prs/merge', { repo: 'repo-a', id: 'x' })).status, 400);
  assert.equal((await post('/api/prs/create', { key: '4109', repo: 0, from: 'x', to: 'develop', title: 'x' })).status, 409);
});

test('Product Today, search and read-only handoff respect workspace switches', async () => {
  const ticket = '/api/product/ticket/DEMO-4122';
  const get = path => fetch(BASE + path);
  const board = read('sprint-57/README.md');
  assert.equal((await get(ticket)).status, 404);
  try {
    assert.equal((await post('/api/settings', { features: { product: true } })).status, 200);
    const today = await (await get('/api/today?workspace=product')).json();
    assert.deepEqual(Object.keys(today.workspaces).sort(), ['notes', 'product']);
    assert.deepEqual(today.recent, []);
    assert.deepEqual(today.polls, []);
    const results = await (await get('/api/search?workspace=product&q=DEMO-4122')).json();
    assert.ok(results.results.every(r => r.kind === 'Note'));
    assert.deepEqual(await (await get(ticket)).json(), { key: 'DEMO-4122', sprint: 57 });
    assert.equal((await get('/api/product/ticket/OTHER-4122')).status, 404);
    assert.equal((await post('/api/settings', { features: { sprint: false } })).status, 200);
    assert.equal((await get(ticket)).status, 404);
    cpSync(join(SRC, 'product'), join(dir, 'product'), { recursive: true });
    const ideas = '/api/product/ideas';
    const evidence = 'From a customer\n## Tickets\n> keep these lines';
    const { id } = await (await post(ideas, { title: 'Export / orders', evidence, source: 'Email' })).json();
    assert.match(id, /^export-orders-/);
    const captured = await (await get(ideas + '/' + id)).json();
    assert.equal(captured.idea.evidence, evidence);
    assert.equal(captured.idea.stage, 'inbox');
    assert.equal(captured.tracker.configured, false);
    const sample = ideas + '/export-orders';
    const { idea } = await (await get(sample)).json();
    assert.equal(idea.open, 1);
    const waiting = await (await get('/api/today?workspace=product')).json();
    assert.ok(waiting.waiting.some(w => w.href === '#/product/idea/export-orders'));
    const answer = { version: idea.version, index: 0, answer: 'Yes, include all pages.' };
    assert.equal((await post(sample + '/answer', answer)).status, 200);
    assert.equal((await post(sample + '/answer', answer)).status, 409);
    const updated = await (await get(sample)).json();
    assert.equal(updated.idea.stage, 'ready');
    assert.equal((await post(sample + '/publish', { token: 'missing' })).status, 409);
    assert.match(read('product/ideas/export-orders.md'), /Yes, include all pages/);
    assert.equal(read('sprint-57/README.md'), board);
  } finally {
    await post('/api/settings', { features: { sprint: true, product: false } });
  }
});

test('review: the findings of both review sessions are merged; a started review without findings is not listed', async () => {
  mkdirSync(join(dir, 'reviews'), { recursive: true });
  const at = f => join(dir, 'reviews', f);
  const finding = (severity, category) => ({ file: 'A.java', line: 3, severity, category, issue: 'i', suggested_fix: 'f', detected_pattern: 'p' });
  writeFileSync(at('repo-a-PR5.meta.json'), JSON.stringify({ repo: 'repo-a', id: 5, commit: 'abc' }));
  writeFileSync(at('repo-a-PR6.meta.json'), JSON.stringify({ repo: 'repo-a', id: 6, commit: 'abc' }));
  writeFileSync(at('repo-a-PR5.ponytail-review.json'), '﻿' + JSON.stringify({ summary: 'lean', findings: [finding('major', 'lean')] }));
  writeFileSync(at('repo-a-PR5.code-review.json'), JSON.stringify({ summary: 'ok', findings: [finding('blocker', 'bug'), finding('minor', 'tests')] }));
  const r = await (await fetch(`${BASE}/api/prs/review?sprint=57&repo=repo-a&id=5`)).json();
  assert.deepEqual(r.review.findings.map(f => f.category), ['ponytail-review · lean', 'code-review · bug', 'code-review · tests']);
  assert.match(r.review.summary, /\*\*ponytail-review:\*\* lean\n\n\*\*code-review:\*\* ok/);
  assert.ok(r.meta.reviewedAt);
  const list = (await (await fetch(`${BASE}/api/prs?sprint=57`)).json()).reviews;
  assert.deepEqual(list.map(x => [x.name, x.findings, x.bySeverity]), [['repo-a-PR5', 3, { major: 1, blocker: 1, minor: 1 }]]);
  assert.match((await (await fetch(`${BASE}/api/prs/review?sprint=57&repo=repo-a&id=6`)).json()).error, /No review/);
});

test('shell: settings round trip, today aggregates the workspaces, workspace routes and assets', async () => {
  const first = await (await fetch(BASE + '/api/settings')).json();
  assert.deepEqual([first.instance, first.workspaces, first.profile, first.workspace], [{}, {}, 'default', dir]);
  assert.deepEqual(first.trackers.map(({ id, label }) => ({ id, label })), [{ id: 'jira', label: 'Jira' }, { id: 'github', label: 'GitHub Issues' }]);
  assert.deepEqual(first.trackers[0].fields.map(f => f.path), ['tracker.url', 'tracker.user', 'tracker.board']);
  assert.deepEqual(first.trackers[1].fields.map(f => f.path), ['tracker.url', 'tracker.access']);
  assert.equal(first.trackers[1].secret.name, 'GITHUB_ISSUES_TOKEN');
  assert.deepEqual(first.secrets, { BITBUCKET_TOKEN: null, JENKINS_TOKEN: null, TRACKER_TOKEN: null, GITHUB_ISSUES_TOKEN: null, GITHUB_HOST_TOKEN: null, WIKI_TOKEN: null, SENTRY_TOKEN: null, GRAFANA_TOKEN: null, CALENDAR_URL: null }, 'token state only, never a value');
  assert.equal(first.features.sentry, false);
  assert.equal((await fetch(BASE + '/api/errors/release?sprint=57&version=v1')).status, 409);
  const saved = await post('/api/settings', { workspaces: { gitfetch: { minutes: 5 } }, sprint: undefined });
  assert.equal(saved.status, 200);
  assert.equal((await (await fetch(BASE + '/api/settings')).json()).workspaces.gitfetch.minutes, 5);
  assert.equal((await post('/api/settings', { instance: { projectKey: '9' } })).status, 400);
  assert.equal((await post('/api/settings', { workspaces: {} }, { 'content-type': 'text/plain' })).status, 403);

  assert.equal((await post('/api/settings', { features: { notes: false } })).status, 200);
  const off = await fetch(BASE + '/api/notes/vault');
  assert.equal(off.status, 404);
  assert.equal((await off.json()).disabled, true);
  assert.ok(!('notes' in (await (await fetch(BASE + '/api/today')).json()).workspaces), 'Today skips a workspace that is off');
  assert.equal((await post('/api/settings', { features: { notes: true } })).status, 200);
  assert.deepEqual(await (await post('/api/settings/test', { feature: 'tracker' })).json(), { ok: false, text: 'No URL or token: enter both and save first.' });
  assert.deepEqual(await (await post('/api/settings/test', { feature: 'wiki' })).json(), { ok: false, text: 'No URL, email or token: enter all three and save first.' });
  const drift = await (await fetch(BASE + '/api/tracker/drift?sprint=57')).json();
  assert.deepEqual([drift.configured, drift.name], [false, 'Jira']);
  const worklog = path => fetch(BASE + '/api/tracker/worklog?sprint=57' + path);
  mkdirSync(join(dir, 'sprint-58'));
  writeFileSync(join(dir, 'sprint-58', 'README.md'), '# DEMO Sprint 58 — 2099-01-04 → 2099-01-15\n');
  try { assert.equal((await (await fetch(BASE + '/api/tracker/worklog')).json()).n, 57, 'the sprint the day is in, not the next one that is already planned'); }
  finally { rmSync(join(dir, 'sprint-58'), { recursive: true, force: true }); }
  assert.deepEqual(await (await worklog('')).json(), { n: 57, configured: false, supported: false, name: 'Jira', day: new Date().toLocaleDateString('sv-SE') });
  assert.deepEqual([(await worklog('&day=2026-02-30x')).status, (await worklog('&day=2999-01-01')).status], [400, 400]);
  assert.equal((await post('/api/tracker/worklog', { key: '4122', started: new Date().toISOString(), seconds: 900 })).status, 409);
  assert.equal((await post('/api/tracker/worklog', { key: '9999', started: new Date().toISOString(), seconds: 900 })).status, 400, 'not on the board');
  const mentions = await (await fetch(BASE + '/api/tracker/mentions')).json();
  assert.deepEqual([mentions.configured, mentions.supported, mentions.mentions], [false, false, []]);
  assert.equal((await post('/api/settings/test', { feature: 'jenkins' })).status, 200);
  assert.equal((await post('/api/settings/secret', { name: 'NOPE', value: 'x' })).status, 400);

  const today = await (await fetch(BASE + '/api/today')).json();
  assert.deepEqual(Object.keys(today.workspaces).sort(), ['notes', 'sprint']);
  assert.equal(today.workspaces.sprint.ok, true);
  assert.match(today.workspaces.sprint.card.title, /^Sprint 57$/);
  assert.ok(today.workspaces.sprint.card.items.length > 0);
  assert.ok(Array.isArray(today.waiting));
  assert.ok(Array.isArray((await (await fetch(BASE + '/api/jobs')).json()).jobs));

  const { id, since } = today.waiting[0];
  const shown = async () => (await (await fetch(BASE + '/api/today')).json()).waiting.some(w => w.id === id);
  for (const [hide, undo] of [[{ done: true, since }, { done: null }], [{ snoozeMinutes: 5 }, { snoozeMinutes: 0 }]]) {
    assert.equal((await post('/api/today/waiting', { id, ...hide })).status, 200);
    assert.equal(await shown(), false);
    assert.equal((await post('/api/today/waiting', { id, ...undo })).status, 200);
    assert.equal(await shown(), true);
  }
  assert.equal((await post('/api/today/waiting', { id, title: 'Some item', done: true, since })).status, 200);
  assert.equal((await (await fetch(BASE + '/api/today')).json()).recent[0].text, 'Dismissed on Today: Some item');
  assert.equal((await post('/api/today/waiting', { id, done: null })).status, 200);
  for (const bad of [{ done: true }, { id, snoozeMinutes: -1 }, { id, done: true, since: 'soon' }])
    assert.equal((await post('/api/today/waiting', bad)).status, 400);

  assert.ok((await (await fetch(BASE + '/api/settings/repos')).json()).repos.length > 0);
  assert.equal((await fetch(BASE + '/api/sprint?sprint=57')).status, 200); // the old exact route still answers

  const kit = await fetch(BASE + '/ui/kit.js');
  assert.equal(kit.status, 200);
  assert.match(kit.headers.get('content-type'), /javascript/);
  for (const p of ['/ui/../server.mjs', '/ui/%2e%2e/server.mjs', '/ws/../../package.json', '/shell/nope.js', '/ui/tokens.txt'])
    assert.equal((await fetch(BASE + p)).status, 404, p);
});

test('GitHub settings require a new token and keep sprint planning local', async () => {
  const tracker = { type: 'github', url: 'https://github.com/acme/app' };
  const settings = await (await post('/api/settings', { features: { tracker: true }, workspaces: { tracker } })).json();
  assert.equal(settings.workspaces.tracker.needsToken, true);
  const saved = await (await post('/api/settings/secret', { name: 'GITHUB_ISSUES_TOKEN', value: 'gh-test-token' })).json();
  assert.ok(!(await (await fetch(BASE + '/api/today')).json()).recent.some(e => /token/i.test(e.text)), 'a saved token is no news for Today');
  assert.equal(saved.workspaces.tracker.needsToken, undefined);
  assert.ok(!JSON.stringify(saved).includes('gh-test-token'));
  const plan = await (await fetch(BASE + '/api/newsprint')).json();
  assert.equal(plan.remoteSprints, false);
  assert.deepEqual(plan.trackerSprints, []);
  assert.match(plan.prompt, /which issue numbers/);
  for (const prompt of [plan.prompt, (await (await fetch(BASE + '/api/newsprint?keys=DEMO-41,42')).json()).prompt,
    (await (await fetch(BASE + '/api/addticket?sprint=57&keys=42')).json()).prompt]) {
    assert.match(prompt, /gh issue view NUMBER --repo acme\/app --comments/);
    assert.doesNotMatch(prompt, /GitHub MCP|gh-test-token/);
  }
  assert.equal((await post('/api/tracker/comment', { key: '4122', text: 'hi' })).status, 409);
  const switched = await (await post('/api/settings', { workspaces: { tracker: { type: 'jira' } } })).json();
  assert.equal(switched.workspaces.tracker.needsToken, true);
  assert.equal(switched.workspaces.tracker.url, undefined);
});

test('setup: saves the instance, seeds the workspace without overwriting, keeps tokens in the git-ignored .config', async () => {
  writeFileSync(join(dir, 'REPOS.md.keep'), read('REPOS.md'));
  assert.equal((await post('/api/settings/setup', { instance: { projectKey: 'DEMO', reposRoot: join(dir, 'missing') } })).status, 400);
  assert.equal((await post('/api/settings/setup', { mode: 'unknown', instance: { projectKey: 'DEMO', reposRoot: dir } })).status, 400);
  const r = await post('/api/settings/setup', {
    mode: 'both',
    instance: { name: 'Ada Lovelace', projectKey: 'demo', reposRoot: dir, gitWorkspace: 'acme', baseBranch: 'main' },
    tracker: { type: 'jira', url: 'https://acme.atlassian.net', user: 'ada@acme.test', token: 123456 },
    jenkins: { url: '' },
  });
  assert.equal(r.status, 200);
  const s = await r.json();
  assert.deepEqual([s.features.product, s.features.sprint], [true, true]);
  assert.deepEqual([s.instance.projectKey, s.instance.onboarded, s.features.tracker, s.features.jenkins, s.secrets.TRACKER_TOKEN], ['DEMO', true, true, false, 'file']);
  assert.ok(s.seeded.created.includes('CLAUDE.md') && s.seeded.created.includes('templates/ticket-plan.md') && !s.seeded.created.includes('REPOS.md'));
  assert.ok(!s.seeded.created.some(f => f.startsWith('templates/presets/')), 'built-in presets are read from the app, not copied');
  assert.equal(read('REPOS.md'), read('REPOS.md.keep'), 'an existing file is kept');
  assert.match(read('CLAUDE.md'), /git clone https:\/\/bitbucket\.org\/acme\/<repo>\.git/);
  assert.match(read('templates/ticket-plan.md'), /^# DEMO-XXXX: /);
  assert.match(read('.gitignore'), /^\.config\/$/m);
  assert.match(read('.gitignore'), /^events\/$/m);
  assert.match(read('.gitignore'), /^wiki-cache\/$/m);
  assert.match(read('.gitignore'), /^context\/$/m);
  assert.match(read('.gitignore'), /^pipelines\/$/m);
  assert.equal(git('status', '--porcelain', '--', '.config'), '', '.config is git-ignored');
  assert.equal(s.workspaces.tracker.needsToken, undefined);
  assert.ok(!JSON.stringify(s).includes('123456'), 'the token never comes back');
});

test('review: a token in the repo origin URL never reaches the page', async () => {
  const repo = join(dir, 'leaky-service');
  mkdirSync(repo);
  const rgit = (...args) => execFileSync('git', ['-C', repo, ...args], { env: { ...process.env, ...gitEnv } });
  rgit('init', '-q', '-b', 'develop');
  rgit('commit', '-q', '--allow-empty', '-m', 'init');
  rgit('branch', 'feature/DEMO-4033');
  rgit('remote', 'add', 'origin', 'https://ada:secret-token@example.com/acme/leaky-service.git');
  const plan = join(dir, 'sprint-57', 'DEMO-4033.md'), original = read('sprint-57/DEMO-4033.md');
  writeFileSync(plan, original.replace(/(\| config-repo .*\n)/, `$1| leaky-service | \`${repo}\` | develop | Nothing |\n`));
  try {
    await post('/api/refresh', {});
    const t = await (await fetch(`${BASE}/api/ticket?key=4033&sprint=57`)).json();
    const i = t.repos.findIndex(r => r.name === 'leaky-service');
    assert.ok(i >= 0, 'the plan lists the repo');
    const res = await fetch(`${BASE}/api/changes?key=4033&sprint=57&repo=${i}`);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.equal(JSON.parse(text).repo, 'leaky-service');
    assert.ok(!text.includes('secret-token'), 'the origin URL is not sent');
    writeFileSync(join(repo, 'New.java'), 'class New {}\n');
    rgit('add', '-A');
    rgit('commit', '-q', '-m', 'New');
    rgit('update-ref', 'refs/remotes/origin/develop', 'HEAD~1');
    rgit('branch', '-f', 'feature/DEMO-4033');
    rgit('reset', '-q', '--hard', 'HEAD~1');
    await post('/api/refresh', {});
    const about = `key=4033&sprint=57&repo=${i}`;
    assert.deepEqual((await (await fetch(`${BASE}/api/changes?${about}`)).json()).files.map(f => [f.path, f.status]), [['New.java', 'added']]);
    assert.equal((await (await fetch(`${BASE}/api/changes/file?${about}&path=New.java`)).json()).file.lines.at(-1).text, 'class New {}');
    assert.match((await (await fetch(`${BASE}/api/changes/more?${about}`)).json()).patch, /^\+class New \{\}$/m);
    assert.equal((await fetch(`${BASE}/api/changes/file?${about}&path=../DEMO-4033.md`)).status, 404, 'only files of the change');
  } finally {
    writeFileSync(plan, original);
    rmSync(repo, { recursive: true, force: true });
    await post('/api/refresh', {});
  }
});

test('review notes: written on the change, in the context file and the MCP tool as typed, and not sent when the session does not start', async () => {
  const repo = join(dir, 'notes-service'), worktree = join(dir, 'notes-worktree');
  mkdirSync(repo);
  const rgit = (...args) => execFileSync('git', ['-C', repo, ...args], { env: { ...process.env, ...gitEnv }, stdio: 'pipe' });
  rgit('init', '-q', '-b', 'develop');
  rgit('commit', '-q', '--allow-empty', '-m', 'init');
  rgit('update-ref', 'refs/remotes/origin/develop', 'HEAD');
  rgit('worktree', 'add', '-q', '-b', 'feature/DEMO-4033', worktree);
  writeFileSync(join(worktree, 'New.java'), 'class New {}\n');
  const plan = join(dir, 'sprint-57', 'DEMO-4033.md'), original = read('sprint-57/DEMO-4033.md');
  writeFileSync(plan, original.replace(/(\| config-repo .*\n)/, `$1| notes-service | \`${repo}\` | develop | Nothing |\n`));
  const c = mcp();
  try {
    await post('/api/refresh', {});
    const json = async path => (await fetch(BASE + path)).json();
    const i = (await json('/api/ticket?key=4033&sprint=57')).repos.findIndex(r => r.name === 'notes-service');
    const changes = () => json(`/api/changes?key=4033&sprint=57&repo=${i}`);
    const { tree, files: [file] } = await changes();
    const body = 'Use "Fresh" & %PATH%\n$(not run) `ok` …';
    const note = { key: '4033', repo: i, action: 'add', path: 'New.java', side: 'new', line: 1, end: 1, code: 'class New {}', body };
    assert.equal((await post('/api/changes/note', note, { 'content-type': 'application/json' })).status, 403, 'not from another site');
    assert.equal((await post('/api/changes/note', { ...note, body: '' })).status, 400);
    assert.deepEqual(await (await post('/api/changes/dismiss', { key: '4033', repo: i, finding: 'run:0' })).json(), { dismissed: 'run:0' });
    assert.equal((await post('/api/changes/note', note)).status, 200);
    assert.equal((await post('/api/changes/read', { key: '4033', repo: i, path: 'New.java', blob: file.blob, read: true })).status, 200);
    const now = await changes();
    assert.deepEqual([now.files[0].read, now.notes.map(n => [n.body, n.state])], ['yes', [[body, 'draft']]]);

    assert.ok(!(await json('/api/session?key=4033&sprint=57')).presets.some(p => p.id === 'reviewnotes'), 'only offered from the review screen');
    const session = await json('/api/session?key=4033&sprint=57&review=' + i);
    assert.match(session.presets.find(p => p.id === 'reviewnotes').prompt, /Review notes/);
    assert.ok(read(session.context.file).includes(`\`New.java:1\`\n\n\`\`\`\nclass New {}\n\`\`\`\n\n${body}\n`));
    await c.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    assert.deepEqual(session.context.notes.map(n => n.body), [body], 'the dialog shows them');
    assert.match((await c.tool('review_notes', { key: '4033' })).content[0].text, /None\./);

    const folder = session.folders.find(f => /notes-service/.test(f.label ?? f.name));
    const start = review => post('/api/session', { key: '4033', agent: 'claude', path: folder.path, task: 'reviewnotes', prompt: 'DEMO-4033: go', review: { repo: i, tree: review } });
    const refused = await start('0'.repeat(40));
    assert.equal(refused.status, 409);
    assert.match((await refused.json()).error, /files changed/);
    assert.match((await (await start(tree)).json()).error, /CLI not found/);
    const after = await changes();
    assert.deepEqual([after.notes[0].state, after.round], ['draft', null], 'a start that failed sends nothing');
    assert.deepEqual(readdirSync(join(dir, 'local-reviews')).filter(f => /tmp|new/.test(f)), []);
  } finally {
    c.close();
    writeFileSync(plan, original);
    rmSync(worktree, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
    await post('/api/refresh', {});
  }
});

test('delegation routes enforce opt-in and separate research from worker access', async () => {
  const endpoint = '/api/delegation';
  const ticket = { key: 'DEMO-4122', sprint: 57 };
  const read = () => fetch(BASE + endpoint + '?key=DEMO-4122&sprint=57');
  assert.equal((await read()).status, 409);
  assert.equal((await post(endpoint + '/preview', ticket)).status, 409);
  assert.equal((await post(endpoint, { ...ticket, action: 'start' })).status, 409);
  try {
    assert.equal((await post('/api/settings', { features: { delegation: true } })).status, 200);
    assert.deepEqual(await (await read()).json(), {});
    assert.equal((await post(endpoint, { ...ticket, action: 'workers' })).status, 409);
    assert.equal((await post('/api/settings', { features: { workers: true } })).status, 200);
    assert.equal((await post(endpoint, { ...ticket, action: 'apply' })).status, 409);
  } finally {
    await post('/api/settings', { features: { workers: false, delegation: false } });
  }
});

test('competitive implementation requires opt-in and resolves the ticket before any launch', async () => {
  const endpoint = '/api/competition';
  const ticket = { key: 'DEMO-4122', sprint: 57 };
  const read = () => fetch(BASE + endpoint + '?key=DEMO-4122&sprint=57');
  assert.equal((await read()).status, 409);
  assert.equal((await post(endpoint + '/preview', ticket)).status, 409);
  assert.equal((await post(endpoint, { ...ticket, action: 'start' })).status, 409);
  assert.equal((await post('/api/settings', { features: { competition: true } })).status, 200);
  try {
    assert.deepEqual(await (await read()).json(), {});
    assert.equal((await post(endpoint, { ...ticket, action: 'apply', id: 'absent' })).status, 409);
  } finally {
    await post('/api/settings', { features: { competition: false } });
  }
});

test('background runs: the ticket has a list; a run needs a failed build in a worktree, and background runs turned on', async () => {
  const getJson = async path => (await fetch(BASE + path)).json();
  assert.deepEqual(await getJson('/api/runs?key=4122&sprint=57'), { runs: [] });
  const dashboard = await getJson('/api/runs/dashboard');
  assert.deepEqual([dashboard.runs, dashboard.spentToday, dashboard.reserved], [[], 0, 0]);
  mkdirSync(join(dir, 'runs'), { recursive: true });
  const run = { id: '2026-12-01_DEMO-4122_ab', key: 'DEMO-4122', about: 'api Jenkins #1', kind: 'triage', branch: 'feature/DEMO-4122', startedAt: '2026-12-01T10:00:00.000Z', ok: true, result: 'x', costUsd: 0.1 };
  writeFileSync(join(dir, 'runs', `${run.id}.json`), JSON.stringify({ ...run, prompt: 'p' }));
  assert.deepEqual(await getJson('/api/runs?key=4122&sprint=57'), { runs: [{ ...run, canWrite: true }] });
  assert.equal((await post('/api/settings', { workspaces: { claude: { writeRunUsd: 0 } } })).status, 200);
  assert.equal((await getJson('/api/runs?key=4122&sprint=57')).runs[0].canWrite, undefined);
  assert.equal((await post('/api/settings', { workspaces: { claude: { writeRunUsd: null } } })).status, 200);
  assert.equal((await getJson('/api/runs?key=4122&sprint=57')).runs[0].canWrite, true);
  assert.equal((await post('/api/run/stop', { key: '4122', sprint: 57 })).status, 400);
  assert.equal((await post('/api/run/stop', { key: '4122', sprint: 57, id: run.id })).status, 409);
  assert.equal((await post('/api/run/stop', { key: '4122', sprint: null, id: run.id })).status, 409);
  assert.equal(git('status', '--porcelain', '--', 'runs'), '', 'runs are git-ignored');

  assert.equal((await fetch(`${BASE}/api/run?key=4122&sprint=57&kind=triage&repo=99`)).status, 400);
  assert.equal((await post('/api/run', { key: '4122', kind: 'triage', repo: 99, prompt: 'x' })).status, 400);
  assert.equal((await fetch(`${BASE}/api/run?key=4122&sprint=57&kind=suggest&repo=nope&pr=1&comment=1`)).status, 400);
  assert.equal((await fetch(`${BASE}/api/run?key=4122&sprint=57&kind=constructor`)).status, 400);
  assert.equal((await post('/api/settings', { features: { runs: false } })).status, 200);
  assert.deepEqual(await getJson('/api/run?key=4122&sprint=57&kind=triage&repo=0'), { configured: false });
  assert.equal((await post('/api/run', { key: '4122', kind: 'triage', repo: 0, prompt: 'x' })).status, 409);
  assert.equal((await post('/api/settings', { features: { runs: true } })).status, 200);
});

test('links: one answer per ticket; the palette lists branches and sessions to jump by', async () => {
  const l = await (await fetch(`${BASE}/api/links?key=4122&sprint=57`)).json();
  assert.equal(l.key, 'DEMO-4122');
  assert.equal(l.plan.path, 'sprint-57/DEMO-4122.md');
  for (const k of ['repos', 'prs', 'builds', 'deploys', 'sessions', 'notes', 'pages']) assert.ok(Array.isArray(l[k]), k);
  assert.match((await (await fetch(`${BASE}/api/links?key=1&sprint=57`)).json()).error, /not on this sprint board/);
  const p = await (await fetch(`${BASE}/api/palette?sprint=57`)).json();
  assert.ok(Array.isArray(p.aliases));
  for (const a of p.aliases) assert.ok(a.key && a.label && ['repos', 'sessions', 'plan'].includes(a.tab), JSON.stringify(a));
});

test('wiki pages: search, link and unlink on a ticket, in the links, the palette and the event log', async () => {
  const getJson = async path => (await fetch(BASE + path)).json();
  assert.deepEqual(await getJson('/api/wiki/ticket?key=4122&sprint=57'), { configured: false, name: 'Confluence', pages: [] });
  assert.equal((await getJson('/api/wiki/search?q=spec')).configured, false);
  assert.equal((await post('/api/wiki/link', { key: '4122', id: '100' })).status, 409);

  const wiki = http.createServer((req, res) => {
    const page = { id: '100', title: 'Simulator spec', version: { number: 1 }, body: { view: { value: '<p>x</p>' } }, _links: { webui: '/spaces/DEMO/pages/100' } };
    if (req.method === 'POST') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: '200', title: 'DEMO-4122 test plan', version: { number: 1 }, _links: { webui: '/spaces/DEMO/pages/200' } }));
    const body = req.url.includes('/spaces?keys=DEMO') ? { results: [{ id: '7' }] } : req.url.includes('/content/search') ? { results: [page] } : req.url.includes('/pages/100') ? page : null;
    res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(body ?? {}));
  }).listen(0, '127.0.0.1');
  await new Promise(r => wiki.once('listening', r));
  try {
    const url = `http://127.0.0.1:${wiki.address().port}`;
    assert.equal((await post('/api/settings', { workspaces: { wiki: { url, user: 'ada@acme.test', space: 'DEMO' }, tracker: { url } } })).status, 200); // the context file asks the tracker: here, not the setup test's host
    assert.equal((await post('/api/settings/secret', { name: 'WIKI_TOKEN', value: 'wiki-token' })).status, 200);
    const linked = { id: '100', title: 'Simulator spec', url: `${url}/wiki/spaces/DEMO/pages/100` };
    assert.deepEqual((await getJson('/api/wiki/search?q=spec')).results, [{ ...linked, space: '' }]);
    assert.equal((await post('/api/wiki/link', { key: '4122', id: '101' })).status, 502, 'a page that is not there is not linked');
    assert.equal((await post('/api/wiki/link', { key: '4122', id: '100' })).status, 200);
    assert.deepEqual(JSON.parse(read('sprint-57/DEMO-4122-pages.json')), [linked]);
    assert.deepEqual((await getJson('/api/wiki/ticket?key=4122&sprint=57')).pages, [linked]);
    assert.deepEqual((await getJson('/api/links?key=4122&sprint=57')).pages, [linked]);
    assert.deepEqual((await getJson('/api/palette?sprint=57')).aliases.filter(a => a.tab === 'plan').map(a => [a.key, a.label]), [['DEMO-4122', 'Wiki: Simulator spec']]);
    const session = await getJson('/api/session?key=4122&sprint=57');
    assert.deepEqual(session.pages, { files: [{ title: 'Simulator spec', file: 'wiki-cache/100.md' }], failed: [] });
    assert.match(session.presets.find(p => p.id === 'refresh').prompt, /wiki-cache\/100\.md \(Simulator spec\)/);
    assert.match(read('wiki-cache/100.md'), /\n---\n\nx\n$/);
    assert.equal(git('status', '--porcelain', '--', 'wiki-cache'), '', 'the copies are git-ignored');
    assert.equal((await post('/api/wiki/unlink', { key: '4122', id: '100' })).status, 200);
    assert.deepEqual(JSON.parse(read('sprint-57/DEMO-4122-pages.json')), []);
    assert.deepEqual(await getJson('/api/wiki/publish?key=4122&sprint=57&kind=tests'), { configured: true, name: 'Confluence', page: null, space: 'DEMO', parent: '' });
    const made = await post('/api/wiki/publish', { key: '4122', kind: 'tests', id: null, title: 'DEMO-4122 test plan', markdown: '# Cases', space: 'DEMO', parent: '' });
    assert.equal(made.status, 200);
    assert.deepEqual((await getJson('/api/wiki/ticket?key=4122&sprint=57')).pages.map(p => [p.id, p.kind, p.version]), [['200', 'tests', 1]]);
    const { events } = await getJson('/api/events/recent?key=4122&kinds=hq.wiki.link,hq.wiki.unlink,hq.wiki.publish');
    assert.deepEqual(events.map(e => e.text), ['Published wiki page: DEMO-4122 test plan', 'Unlinked wiki page: Simulator spec', 'Linked wiki page: Simulator spec']);
  } finally {
    wiki.close();
    await post('/api/settings/secret', { name: 'WIKI_TOKEN', value: '' });
  }
});

test('calendar: off or without a link everything is as before, and the link never leaves the server', async () => {
  const getText = async path => (await fetch(BASE + path)).text();
  const secret = 'private-cal-7f3e9a';
  assert.deepEqual(JSON.parse(await getText('/api/calendar')), { configured: false });
  assert.equal('meeting' in JSON.parse(await getText('/api/session?key=4122&sprint=57')), false);
  assert.equal((await post('/api/settings/secret', { name: 'CALENDAR_URL', value: `https://127.0.0.1:1/${secret}/basic.ics` })).status, 200);
  assert.deepEqual(JSON.parse(await getText('/api/calendar')), { configured: false }, 'a link alone does not turn it on');
  try {
    assert.equal((await post('/api/settings', { features: { calendar: true } })).status, 200);
    const pages = [await getText('/api/calendar'), await getText('/api/settings'), await getText('/api/session?key=4122&sprint=57'),
      await getText('/api/today'), await (await post('/api/settings/test', { feature: 'calendar' })).text()];
    const cal = JSON.parse(pages[0]);
    assert.equal(cal.configured, true);
    assert.match(cal.error, /The calendar at 127\.0\.0\.1:1 did not answer/);
    assert.equal(JSON.parse(pages[1]).secrets.CALENDAR_URL, 'file');
    assert.equal('meeting' in JSON.parse(pages[2]), false, 'no meeting when the calendar cannot be read');
    for (const page of pages) assert.doesNotMatch(page, new RegExp(secret));
    const logs = readdirSync(join(dir, 'events')).filter(f => f.endsWith('.jsonl')).map(f => read(join('events', f))).join('');
    assert.match(logs, /Saved token CALENDAR_URL/);
    assert.doesNotMatch(logs, new RegExp(secret));
  } finally {
    await post('/api/settings', { features: { calendar: false } });
    await post('/api/settings/secret', { name: 'CALENDAR_URL', value: '' });
  }
});

const MCP = fileURLToPath(new URL('../scripts/mcp.mjs', import.meta.url));

/** The MCP script over stdio: send() writes one line, call() also waits for the answer with the same id. */
function mcp(port = PORT) {
  const child = spawn(process.execPath, [MCP], { env: { ...process.env, HQ_PORT: String(port) } });
  const waiting = new Map(), lines = [];
  let rest = '', next = 1;
  child.stdout.setEncoding('utf8').on('data', chunk => {
    const parts = (rest + chunk).split('\n');
    rest = parts.pop();
    for (const line of parts) {
      lines.push(line);
      const msg = JSON.parse(line);
      waiting.get(msg.id)?.(msg);
    }
  });
  const send = msg => child.stdin.write((typeof msg === 'string' ? msg : JSON.stringify({ jsonrpc: '2.0', ...msg })) + '\n');
  const answer = id => new Promise(done => waiting.set(id, done));
  const call = (method, params, id = next++) => { const a = answer(id); send({ id, method, params }); return a; };
  const tool = async (name, args) => (await call('tools/call', { name, arguments: args })).result;
  return { send, answer, call, tool, lines, close: () => child.stdin.end() };
}

test('MCP: initialize, tools/list and the read tools over stdio; protocol errors', async () => {
  const c = mcp();
  try {
    const init = await c.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    assert.equal(init.result.protocolVersion, '2025-06-18');
    assert.deepEqual(init.result.capabilities, { tools: {} });
    assert.equal(init.result.serverInfo.name, 'sprint-hq');
    assert.equal((await c.call('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-11-25');
    c.send({ method: 'notifications/initialized' });
    assert.deepEqual((await c.call('ping')).result, {});
    assert.deepEqual((await c.call('ping', { note: 'a\u2028b\u2029c' })).result, {}, 'U+2028/U+2029 inside a string do not end the line');
    assert.deepEqual((await c.call('tools/list')).result.tools.map(t => t.name), ['ticket', 'plan', 'questions', 'pr_comments', 'build_log', 'review_notes', 'ask_question', 'save_finding']);

    const plan = await c.tool('plan', { key: '4109' });
    assert.equal(plan.isError, undefined, plan.content[0].text);
    assert.match(plan.content[0].text, /^# DEMO-4109/m);
    assert.match((await c.tool('questions', { key: 'DEMO-4123' })).content[0].text, /Grace Hopper/);
    assert.match((await c.tool('ticket', { key: '4123' })).content[0].text, /^## Ticket/);
    assert.match((await c.tool('pr_comments', { key: '4123' })).content[0].text, /^## Open pull request comments\n\nNot set up\./);
    assert.match((await c.tool('build_log', { key: '4123' })).content[0].text, /^## Failing builds\n\nNot set up\./);
    const off = await c.tool('plan', { key: '9999' });
    assert.equal(off.isError, true);
    assert.match(off.content[0].text, /not on this sprint board/);

    assert.deepEqual(await c.tool('plan', {}), { content: [{ type: 'text', text: 'key is required.' }], isError: true }, 'the model sees what to fix');
    assert.equal((await c.call('tools/call', { name: 'nope', arguments: { key: '4109' } })).error.code, -32602);
    assert.equal((await c.call('server/discover', {})).error.code, -32601, 'a 2026-07-28 client falls back to initialize');
    const parseError = c.answer(null);
    c.send('{not json');
    assert.equal((await parseError).error.code, -32700);
    assert.equal((await parseError).id, null);
    assert.ok(c.lines.every(l => JSON.parse(l).id !== undefined), 'no answer to a notification');
  } finally { c.close(); }
});

test('MCP: tools/list answers without HQ; a tool call says HQ is not running', async () => {
  const free = net.createServer().listen(0, '127.0.0.1');
  await new Promise(r => free.once('listening', r));
  const port = free.address().port;
  await new Promise(r => free.close(r));
  const c = mcp(port);
  try {
    assert.equal((await c.call('tools/list')).result.tools.length, 8);
    const r = await c.tool('plan', { key: '4109' });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, new RegExp(`not running at http://127\\.0\\.0\\.1:${port}`));
  } finally { c.close(); }
});

test('MCP: another program on the port is not taken for HQ, also for ask_question', async () => {
  const other = http.createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<html>hello</html>')).listen(0, '127.0.0.1');
  await new Promise(r => other.once('listening', r));
  const c = mcp(other.address().port);
  try {
    for (const [name, args] of [['plan', { key: '4109' }], ['ask_question', { key: '4109', text: 'Who decides?' }]]) {
      const r = await c.tool(name, args);
      assert.equal(r.isError, true, name);
      assert.match(r.content[0].text, /Something other than Sprint HQ answered/);
    }
  } finally {
    c.close();
    await new Promise(r => other.close(r));
  }
});

test('MCP: ask_question adds an open question to the plan, the inbox lists it, the event log has it once', async () => {
  const c = mcp();
  try {
    const text = 'Does a refund reuse the original callback id? Who to ask: Ada Lovelace.';
    const r = await c.tool('ask_question', { key: '4109', text });
    assert.equal(r.isError, undefined, r.content[0].text);
    assert.match(r.content[0].text, /^Added to the open questions of DEMO-4109/);
    assert.match(read('sprint-57/DEMO-4109.md'), new RegExp(`^- \\[ \\] \\(Agent, \\d{4}-\\d{2}-\\d{2}\\) ${text.replace(/[?.]/g, '\\$&')}$`, 'm'));
    const p = await (await fetch(`${BASE}/api/palette?sprint=57`)).json();
    assert.ok(p.questions.some(q => q.key === 'DEMO-4109' && q.open && q.text.endsWith(text)));
    const again = await c.tool('ask_question', { key: '4109', text });
    assert.equal(again.isError, true);
    assert.match(again.content[0].text, /already open/);
    const { events } = await (await fetch(`${BASE}/api/events/recent?kinds=hq.mcp.question`)).json();
    assert.deepEqual(events.map(e => [e.key, e.text]), [['DEMO-4109', `An agent asked: ${text.slice(0, 80)}`]]);
  } finally { c.close(); }
});

test('review reminders: off by default and then nothing changes; on, they still need a code host and write nothing without one', async () => {
  const get = path => fetch(BASE + path).then(r => r.json());
  const remind = { repo: 'repo-a', id: 1, thread: 't', title: 'Sort lists by a stable secondary key', paths: 'src/' };
  const changes = '/api/prs/changes?sprint=57&repo=repo-a&id=1';
  try {
    assert.equal((await get('/api/settings')).features?.reminders ?? false, false);
    assert.deepEqual(await get('/api/findings/resolved?sprint=57&repo=repo-a&id=1'), { configured: false });
    assert.equal((await post('/api/findings/remind', remind)).status, 409);
    assert.deepEqual(await get(changes), { configured: false, name: 'Bitbucket' });

    assert.equal((await post('/api/settings', { features: { reminders: true } })).status, 200);
    assert.match((await get('/api/findings/resolved?sprint=57&repo=repo-a&id=1')).error, /not set up/);
    assert.equal((await post('/api/findings/remind', remind)).status, 409);
    assert.equal((await post('/api/findings/remind', { ...remind, paths: '' })).status, 400);
    assert.deepEqual(await get(changes), { configured: false, name: 'Bitbucket' });
    assert.equal((await get('/api/findings')).findings.filter(f => f.remind).length, 0);

    assert.equal((await post('/api/settings', { features: { findings: false } })).status, 200);
    assert.deepEqual(await get('/api/findings/resolved?sprint=57&repo=repo-a&id=1'), { configured: false }, 'it needs the findings inbox');
  } finally {
    await post('/api/settings', { features: { findings: true, reminders: false } });
  }
});

test('findings: two agent sessions, one finding; tickets stay as they are until the user makes it local work', async () => {
  const get = path => fetch(BASE + path).then(r => r.json());
  const list = async () => (await get('/api/findings')).findings;
  const files = () => ['README.md', 'DEMO-4109.md', 'DEMO-4123.md'].map(f => read(`sprint-57/${f}`));
  const report = { title: 'Refund mail has no order number', source: 'https://example.com/mail/40', steps: 'Refund an order and read the mail.' };
  const before = files(), one = mcp(), two = mcp();
  try {
    assert.match((await one.tool('save_finding', { key: '4109', ...report })).content[0].text, /^Saved to the findings inbox\. It waits for the user\. Do not work on it in DEMO-4109\.$/);
    assert.match((await two.tool('save_finding', { key: '4109', ...report })).content[0].text, /^Already in the findings inbox/);
    const [f, ...rest] = await list();
    assert.equal(rest.length, 0);
    assert.equal(f.origins.length, 2);
    assert.notEqual(f.origins[0].id, f.origins[1].id);
    assert.equal((await get('/api/palette?sprint=57')).findings, 1);

    assert.equal((await post('/api/findings/dismiss', { id: f.id, reason: '' })).status, 400);
    assert.equal((await post('/api/findings/dismiss', { id: f.id, reason: 'Known' })).status, 200);
    assert.match((await two.tool('save_finding', { key: '4123', ...report })).content[0].text, /The user dismissed it: Known/);
    assert.equal((await list())[0].state, 'dismissed');
    assert.equal((await post('/api/findings/draft', { id: f.id, title: report.title, description: report.steps })).status, 409);
    assert.equal((await post('/api/findings/reopen', { id: f.id })).status, 200);
    assert.equal((await post('/api/findings/run', { key: '4109', run: 'none', picked: [0] })).status, 409);
    assert.equal((await post('/api/findings', { ...report, key: 'not a key' })).status, 400);
    assert.match((await get('/api/findings/threads?sprint=57&repo=repo-a&id=1')).error, /not set up/);
    assert.equal((await post('/api/findings/threads', { repo: 'repo-a', id: 1, title: 'x', threads: ['t'] })).status, 409);
    assert.deepEqual(files(), before, 'no ticket changed');

    assert.equal((await post('/api/settings', { features: { findings: false } })).status, 200);
    assert.deepEqual(await get('/api/findings/threads?sprint=57&repo=repo-a&id=1'), { configured: false });
    assert.equal((await post('/api/findings/threads', { repo: 'repo-a', id: 1, title: 'x', threads: ['t'] })).status, 409);
    assert.deepEqual(await get('/api/findings'), { configured: false });
    assert.equal((await get('/api/palette?sprint=57')).findings, null);
    assert.equal((await post('/api/findings', report)).status, 409);
    const off = await one.tool('save_finding', { key: '4109', ...report });
    assert.equal(off.isError, true);
    assert.match(off.content[0].text, /findings inbox is turned off/);
    assert.equal((await one.tool('plan', { key: '4109' })).isError, undefined, 'the other tools stay');
    assert.equal((await post('/api/settings', { features: { findings: true } })).status, 200);
    assert.equal((await list())[0].origins.length, 3);

    const { key } = await (await post('/api/findings/draft', { id: f.id, title: report.title, description: report.steps })).json();
    assert.match(read(`sprint-57/${key}.md`), /Refund an order and read the mail\./);
    assert.deepEqual([(await list())[0].state, (await list())[0].draft], ['promoted', { key, sprint: 57 }]);
    assert.deepEqual(files().slice(1), before.slice(1));
    rmSync(join(dir, 'sprint-57', `${key}.md`));
  } finally {
    one.close();
    two.close();
    await post('/api/settings', { features: { findings: true } });
    writeFileSync(join(dir, 'sprint-57', 'README.md'), before[0]);
  }
});

test('MCP: HQ registers itself in the workspace .mcp.json next to other servers, and removes only its entry when turned off', async () => {
  const servers = () => JSON.parse(read('.mcp.json')).mcpServers;
  assert.deepEqual(servers().tracker, { command: 'x' });
  const hq = servers()['sprint-hq'];
  assert.equal(hq.command, process.execPath);
  assert.match(hq.args[0], /scripts[\\/]mcp\.mjs$/);
  assert.deepEqual(hq.env, { HQ_PORT: String(PORT) });

  const c = mcp();
  try {
    assert.equal((await post('/api/settings', { features: { mcp: false } })).status, 200);
    assert.deepEqual(servers(), { tracker: { command: 'x' } });
    const off = await c.tool('plan', { key: '4109' });
    assert.equal(off.isError, true);
    assert.match(off.content[0].text, /turned off/);
    assert.match((await c.tool('ask_question', { key: '4109', text: 'Still there?' })).content[0].text, /turned off/);
  } finally {
    c.close();
    assert.equal((await post('/api/settings', { features: { mcp: true } })).status, 200);
  }
  assert.deepEqual(servers(), { tracker: { command: 'x' }, 'sprint-hq': hq });
});

test('MCP: a sprint planned ahead does not hide the running one; sprint picks the board', async () => {
  const next = join(dir, 'sprint-58');
  mkdirSync(next);
  writeFileSync(join(next, 'README.md'), '# DEMO Sprint 58 — 2026-12-14 → 2026-12-28\n\n| Ticket | Title | Status | Plan |\n|---|---|---|---|\n| DEMO-4123 | Edit and delete public holidays | planned | [plan](DEMO-4123.md) |\n');
  writeFileSync(join(next, 'DEMO-4123.md'), '# DEMO-4123: Edit and delete public holidays (sprint 58)\n\n## Open questions\n');
  const c = mcp();
  try {
    assert.match((await c.tool('plan', { key: '4109' })).content[0].text, /^# DEMO-4109/m);
    assert.match((await c.tool('plan', { key: '4123' })).content[0].text, /\(sprint 58\)/);
    assert.doesNotMatch((await c.tool('plan', { key: '4123', sprint: 57 })).content[0].text, /\(sprint 58\)/);
    const r = await c.tool('ask_question', { key: '4123', sprint: 57, text: 'Which calendar wins? Who to ask: Grace Hopper.' });
    assert.match(r.content[0].text, /in sprint-57\/DEMO-4123\.md/);
    assert.match(read('sprint-57/DEMO-4123.md'), /Which calendar wins\?/);
    assert.doesNotMatch(read('sprint-58/DEMO-4123.md'), /Which calendar/);
  } finally {
    c.close();
    rmSync(next, { recursive: true, force: true });
  }
});

test('budget per ticket: the ticket, its board row and the session dialog say how close it is', async () => {
  const usageOf = async () => (await (await fetch(`${BASE}/api/ticket?key=4123&sprint=57`)).json()).usage;
  const levels = async () => [(await usageOf()).level,
    (await (await fetch(`${BASE}/api/sprint?sprint=57`)).json()).tickets.find(t => t.key === 'DEMO-4123').usage.level,
    (await (await fetch(`${BASE}/api/session?key=4123&sprint=57`)).json()).usage.level];
  const { usd, total } = await usageOf();
  assert.ok(usd > 0 && total > 0);
  const override = limits => post('/api/settings', { workspaces: { budgets: { 'DEMO-4123': limits } } });
  assert.equal((await override({ review: -1 })).status, 400);
  assert.equal((await override({ ticketUsd: usd / 2, review: 15 })).status, 200);
  assert.deepEqual(await levels(), ['over', 'over', 'over']);
  assert.equal((await override(null)).status, 200);
  assert.equal((await usageOf()).budgetUsd, 100);
  assert.equal((await post('/api/settings', { workspaces: { claude: { ticketUsd: usd / 2 } } })).status, 200);
  assert.deepEqual(await levels(), ['over', 'over', 'over']);
  assert.equal((await post('/api/settings', { workspaces: { claude: { ticketUsd: usd / 0.9 } } })).status, 200);
  assert.deepEqual(await levels(), ['near', 'near', 'near']);
  assert.equal((await post('/api/settings', { workspaces: { claude: { ticketUsd: null } } })).status, 200);
  assert.deepEqual(await levels(), [null, null, null]);
});

test('Kanban: one board folder, old done tickets hidden, tidied into the monthly archive', async () => {
  cpSync(join(dir, 'sprint-57'), join(dir, 'board'), { recursive: true });
  const old = new Date(Date.now() - 30 * 864e5);
  for (const f of readdirSync(join(dir, 'board'))) utimesSync(join(dir, 'board', f), old, old);
  const at = old.toISOString();
  git('add', 'board');
  execFileSync('git', ['-C', dir, 'commit', '-q', '-m', 'board', '--', 'board'], { env: { ...process.env, ...gitEnv, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } });
  const kpost = (path, body) => post(path, { sprint: 1, ...body });
  const boardNow = async () => (await fetch(`${BASE}/api/sprint?sprint=1`)).json();
  const longAgo = new Date(Date.now() - 200 * 864e5).toISOString();
  appendFileSync(join(dir, 'events', `${longAgo.slice(0, 7)}.jsonl`), JSON.stringify({ at: longAgo, kind: 'hq.ticket.status', key: 'DEMO-4122', text: 'Status → in progress' }) + '\n');
  try {
    assert.equal((await post('/api/settings', { instance: { method: 'kanban', keepDoneDays: 14 } })).status, 200);
    assert.deepEqual(await (await fetch(BASE + '/api/sprints')).json(), [1]);
    const tasks = await (await fetch(BASE + '/api/tasks?sprint=1&key=4122')).json();
    assert.ok(tasks.repos.length > 0);
    const add = await (await fetch(`${BASE}/api/addticket?sprint=1`)).json();
    assert.deepEqual([add.dir, add.method], ['board', 'kanban'], 'the Add tickets dialog names the folder the session writes');
    assert.equal((await kpost('/api/ticket/status', { key: '4122', status: 'in progress', expect: null })).status, 200);
    const st = await kpost('/api/ticket/status', { key: '4122', status: 'done', expect: null });
    assert.equal(st.status, 200, await st.clone().text());
    let b = await boardNow();
    assert.equal(b.method, 'kanban');
    assert.equal(b.wipLimit, 3);
    assert.equal(b.cycle.limit, null, 'too few done tickets to tell what is usual');
    assert.ok(b.cycle.samples >= 1, 'DEMO-4122 went from in progress to done');
    const review = await (await fetch(`${BASE}/api/review?sprint=1`)).json();
    assert.equal(review.kanban, true);
    assert.match(review.markdown, /^# Delivered/);
    assert.match(review.markdown, new RegExp(`\\*\\*DEMO-4122\\*\\* [^\\n]* · ${workdays(longAgo, new Date())} workdays`), 'started 200 days ago, still in the flow window');
    assert.doesNotMatch(review.markdown, /DEMO-4109/, 'done long ago, no done logged in the window');
    assert.deepEqual(b.hidden.map(h => h.key), ['DEMO-4109'], 'done a month ago; DEMO-4122 was done just now');
    assert.ok(!b.tickets.some(t => t.key === 'DEMO-4109') && b.tickets.some(t => t.key === 'DEMO-4122'));
    assert.equal((await (await fetch(`${BASE}/api/ticket?key=4109&sprint=1`)).json()).dir, 'board', 'a hidden ticket keeps its page');

    assert.equal((await kpost('/api/board/tidy', { keys: ['DEMO-4122'] })).status, 409, 'only hidden tickets are archived');
    const r = await (await kpost('/api/board/tidy', { keys: ['DEMO-4109'] })).json();
    assert.match(r.file, /^board\/done-\d{4}-\d{2}\.md$/);
    assert.match(read(r.file), /\| DEMO-4109 \|/);
    assert.doesNotMatch(read('board/README.md'), /DEMO-4109/);
    assert.ok(existsSync(join(dir, 'board', 'DEMO-4109.md')), 'the plan stays');
    b = await boardNow();
    assert.deepEqual(b.hidden, []);
    assert.ok(!b.tickets.some(t => t.key === 'DEMO-4109'));
    assert.match((await (await fetch(BASE + '/api/events/recent?kinds=hq.board.tidy')).json()).events[0]?.text ?? '', /Archived DEMO-4109 to board\/done-/);
  } finally {
    assert.equal((await post('/api/settings', { instance: { method: 'scrum' } })).status, 200);
    git('reset', '-q', 'HEAD~1');
    rmSync(join(dir, 'board'), { recursive: true, force: true });
  }
  assert.deepEqual(await (await fetch(BASE + '/api/sprints')).json(), [57]);
});

test('Kanban: a file where the board folder goes does not break saving settings', async () => {
  writeFileSync(join(dir, 'board'), '');
  try {
    assert.equal((await post('/api/settings', { instance: { method: 'kanban' } })).status, 200);
    assert.equal((await fetch(BASE + '/api/sprints')).status, 200);
  } finally {
    assert.equal((await post('/api/settings', { instance: { method: 'scrum' } })).status, 200);
    rmSync(join(dir, 'board'), { force: true });
  }
});

test('local work shares a sprint and starts a Kanban board without a tracker', async () => {
  const get = path => fetch(BASE + path).then(r => r.json());
  const brief = { title: 'Dark | mode', description: 'Respect OS preferences.\n## Repositories\nAllow overrides.' };
  assert.equal((await post('/api/local-work', { ...brief, description: ' ' })).status, 400);
  assert.equal((await post('/api/local-work', { ...brief, repos: ['unknown'] })).status, 400);
  const before = await get('/api/sprint?sprint=57');
  assert.deepEqual(await (await post('/api/local-work', brief)).json(), { key: 'DEMO-L1', n: 57 });
  const after = await get('/api/sprint?sprint=57');
  assert.deepEqual(after.tickets.map(t => t.key), [...before.tickets.map(t => t.key), 'DEMO-L1']);
  const ticket = await get('/api/ticket?key=L1&sprint=57');
  assert.equal(ticket.plan.key, 'DEMO-L1');
  assert.equal(ticket.plan.title, brief.title);
  assert.equal(ticket.plan.link, null);
  assert.match(ticket.md, /Allow overrides/);
  const { presets } = await get('/api/session?key=L1&sprint=57');
  assert.match(presets.find(p => p.id === 'local-plan').prompt, /Stop for approval/);
  assert.match(presets.find(p => p.id === 'implement').prompt, /Implement the brief/);
  assert.equal((await post('/api/ticket/status', { key: 'L1', status: 'in progress' })).status, 200);
  assert.match(read('sprint-57/README.md'), /DEMO-L1.*in progress/);
  assert.equal((await get('/api/tracker/ticket?key=L1')).local, true);
  try {
    assert.equal((await post('/api/settings', { instance: { method: 'kanban' }, features: { tracker: false } })).status, 200);
    const { repos } = await get('/api/settings/repos');
    const paths = repos.slice(0, 1).map(r => r.path);
    assert.deepEqual(await (await post('/api/local-work', { ...brief, sprint: 1, repos: paths })).json(), { key: 'DEMO-L2', n: 1 });
    assert.equal((await get('/api/sprint')).tickets[0].key, 'DEMO-L2');
    assert.deepEqual((await get('/api/ticket?key=L2')).plan.repos.map(r => r.path), paths);
  } finally {
    await post('/api/settings', { instance: { method: 'scrum' } });
  }
});

test('Product builds an idea or individual drafts locally without a tracker', async () => {
  const get = path => fetch(BASE + path).then(r => r.json());
  const create = async title => {
    const { id } = await (await post('/api/product/ideas', { title, evidence: 'Original request' })).json();
    return '/api/product/ideas/' + id;
  };
  const fields = { title: 'Export results', description: 'CSV for selected rows', criteria: 'Only selected rows appear\n  - Must exclude: Hidden columns', index: null };
  try {
    await post('/api/settings', { features: { product: true, sprint: true, tracker: false } });
    const path = await create('Export');
    const { idea } = await get(path);
    const request = { ...fields, version: idea.version };
    const result = await (await post(path + '/build', request)).json();
    assert.equal(result.sprint, 57);
    assert.match(result.key, /^DEMO-L\d+$/);
    assert.equal((await post(path + '/build', request)).status, 409);
    const saved = (await get(path)).idea;
    assert.equal(saved.stage, 'linked');
    assert.equal(saved.tickets[0].local, true);
    assert.equal(saved.tickets[0].key, result.key);
    assert.equal((await get('/api/product/source/' + result.key)).id, idea.id);
    assert.deepEqual(await get('/api/product/ticket/' + result.key), result);
    assert.match(read('sprint-57/' + result.key + '.md'), /CSV for selected rows[^]*## Acceptance criteria\s+Only selected rows appear/);
    assert.deepEqual((await get('/api/ticket?sprint=57&key=' + result.key.replace('DEMO-', ''))).criteria.map(c => [c.text, c.exclusions[0].text, c.exclusions[0].check]), [['Only selected rows appear', 'Hidden columns', null]]);
    assert.equal((await post(path + '/build', { ...request, version: saved.version, index: 0 })).status, 409);

    const multi = await create('Reports');
    const change = async (action, data) => post(multi + '/' + action, { version: (await get(multi)).idea.version, ...data });
    for (const index of [0, 1]) assert.equal((await change('ticket', { index, title: 'Part ' + index })).status, 200);
    assert.equal((await change('build', fields)).status, 409);
    for (const index of [1, 0]) assert.equal((await change('build', { ...fields, index, title: 'Part ' + index })).status, 200);
    const drafts = (await get(multi)).idea.tickets;
    assert.equal(new Set(drafts.map(t => t.key)).size, 2);
    assert.ok(drafts.every(t => t.local && !t.target));
    const disabled = await create('Disabled');
    const version = (await get(disabled)).idea.version;
    await post('/api/settings', { features: { sprint: false } });
    assert.equal((await post(disabled + '/build', { ...fields, version })).status, 409);
  } finally {
    await post('/api/settings', { features: { product: false, sprint: true } });
  }
});

test('contract examples: saved with the idea, and Build locally puts the chosen ones into the test plan of the ticket, not run yet', async () => {
  const get = path => fetch(BASE + path).then(r => r.json());
  try {
    await post('/api/settings', { features: { product: true, sprint: true, tracker: false, examples: true } });
    const { id } = await (await post('/api/product/ideas', { title: 'Export', evidence: 'The CSV contains the orders I can see' })).json(), path = '/api/product/ideas/' + id;
    const idea = async () => (await get(path)).idea, change = async (action, data) => (await post(path + '/' + action, { version: (await idea()).version, ...data })).status;
    const example = (size, expected) => ({ input: 'Page size ' + size, action: 'Export the visible orders', expected });
    assert.equal(await change('example', { index: 0, ...example(2, '1041, 1042') }), 200);
    assert.equal(await change('example', { index: 1, ...example(3, '1041 | 1042 | 1043') }), 200);
    assert.equal(await change('example', { index: 2, ...example(2, 'All orders') }), 409, 'one input and action has one expected result');
    assert.equal(await change('example', { index: 2, ...example(9, ' ') }), 400);
    assert.equal(await change('example', { index: 7, ...example(9, 'x') }), 400);
    assert.equal(await change('example', { index: 2, ...example(4, 'x') }), 200);
    assert.equal(await change('removeExample', { index: 2 }), 200);
    assert.equal(await change('example', { index: 0, ...example(2, 'Orders 1041 and 1042') }), 200);
    assert.deepEqual((await idea()).examples, [example(2, 'Orders 1041 and 1042'), example(3, '1041 | 1042 | 1043')]);

    const build = async examples => {
      for (const action of ['ticket', 'build']) assert.equal(await change(action, { index: examples.at, title: 'Export', description: 'CSV', examples: examples.picked }), 200);
      return (await idea()).tickets[examples.at].key;
    };
    const both = await build({ at: 0, picked: [0, 1] }), one = await build({ at: 1, picked: [1] }), none = await build({ at: 2, picked: [] });
    const tests = key => `sprint-57/${key}-test-plan.md`;
    assert.match(read(tests(both)), /^# DEMO-L\d+ test plan: Export\n[^]*## Test cases\n\n### Contract examples\n[^]*\| B1 \| Page size 2 · Export the visible orders \|  \|  \| Orders 1041 and 1042 \| ⏳ \|\n\| B2 \| Page size 3 · Export the visible orders \|  \|  \| 1041 \/ 1042 \/ 1043 \| ⏳ \|/);
    assert.doesNotMatch(read(tests(one)), /Page size 2/);
    assert.equal(existsSync(join(dir, tests(none))), false);
    const ticket = await get('/api/ticket?sprint=57&key=' + both.replace('DEMO-', ''));
    assert.notEqual(ticket.workflow.steps.find(s => s.id === 'testplan').state, 'done');

    await post('/api/settings', { features: { examples: false } });
    assert.equal(await change('example', { index: 2, ...example(5, 'x') }), 400);
    assert.equal(existsSync(join(dir, tests(await build({ at: 3, picked: [0, 1] })))), false);
    assert.equal((await idea()).examples.length, 2, 'off, the examples stay in the idea');
  } finally {
    await post('/api/settings', { features: { product: false, sprint: true, examples: false } });
  }
});

test('the manager now wants all matching pages, the plan still says current page: the ticket shows it until it is accepted or dismissed', async () => {
  const get = path => fetch(BASE + path).then(r => r.json());
  const other = read('sprint-57/DEMO-4033.md');
  globalThis.marked = await import('marked');
  try {
    await post('/api/settings', { features: { product: true, sprint: true, tracker: false } });
    const { id } = await (await post('/api/product/ideas', { title: 'Export pages', evidence: 'Let me export orders' })).json();
    const path = '/api/product/ideas/' + id;
    const change = async (action, data) => {
      const res = await post(path + '/' + action, { version: (await get(path)).idea.version, ...data });
      assert.equal(res.status, 200);
      return res.json();
    };
    const brief = { problem: 'Exports are slow', success: 'The file has the current page.\nNo manual cleanup.', scope: 'PDF' };
    await change('details', brief);
    for (const index of [0, 1]) await change('ticket', { index, title: 'Part ' + index });
    const build = async index => (await change('build', { index, title: 'Part ' + index, description: handoff((await get(path)).idea), criteria: '- The export has a header row' })).key;
    const key = await build(0), plan = `sprint-57/${key}.md`, source = k => get('/api/product/source/' + k);
    const decide = (k, action, c) => post(`/api/product/source/${k}/${action}`, { id: c.id, how: c.how });
    const ticket = () => get('/api/ticket?sprint=57&key=' + key.replace('DEMO-', ''));
    assert.deepEqual((await source(key)).changes, []);
    await post('/api/ticket/question', { key: key.replace('DEMO-', ''), text: 'Which page?' });
    const q = (await ticket()).plan.questions[0];
    assert.equal((await post('/api/ticket/answer', { key: key.replace('DEMO-', ''), index: 0, expect: q.text, scope: q.scope, answer: 'The one on screen' })).status, 200);

    await change('details', { ...brief, success: '- No manual **cleanup**.\n- The file has the current page.' });
    assert.deepEqual((await source(key)).changes, [], 'formatting is no change');
    await change('details', { ...brief, success: 'The file has all matching pages.\nNo manual cleanup.', scope: 'Archived orders' });
    const second = await build(1), before = read(plan);
    const { changes } = await source(key);
    assert.deepEqual(changes.map(c => [c.was, c.now, c.how]), [['The file has the current page.', 'The file has all matching pages.', 'replace'], ['PDF', 'Archived orders', 'replace']]);
    assert.match(briefCard(changes), /Before:<\/b> The file has the current page[^]*Now in the brief:<\/b> The file has all matching pages[^]*Accept into the plan/);
    assert.deepEqual((await source(second)).changes, [], 'a ticket built after the edit has the new brief');

    assert.equal((await decide(key, 'accept', { ...changes[0], how: 'add' })).status, 409);
    assert.equal((await decide(key, 'accept', changes[0])).status, 200);
    assert.equal(read(plan), before.replace('has the current page.', 'has all matching pages.'));
    const asked = (await ticket()).plan.questions[0];
    assert.deepEqual([asked.open, asked.review.answer], [true, 'The one on screen'], 'the accepted change is a new scope, so the answer waits for review');
    assert.equal((await decide(key, 'accept', changes[0])).status, 409);
    assert.equal((await decide(key, 'dismiss', changes[1])).status, 200);
    assert.deepEqual((await source(key)).changes, []);
    assert.match(read(plan), /Out of scope\nPDF\n/);
    assert.deepEqual((await get('/api/events/recent?limit=5&key=' + key)).events.filter(e => e.kind === 'hq.product.source').length, 2);

    await change('details', { ...brief, success: 'The file has all matching pages, 10000 rows at most.\nNo manual cleanup.', scope: 'Archived and draft orders' });
    assert.deepEqual((await source(key)).changes.map(c => [c.was, c.now]), [['The file has all matching pages.', 'The file has all matching pages, 10000 rows at most.'], ['PDF', 'Archived and draft orders']], 'a later edit shows again');
    assert.deepEqual((await source(second)).changes.map(c => c.was), ['The file has all matching pages.', 'Archived orders'], 'each ticket is compared with its own handoff');

    const saved = read(plan), [open] = (await source(key)).changes;
    for (const features of [{ product: false }, { product: true, sprint: false }]) {
      await post('/api/settings', { features });
      assert.equal((await fetch(BASE + '/api/product/source/' + key)).status, 404);
      assert.equal((await decide(key, 'accept', open)).status, 404);
    }
    await post('/api/settings', { features: { sprint: true } });
    assert.equal(read(plan), saved);
    assert.equal((await post('/api/ticket/status', { key: key.replace('DEMO-', ''), status: 'done', expect: 'planned' })).status, 200);
    assert.deepEqual((await source(key)).changes, [], 'not on a done ticket');
    assert.equal(read('sprint-57/DEMO-4033.md'), other);
  } finally {
    delete globalThis.marked;
    await post('/api/settings', { features: { product: false, sprint: true } });
  }
});

test('pipeline confirms the effective limits for each step and ticket', async () => {
  const set = (reviewUsd, limits) => post('/api/settings', { workspaces: { claude: { reviewUsd }, budgets: { 'DEMO-4033': limits } } });
  const draft = async () => (await fetch(BASE + '/api/pipeline?key=4033&sprint=57')).json();
  try {
    await set(15, { ticketUsd: 175, describe: 4 });
    const d = await draft();
    assert.deepEqual(d.stepUsd, { review: 15, describe: 4, triage: 10, implement: 25, fixbuild: 25, rework: 25 });
    assert.deepEqual([d.ticketLimit, d.dayUsd], [175, 500]);
    await set(15, { review: 18 });
    assert.equal((await draft()).stepUsd.review, 18);
    const agent = d.agents[0];
    const stale = { key: '4033', agent: agent.id, runUsd: d.runUsd, stepUsd: d.stepUsd, modes: { ...d.modes, implement: 'off', fixbuild: 'off', rework: 'off' },
      models: Object.fromEntries(Object.entries(agent.runs).map(([kind, r]) => [kind, r.model])) };
    assert.equal((await post('/api/pipeline', stale)).status, 409);
  } finally {
    await set(null, null);
  }
});

test('pipeline: off until turned on, kept in a git-ignored file, on Today when it stops, and gone with its switch', async () => {
  const pipeline = async () => (await (await fetch(`${BASE}/api/ticket?key=4033&sprint=57`)).json()).pipeline;
  assert.deepEqual(await pipeline(), { state: 'none', steps: [] });
  const d = await (await fetch(`${BASE}/api/pipeline?key=4033&sprint=57`)).json();
  assert.deepEqual([d.configured, d.state, d.modes.review, d.modes.implement, d.modes.fixbuild, d.modes.rework], [true, 'none', 'auto', 'auto', 'auto', 'auto']);
  const agent = d.agents[0], on = { key: '4033', agent: agent.id, runUsd: d.runUsd, modes: { ...d.modes, implement: 'off', fixbuild: 'off', rework: 'off' }, models: Object.fromEntries(Object.entries(agent.runs).map(([kind, r]) => [kind, r.model])) };
  assert.equal((await post('/api/pipeline', { ...on, modes: { ...d.modes, fix: 'auto' } })).status, 400);
  assert.equal((await post('/api/pipeline', { ...on, runUsd: 100 })).status, 409);
  assert.equal((await post('/api/pipeline/pause', { key: '4033' })).status, 409);
  assert.equal((await post('/api/pipeline', on)).status, 200);
  assert.equal((await pipeline()).state, 'on');
  assert.equal(JSON.parse(read('pipelines/DEMO-4033.json')).on, true);
  assert.equal(git('status', '--porcelain', '--', 'pipelines'), '');
  assert.equal((await post('/api/pipeline/pause', { key: '4033' })).status, 200);
  assert.equal((await pipeline()).state, 'paused');
  const kinds = (await (await fetch(`${BASE}/api/events/recent?key=4033&kinds=hq.pipeline,hq.pipeline.pause`)).json()).events.map(e => e.kind);
  assert.deepEqual(kinds, ['hq.pipeline.pause', 'hq.pipeline']);
  assert.ok(Array.isArray((await (await fetch(`${BASE}/api/pipelines`)).json()).waiting));
  assert.equal((await post('/api/settings', { features: { pipeline: false } })).status, 200);
  assert.equal(await pipeline(), null);
  assert.equal((await post('/api/pipeline', on)).status, 409);
  assert.equal((await post('/api/settings', { features: { pipeline: true } })).status, 200);
  rmSync(join(dir, 'pipelines'), { recursive: true });
});

test('a PR text is saved into that repo\'s part, and the picked findings of a review go into the session prompt', async () => {
  const { repos } = await (await fetch(`${BASE}/api/ticket?key=4122&sprint=57`)).json(), [{ name, path }] = repos, folder = path.split(/[\\/]/).pop();
  const url = `${BASE}/api/prs/text?key=4122&sprint=57&repo=${encodeURIComponent(name)}`, now = await (await fetch(url)).json();
  assert.deepEqual([now.file, now.folder], ['sprint-57/DEMO-4122-pr.md', folder]);
  const had = now.text, body = { key: '4122', repo: name, title: 'DEMO-4122: New', description: 'Why' };
  assert.equal((await post('/api/prs/text', { ...body, expect: { title: 'other', description: '' } })).status, 409);
  assert.equal((await post('/api/prs/text', { ...body, title: ' ', expect: had })).status, 400);
  assert.equal((await post('/api/prs/text', { ...body, repo: 'nope', expect: had })).status, 400);
  assert.equal((await post('/api/prs/text', { ...body, expect: had })).status, 200);
  assert.deepEqual((await (await fetch(url)).json()).text, { title: body.title, description: 'Why' });
  assert.ok(read('sprint-57/DEMO-4122-pr.md').includes(`# ${folder}: DEMO-4122: New`));

  const finding = (issue, line) => ({ file: 'src/a.js', line, severity: 'major', category: 'bug', issue, suggested_fix: 'Fix it' });
  mkdirSync(join(dir, 'runs'), { recursive: true });
  const id = '2026-12-01_DEMO-4122_abcdef12';
  writeFileSync(join(dir, 'runs', `${id}.json`), JSON.stringify({ id, key: 'DEMO-4122', kind: 'review', repo: name, about: 'Review of it at abc1234', startedAt: '2026-12-01T10:00:00Z', finishedAt: 'x', ok: true, costUsd: 0,
    review: { summary: '', findings: [finding('First', 3), finding('Second', null)] } }));
  const session = picked => fetch(`${BASE}/api/session?key=4122&sprint=57&run=${id}&findings=${picked}`);
  const preset = (await (await session('1')).json()).presets.find(p => p.id === 'review');
  assert.equal(preset.label, 'Fix review findings');
  assert.match(preset.prompt, /^DEMO-4122: [\s\S]*\[major\] src\/a\.js: Second Fix: Fix it$/);
  assert.doesNotMatch(preset.prompt, /First|4 rounds/);
  assert.equal((await session('9')).status, 409);
  rmSync(join(dir, 'runs'), { recursive: true });
});

test('repo guides answer only when enabled, and only for a repo HQ knows', async () => {
  const guide = folder => fetch(`${BASE}/api/repos/guide?folder=${encodeURIComponent(folder)}`);
  assert.equal((await guide('nope')).status, 409);
  await post('/api/settings', { features: { repoguides: true } });
  try {
    for (const folder of ['nope', '..', '']) assert.equal((await guide(folder)).status, 400, folder);
    assert.deepEqual(await (await fetch(`${BASE}/api/repos/guides`)).json(), { guides: [] });
    assert.equal((await post('/api/repos/guide', { folder: '../x', run: 'x', text: 'x' })).status, 400);
  } finally { await post('/api/settings', { features: { repoguides: false } }); }
});

test('playbook reads a completed ticket from its newest matching sprint only when enabled', async () => {
  const path = join(dir, 'sprint-54');
  mkdirSync(path);
  writeFileSync(join(path, 'README.md'), '# Sprint 54\n\n| Ticket | Title | Status |\n|---|---|---|\n| DEMO-9876 | Old work | done |\n');
  const url = BASE + '/api/playbook/ticket?key=9876';
  try {
    const off = await fetch(url);
    assert.equal(off.status, 409);
    assert.match((await off.json()).error, /^"Reusable checklists" is turned off in Settings\.$/);
    await post('/api/settings', { features: { playbooks: true } });
    const result = await (await fetch(url)).json();
    assert.equal(result.key, 'DEMO-9876');
    assert.equal(result.done, true);
    assert.ok(result.workflow.steps.length);
    assert.ok((await (await fetch(url + '&sprint=57')).json()).error);
  } finally {
    await post('/api/settings', { features: { playbooks: false } });
    rmSync(path, { recursive: true, force: true });
  }
});

test('production errors: off, connected, one row on Today for all of them, local work from one, Grafana down', async () => {
  const getJson = async path => (await fetch(BASE + path)).json();
  assert.deepEqual(await getJson('/api/prod-errors'), { configured: false });
  assert.equal((await getJson('/api/palette?sprint=57')).production, null);
  assert.equal((await post('/api/prod-errors/look', {})).status, 409);
  const { handle, LINKS } = await import('../scripts/demo/mock/grafana.mjs'), token = 'glsa_never_shown';
  let down = false;
  const fake = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const answer = !down && req.headers.authorization === `Bearer ${token}` && handle(new URL(req.url, 'http://x'), { method: req.method, body });
    res.writeHead(answer ? 200 : down ? 503 : 401, { 'content-type': 'application/json' }).end(answer ? await answer.text() : '{}');
  });
  await new Promise(r => fake.listen(0, '127.0.0.1', r));
  const local = link => link.replace('https://grafana.example.com', `http://127.0.0.1:${fake.address().port}`);
  const row = async () => (await getJson('/api/today')).waiting.filter(w => w.kind === 'production');
  try {
    await post('/api/settings', { features: { proderrors: true }, workspaces: { grafana: { link: local(LINKS.link), metrics: local(LINKS.metrics) } } });
    assert.equal((await getJson('/api/prod-errors')).ready, false, 'no token yet');
    await post('/api/settings/secret', { name: 'GRAFANA_TOKEN', value: token });
    assert.match((await (await post('/api/settings/test', { feature: 'proderrors' })).json()).text, /^Connected to Grafana/);
    const looked = await post('/api/prod-errors/look', {}), text = await looked.text(), view = JSON.parse(text);
    assert.deepEqual(view.errors.map(e => e.reason), ['alert', 'louder', 'new', 'new']);
    assert.ok(!text.includes(token) && !text.includes('@example.com'));
    assert.equal((await getJson('/api/palette?sprint=57')).production, 4);

    const [today, ...more] = await row();
    assert.deepEqual([today.id.endsWith('production-errors'), today.meta, more.length], [true, 'and 3 more', 0]);
    await post('/api/today/waiting', { id: today.id, done: true, since: today.since });
    assert.deepEqual(await row(), [], 'Done holds until a newer error comes');

    const { id, title } = view.errors[2];
    assert.equal((await (await post('/api/prod-errors/hide', { id })).json()).state, 'hidden');
    assert.equal((await post('/api/prod-errors/restore', { id })).status, 200);
    assert.equal((await post('/api/prod-errors/hide', { id: '../settings' })).status, 400);
    const made = await post('/api/prod-errors/ticket', { id, title, description: 'Seen in production', repos: [] });
    const { key } = await made.json();
    assert.equal(made.status, 200);
    assert.match(read(`sprint-57/${key}.md`), /Seen in production/);
    assert.ok(!(await getJson('/api/prod-errors')).errors.some(e => e.id === id));

    down = true;
    const failed = await post('/api/prod-errors/look', {});
    assert.equal(failed.status, 502);
    assert.match((await getJson('/api/prod-errors')).failed, /Grafana HTTP 503/);
    assert.equal((await getJson('/api/today')).workspaces.sprint.ok, true);
  } finally {
    fake.close();
    await post('/api/settings', { features: { proderrors: false } });
    await post('/api/settings/secret', { name: 'GRAFANA_TOKEN', value: '' });
  }
});
