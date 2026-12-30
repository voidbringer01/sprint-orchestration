import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createServer, request } from 'node:http';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildDemo, demoPaths, liveRoot, serverEnv, settings, storeSecrets, writeSessions } from '../scripts/demo/build.mjs';
import { browser, devtools, until } from '../scripts/demo/shoot.mjs';
import { unanswered, writes, addFault, reset, finishBuild, state } from '../scripts/demo/mock.mjs';
import { control } from '../scripts/demo/control.mjs';
import { createWiki } from '../lib/wiki/index.mjs';
import { createCodeHost } from '../lib/code-host/index.mjs';
import { parsePatch, placeThreads } from '../lib/patch.mjs';
import { createTracker } from '../lib/tracker/index.mjs';
import { createCi } from '../lib/ci/index.mjs';
import { createCalendar } from '../lib/calendar/index.mjs';
import { LINK } from '../scripts/demo/mock/calendar.mjs';
import { trackerContract } from './contracts/tracker.contract.mjs';
import { codeHostContract } from './contracts/code-host.contract.mjs';
import { ciContract } from './contracts/ci.contract.mjs';
import { wikiContract } from './contracts/wiki.contract.mjs';
import { calendarContract } from './contracts/calendar.contract.mjs';
import { cycleTimes, flowTimes } from '../lib/risk.mjs';
import { createErrors } from '../lib/errors/index.mjs';
import { compareMeasure } from '../lib/measure.mjs';
import { ideas } from '../lib/ws/product/ideas.mjs';
import { candidate } from '../lib/ws/product/scout.mjs';
import { FEATURES, isOn } from '../public/shell/features.js';

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'hq-demo-')));
after(() => rmSync(root, { recursive: true, force: true }));
const git = (repo, ...args) => execFileSync('git', ['-C', repo, ...args]).toString().trim();

const WORKSPACES = { sprint: 'board', agents: 'agents', product: 'home', today: 'home', notes: 'list' };
const TICKET_TABS = ['', '/plan', '/timeline', '/repos', '/changes', '/tests', '/sessions', '/questions', '/decisions', '/checks', '/history', '/posttask', '/release'];
const PAGES = ['today', 'today/waiting', 'sprint', 'sprint/questions', 'sprint/prs', 'sprint/prs/orders-service/221', 'sprint/prs/orders-service/221/changes', 'sprint/findings',
  'sprint/standup', 'sprint/review', 'sprint/flow', 'sprint/repos', 'sprint/sync', 'sprint/linked/DEMO-4122', ...TICKET_TABS.map(tab => `sprint/t/4033${tab}`),
  'agents', 'agents/sessions', 'agents/usage', 'product', 'product/inbox', 'product/questions', 'product/tickets', 'product/waiting', 'product/idea/export-orders', 'product/draft',
  'notes/list', 'notes/learn', 'notes/review', 'notes/new/list', 'notes/new/topic', 'notes/vault', 'notes/quick',
  ...['', '/general', '/project', '/services', '/builds', '/agents', '/presets', '/automation', '/notifications', '/advanced'].map(section => `settings${section}`)];
const DIALOGS = {
  sprint: { newwork: 'New work', addticket: 'Add tickets to Sprint 57', newsprint: 'Plan a new sprint' },
  'sprint/questions': { answer: 'Answer · DEMO-' },
  'sprint/prs': { 'review-pr': 'Review with agent', 'pr-decide': 'Approve', 'review-cleanup': 'Clean up review worktrees' },
  'sprint/prs/orders-service/221': { 'post-review': 'Post review', 'review-again': 'Review with agent' },
  'sprint/prs/billing-service/87/changes': { 'pr-remember': 'Remember in later reviews', 'pr-reply': 'Reply', 'pr-later': 'Save for later', 'pr-suggest': 'Suggested fix', 'pr-session': 'Start session' },
  'sprint/findings': { 'finding-new': 'Save a finding' },
  'sprint/standup': { 'talk-agent': 'Standup' },
  'sprint/repos': { guide: 'Guide of' },
  'sprint/sync': { 'sync-commit': 'Commit plan changes' },
  'sprint/t/4122': { session: 'Start session', status: 'Set status', budgets: 'Budgets', handover: 'Handover', 'tracker-status': 'Jira status', 'wf-mark': 'Mark done', 'implement-run': 'Implement in the background', pipeline: 'Automate steps' },
  'sprint/t/4122/plan': { measure: 'Success measure', wait: 'Mark waiting', 'wiki-link': 'Link a Confluence page' },
  'sprint/t/4122/repos': { worktree: 'Create worktree', 'jenkins-run': 'Build artifact' },
  'sprint/t/4122/changes': { 'run-branch': 'Review of' },
  'sprint/t/4122/sessions': { 'run-result': 'Review of', handoff: 'Start session' },
  'sprint/t/4122/questions': { ask: 'Ask a question' },
  'sprint/t/4122/decisions': { decision: 'Decision', learned: 'Learned notes' },
  'sprint/t/4094/repos': { 'pr-merge': 'Merge' },
  'sprint/t/4094/changes/1': { triage: 'Triage' },
  'sprint/t/4094/tests': { 'tracker-post': 'Post test results', 'wiki-publish': 'Publish test plan' },
  'sprint/t/4094/sessions': { resume: 'Resume' },
  'sprint/t/4033/plan': { 'exclusion-add': 'Must exclude', 'exclusion-check': 'Check', boundary: 'Boundary cases', 'wiki-unlink': 'Unlink page' },
  'sprint/t/4033/repos': { 'pr-create': 'Create pull request' },
  'sprint/t/4109': { 'wf-run': 'Show the last commit', reply: 'Reply to the requester', 'measure-answer': 'Check-in', 'measure-checkin': 'Check-in', 'measure-observe': 'Follow-up' },
  'sprint/t/4109/release': { 'tracker-post': 'Post RELEASE INFO', 'wiki-publish': 'Publish release info' },
  agents: { 'resume-any': 'Resume' },
  today: { 'log-work': 'Log work' },
  'product/idea/export-orders': { 'shape': 'Shape with agent', demand: 'Classify request', peer: 'Compare a peer', trial: 'Try the existing workflow', example: 'Contract example', removeExample: 'Remove example', details: 'Edit brief', question: 'Add question', answer: 'Answer question',
    assumption: 'Review assumption', acceptDesign: 'Add two local drafts', rejectDesign: 'Reject without', ticket: 'Ticket draft', build: 'Build locally', split: 'Propose a split', remove: 'Remove draft' },
  'product/draft': { 'save-idea': 'Save idea' },
  'notes/vault': { unlock: 'Unlock the vault' },
  'settings/general': { 'new-profile': 'New profile' },
  'settings/presets': { 'preset-edit': 'Edit task preset' },
};

// Before the build: the mock dates its work logs when it loads, and the build takes long enough to cross midnight.
test('the demo tracker has what Today, the inbox and the context file read', async () => {
  const tr = createTracker({ url: 'https://tracker.example.com', board: 7, user: 'dev@example.com', token: 'demo' });
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const mine = await tr.worklogs('DEMO-4033', start.toISOString(), new Date(start.getTime() + 864e5).toISOString());
  assert.deepEqual(mine.map(w => [w.id, w.started]), [['900', new Date(start.getTime() + 5 * 60_000).toISOString()]],
    'my entry from 00:05 local time, not the teammate\'s');
  assert.ok((await tr.issue('DEMO-4033')).description.length > 6000, 'long enough for the context file\'s cut note');
  assert.deepEqual((await tr.mentions('DEMO')).map(m => m.key), ['DEMO-4033']);
});

test('the demo builds a workspace, ticket branches in every stage and Claude transcripts', async t => {
  // A global pushInsteadOf (fetch over https, push over ssh) must not send the demo's pushes anywhere; reftable leaves no ref files to read.
  writeFileSync(join(root, 'global.gitconfig'), '[url "ssh://git@127.0.0.1:1/"]\n\tpushInsteadOf = https://bitbucket.org/\n[init]\n\tdefaultRefFormat = reftable\n');
  process.env.GIT_CONFIG_GLOBAL = join(root, 'global.gitconfig');
  t.after(() => delete process.env.GIT_CONFIG_GLOBAL);
  const p = buildDemo(demoPaths(root));
  assert.equal(JSON.parse(readFileSync(join(p.ws, '.config', 'settings.json'), 'utf8')).instance.projectKey, 'DEMO');
  assert.match(readFileSync(join(p.ws, 'sprint-57', 'README.md'), 'utf8'), /\| DEMO-4122 \|.*\| in progress \|/);
  const web = join(p.worktrees, 'DEMO-4033-web-app');
  const history = JSON.parse(readFileSync(join(p.ws, '.config', 'task-history.json'), 'utf8'));
  assert.equal(history[0].head, git(web, 'rev-parse', 'HEAD'));
  assert.match(execFileSync(process.execPath, ['export.test.cjs'], { cwd: web, encoding: 'utf8' }), /ok 1 - Customer export route is registered/);
  assert.deepEqual(history.map(r => [r.state, r.casesIncomplete]), [['passed', false], ['failed', false], ['failed', true]]);
  const runs = readdirSync(join(p.ws, 'runs')).filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(join(p.ws, 'runs', f), 'utf8')));
  assert.deepEqual(runs.filter(r => r.ok).map(r => r.kind).sort(), ['review', 'triage', 'triage', 'triage']);
  assert.ok(!runs.some(r => r.quota), 'ordinary demo launches are not paused');
  const active = JSON.parse(readFileSync(join(p.ws, '.config', 'settings.json'), 'utf8')).profiles.default;
  assert.deepEqual(FEATURES.filter(f => !isOn(active, f.id)).map(f => f.id), ['github', 'codexapp'], 'a new feature that is off by default needs its demo data and a line in features.mjs');
  const all = ideas(p.ws);
  assert.deepEqual(all.filter(i => i.error), []);
  assert.equal(candidate(all.find(i => i.title.startsWith('Order again')), all, []).sources.length, 2, 'the scout has a proposal to show');
  assert.equal(compareMeasure(JSON.parse(readFileSync(join(p.ws, 'measures', 'DEMO-4109.json'), 'utf8'))).followups[0].change, -13);
  const orders = join(p.repos, 'orders-service');
  git(orders, 'merge-base', '--is-ancestor', 'bugfix/DEMO-4109', 'origin/develop');
  assert.equal(git(orders, 'rev-parse', 'feature/DEMO-4094'), git(orders, 'rev-parse', 'origin/feature/DEMO-4094'));
  assert.equal(git(orders, 'config', '--get', 'remote.origin.url'), 'https://bitbucket.org/acme/orders-service.git', 'HQ still sees acme/orders-service');
  assert.equal(git(orders, 'remote', 'get-url', 'origin'), join(p.remotes, 'acme', 'orders-service.git').replace(/\\/g, '/'), 'git itself only reaches the local bare repo');
  assert.equal(git(orders, 'remote', 'get-url', '--push', 'origin'), git(orders, 'remote', 'get-url', 'origin'), 'pushes too');
  assert.ok(readFileSync(join(p.ws, 'REPOS.md'), 'utf8').includes(`| orders-service | \`${join(p.repos, 'orders-service')}\` |`), 'plans list the demo\'s own repo paths');
  git(orders, 'fetch', '-q', '--all', '--prune');
  git(orders, 'push', '-q', 'origin', 'develop:refs/heads/DEMO-probe');
  assert.equal(git(join(p.remotes, 'acme', 'orders-service.git'), 'rev-parse', 'DEMO-probe'), git(orders, 'rev-parse', 'develop'));
  const cs = join(p.repos, 'customer-service');
  assert.equal(/@\{(\d+)\}/.exec(git(cs, 'log', '-g', '-1', '--date=unix', '--format=%gd', 'refs/remotes/origin/feature/DEMO-4033'))[1],
    git(cs, 'log', '-1', '--format=%ct', 'feature/DEMO-4033'), 'the push is dated with the commit it pushed');
  assert.ok(existsSync(join(p.worktrees, 'DEMO-4033-web-app')));
  assert.match(git(join(p.worktrees, 'DEMO-4122-simulator-common'), 'status', '--porcelain'), /M .*ScenarioRunner[^]*\?\? .*http\//, 'an uncommitted change and a new file to review');
  const ids = JSON.parse(readFileSync(join(p.ws, '.config', 'demo-sessions.json'), 'utf8'));
  assert.deepEqual(readdirSync(p.claude, { recursive: true }).filter(f => String(f).endsWith('.jsonl')).map(f => String(f).split(/[\\/]/).at(-1)).sort(),
    Object.values(ids).map(id => `${id}.jsonl`).sort(), 'one transcript per demo session, named by an id Resume accepts');
  assert.ok(Object.values(ids).every(id => /^[0-9a-f-]{36}$/.test(id)));
  assert.equal(git(join(p.worktrees, 'DEMO-4094-billing-service'), 'rev-parse', '--abbrev-ref', 'HEAD'), 'feature/DEMO-4094', 'triage and suggest-fix have a worktree to read in');
  for (const [repo, branch] of [['orders-service', 'feature/DEMO-4140'], ['customer-service', 'feature/DEMO-4087']])
    git(join(p.remotes, 'acme', `${repo}.git`), 'rev-parse', '--verify', branch);
  assert.equal(JSON.parse(readFileSync(join(p.ws, 'reviews', 'orders-service-PR221.meta.json'), 'utf8')).commit,
    git(join(p.remotes, 'acme', 'orders-service.git'), 'rev-parse', 'feature/DEMO-4140'), 'the saved review is of the PR head');
  assert.equal(git(join(p.worktrees, 'review-orders-service-PR212'), 'rev-parse', 'HEAD'), git(orders, 'rev-parse', 'bugfix/DEMO-4109'), 'a review worktree of a merged PR is left over');
  const events = readdirSync(join(p.ws, 'events')).flatMap(f => readFileSync(join(p.ws, 'events', f), 'utf8').trim().split('\n').map(l => JSON.parse(l)));
  assert.ok(cycleTimes(flowTimes(events.toReversed())).length >= 5, 'the Kanban flow has enough done tickets for an aging limit');
  const run = await new Promise(done => {
    const child = spawn(`"${join(p.root, 'fake-claude.cmd')}" -p --output-format json`, { shell: true, cwd: p.repos });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.on('close', () => done(JSON.parse(out.trim().split('\n').at(-1))));
    child.stdin.end('Why did it fail? [demo:budget]');
  });
  assert.equal(run.subtype, 'error_max_budget_usd', 'fake-claude.cmd runs the fake from anywhere');
  assert.equal(JSON.parse(readFileSync(join(p.root, 'calls.jsonl'), 'utf8')).outcome, 'budget');
  process.env.HQ_REPOS_ROOT = p.repos;
  t.after(() => delete process.env.HQ_REPOS_ROOT);
  const pr87 = await (await fetch('https://api.bitbucket.org/2.0/repositories/acme/billing-service/pullrequests/87')).json();
  assert.equal(pr87.source.commit.hash, git(join(p.repos, 'billing-service'), 'rev-parse', '--short=12', 'feature/DEMO-4094'), 'a PR head is the commit the branch has');
  git(join(p.repos, 'billing-service'), 'push', '-q', '-f', 'origin', 'develop:feature/DEMO-4094');
  assert.equal((await state()).bitbucket.prs['billing-service'][0].source.commit.hash, git(join(p.repos, 'billing-service'), 'rev-parse', '--short=12', 'develop'), 'a push moves it');

  const folder = statSync(p.claude, { bigint: true }).ino;
  const again = writeSessions(p);
  assert.equal(statSync(p.claude, { bigint: true }).ino, folder, 'the folder HQ watches is never replaced');
  assert.equal(readdirSync(p.claude, { recursive: true }).filter(f => String(f).endsWith('.jsonl')).length, Object.keys(again).length, 'the old transcripts are gone');

  await t.test('the pages in a real browser', { skip: !browser && 'no Edge or Chrome' }, async t => {
    const port = 5100 + Math.floor(Math.random() * 100), base = `http://127.0.0.1:${port}/`;
    const server = spawn(process.execPath, ['--import', new URL('../scripts/demo/control.mjs', import.meta.url).href, fileURLToPath(new URL('../server.mjs', import.meta.url))],
      { env: serverEnv(p, port), stdio: ['ignore', 'ignore', 'inherit'] });
    const exited = once(server, 'exit');
    t.after(() => { server.kill(); return exited; });
    for (let i = 0; !await fetch(`${base}api/sprints`).then(r => r.ok, () => false); i++) {
      assert.ok(i < 150 && server.exitCode === null, 'the demo server did not start');
      await new Promise(r => setTimeout(r, 100));
    }
    await storeSecrets(base);
    const page = await devtools(port + 100);
    t.after(() => page.close());

    await t.test('a Product idea opens without a page error', async () => {
      await page.open(`${base}#/product/idea/export-orders`);
      // The shell catches what a page throws and shows it as an alert, so the browser never reports it.
      const shown = await page.run(until(`() => { const m = document.querySelector('main');
        return m?.querySelector('[role=alert]')?.textContent || (m?.innerText.includes('Exports ignore filters.') && 'the idea'); }`, 'the idea'));
      assert.equal(shown, 'the idea');
      // Rendering uses little of the shell's context; a button uses the rest.
      await page.run(`document.querySelector('main [data-act=drop]').click()`);
      await new Promise(r => setTimeout(r, 1000)); // the browser reports a rejected promise after the page has painted
      assert.deepEqual(page.errors, []);
      assert.match(await page.run(`document.querySelector('#k-dialog[open]')?.innerText`) ?? 'no dialog', /Drop idea/);

      await page.open('about:blank');
      await page.open(`${base}#/sprint/t/4122/changes`);
      const file = () => page.run(until(`() => document.querySelector('.rv-code') && document.querySelector('.rv-pane h2').textContent`, 'a file of the change'));
      assert.equal(await file(), 'CustomerFactory.java', 'Changes opens on the first file to read closely');
      await page.run(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }))`);
      await page.run(until(`() => document.querySelector('.rv-code .is-del') && location.hash.endsWith('ScenarioRunner.java')`, 'the next file and its address'));
      assert.deepEqual(page.errors, []);
    });

    const visit = async hash => {
      await page.run(`shownBefore = document.querySelector('#ws > :not([hidden])'); location.hash = '#/${hash}'`);
      const shown = await page.run(until(`() => { const el = document.querySelector('#ws > :not([hidden])');
        return el && el !== shownBefore && !document.querySelector('#ws[aria-busy]') && !el.querySelector('.k-skel') && el.innerText.trim().length > 20
          && (el.querySelector(':scope > .k-page > .k-card[role=alert]')?.innerText ?? 'the page'); }`, `the page ${hash}`));
      assert.equal(shown, 'the page', hash);
      assert.deepEqual(page.errors, [], hash);
    };
    const cancel = () => page.run(`document.querySelector('#k-dialog[open] [value=cancel]')?.click()`);

    await t.test('every page opens without a page error', async () => {
      await page.open('about:blank');
      await page.open(`${base}#/setup`);
      for (const hash of PAGES) { await visit(hash); await cancel(); }
      const names = await page.run(`Promise.all(${JSON.stringify(Object.keys(WORKSPACES))}.map(id => import(\`/ws/\${id}/index.js\`)
        .then(m => Object.keys(m.default.pages).map(name => id + '/' + name)))).then(x => x.flat().join())`);
      const visited = PAGES.map(hash => { const [id, name = WORKSPACES[id]] = hash.split('/'); return `${id}/${name}`; });
      assert.deepEqual(names.split(',').filter(name => !visited.includes(name)), [], 'a new page needs a line in PAGES');
    });

    await t.test('a dialog opens when a live update arrives while it loads', async () => {
      await visit('sprint/t/4033/repos');
      await page.run(`import('/ws/sprint/core.js').then(({ state }) => { document.querySelector('[data-act=pr-create]').click(); state.ctx.emit('refresh', 'git'); })`);
      await page.run(until(`() => document.querySelector('#k-dialog[open] h2')?.textContent.startsWith('Create pull request')`, 'the dialog'));
      await cancel();
    });

    await t.test('every dialog opens without a page error', async () => {
      appendFileSync(join(p.ws, 'sprint-57', 'DEMO-4061.md'), '\nA plan change to commit.\n');
      for (const [hash, dialogs] of Object.entries(DIALOGS)) {
        await visit(hash);
        for (const [act, title] of Object.entries(dialogs)) {
          await page.run('clicked = false');
          // Some buttons show only once the tracker or wiki has answered.
          await page.run(until(`() => {
            if (document.querySelector('#k-dialog[open] h2')?.textContent.startsWith(${JSON.stringify(title)})) return true;
            const button = [...document.querySelectorAll('[data-act="${act}"]:not(:disabled)')].find(b => !b.closest('[hidden]'));
            if (button && !clicked) { clicked = true; button.click(); }
          }`, `the dialog "${title}" of ${act}`));
          assert.deepEqual(page.errors, [], `${act} on ${hash}`);
          await cancel();
        }
      }
    });
  });
});

test('the Kanban demo keeps the tickets on one board, with an old done row to archive', () => {
  const p = buildDemo(demoPaths(join(root, 'kanban')), { kanban: true });
  assert.equal(JSON.parse(readFileSync(join(p.ws, '.config', 'settings.json'), 'utf8')).instance.method, 'kanban');
  assert.ok(!existsSync(join(p.ws, 'sprint-57')) && existsSync(join(p.ws, 'board', 'DEMO-4094-test-plan.md')));
  const blame = git(p.ws, 'blame', '--line-porcelain', '--', 'board/README.md').split('\n');
  const row = blame.findIndex(l => l.startsWith('\t| DEMO-4012 |'));
  const time = Number(blame.slice(0, row).findLast(l => l.startsWith('author-time ')).slice(12)) * 1000;
  assert.ok(Date.now() - time > 20 * 864e5, 'the done row is older than keepDoneDays');
});

test('the demo mock refuses every outside host it does not fake', async () => {
  await assert.rejects(fetch('https://example.org/'), TypeError);
  await assert.rejects(fetch('https://api.bitbucket.org.example.net/2.0/user'), TypeError);
});

test('the demo mock answers Bitbucket, Jenkins, Jira and Confluence without the network', async () => {
  const prs = await (await fetch('https://api.bitbucket.org/2.0/repositories/acme/billing-service/pullrequests?q=source.branch.name%3D%22feature%2FDEMO-4094%22')).json();
  assert.deepEqual(prs.values.map(p => p.id), [87]);
  const repo = 'https://api.bitbucket.org/2.0/repositories/acme/customer-service/pullrequests';
  const made = await fetch(repo, { method: 'POST', body: JSON.stringify({ title: 'x', source: { branch: { name: 'feature/DEMO-4033' } }, destination: { branch: { name: 'develop' } }, reviewers: [] }) });
  assert.equal(made.status, 201);
  assert.ok((await (await fetch(repo)).json()).values.some(p => p.source.branch.name === 'feature/DEMO-4033'), 'a created PR is in the list');
  const host = createCodeHost({ token: 'demo' }), billing = { owner: 'acme', name: 'billing-service' };
  const { files } = placeThreads(parsePatch(await host.prDiff(billing, 87)), await host.prComments(billing, 87));
  assert.deepEqual(files.flatMap(f => f.threads.map(t => [f.path, f.lines.find(l => l[t.side] === t.line)?.text.trim()])), [['pom.xml', '<artifactId>jackson-databind</artifactId>'], ['src/test/java/ReconnectIT.java', 'Thread.sleep(5_000);']],
    'the demo comments sit on the lines they talk about');
  assert.deepEqual((await host.prComments(billing, 87, { resolved: true })).map(c => [c.id, c.thread, c.path]),
    [[6, 6, null], [7, 7, 'pom.xml'], [8, 7, 'pom.xml']], 'resolved threads, to keep as review reminders');
  await host.replyComment(billing, 87, 2, 'Dropped');
  assert.deepEqual((await host.prComments(billing, 87)).filter(c => c.thread === 2).map(c => c.text.slice(0, 11)), ['Please drop', 'Dropped']);
  const build = await (await fetch('https://jenkins.example.com/job/billing-service/job/feature%252FDEMO-4094/lastBuild/api/json')).json();
  assert.equal(build.result, 'FAILURE');
  const next = await (await fetch('https://tracker.example.com/rest/agile/1.0/sprint/58/issue')).json();
  assert.equal(next.issues.length, 3);
  const wiki = createWiki({ url: 'https://wiki.example.com', user: 'dev@example.com', token: 'demo' });
  const [spec] = await wiki.search('customer export');
  assert.equal(spec.title, 'Customer data export: specification');
  assert.match((await wiki.page(spec.id)).markdown, /\| profile\.json \| customer-service \|/);
  const page = await wiki.createPage({ space: 'ACME', title: 'DEMO-4109 release info', markdown: 'RELEASE INFO' });
  assert.equal((await wiki.updatePage(page.id, page.version, { title: page.title, markdown: 'again' })).version, 2);
});

test('demo Sentry answers the connection check and the errors of one release', async () => {
  const errors = createErrors({ type: 'sentry', organization: 'acme', project: 'orders-service', token: 'demo' });
  assert.equal((await errors.check()).ok, true);
  assert.deepEqual((await errors.forRelease('orders-service@2.4.0')).rows.map(r => [r.id, r.count]), [['ORDERS-SERVICE-31', 42], ['ORDERS-SERVICE-32', 3]]);
  assert.deepEqual(await errors.forRelease('orders-service@2.3.0'), { rows: [], partial: false });
});

test('a live demo folder has no ticket key in its path and is the long path git reports', () => {
  assert.ok(liveRoot(4790).startsWith(realpathSync.native(tmpdir())));
  assert.doesNotMatch(liveRoot(4790), /demo-\d/i, 'every session and commit under it would count for that ticket');
});

const demo = settings(demoPaths(root)).profiles.default.workspaces;
const auth = { user: 'dev@example.com', token: 'demo' };
test('demo GitHub answers the connection probes, issue and comment requests locally', async () => {
  const tr = createTracker({ type: 'github', url: 'https://github.com/demo/shop', token: 'demo' });
  assert.equal((await tr.check()).ok, true);
  assert.match((await tr.issue('DEMO-4033')).description, /ZIP export/);
  assert.equal((await tr.comments('DEMO-4033'))[0].by, 'ada');
  assert.equal((await tr.issue('DEMO-4109')).category, 'done');
  assert.deepEqual(unanswered, []);
});

trackerContract('demo GitHub with writes', {
  create: options => createTracker({ type: 'github', access: 'write', url: 'https://github.com/demo/writable', ...options }),
  auth, project: 'DEMO', key: 'DEMO-4033', missing: 'DEMO-1',
});

trackerContract('demo Jira', { create: (a = {}) => createTracker({ url: demo.tracker.url, ...a }), auth, project: 'DEMO', key: 'DEMO-4033', missing: 'DEMO-1' });
codeHostContract('demo Bitbucket', { create: (a = {}) => createCodeHost(a), auth, remoteUrl: 'https://bitbucket.org/acme/billing-service.git',
  foreignUrl: 'https://example.com/acme/billing-service.git', branch: 'feature/DEMO-4094', sha: 'abc87def' });
ciContract('demo Jenkins', { create: (a = {}) => createCi({ url: demo.jenkins.url, repoJobs: demo.jenkins.repos, ...a }), auth, repo: 'billing-service', branch: 'feature/DEMO-4094' });
wikiContract('demo Confluence', { create: (a = {}) => createWiki({ url: demo.wiki.url, ...a }), auth, text: 'customer export', id: '98311',
  pageUrl: 'https://wiki.example.com/wiki/spaces/ACME/pages/98311/Customer+data+export', missing: '404', space: 'ACME' });

calendarContract('demo ICS calendar', { create: (a = {}) => createCalendar(a), auth: { url: LINK }, day: new Date().toLocaleDateString('sv-SE'), title: 'Release day', cancelled: 'Design review' });

test('the demo mock answered every call the kits made', () => assert.deepEqual(unanswered, []));

test('demo faults answer in place of the fake, every write is logged, and reset brings the seed back', async t => {
  t.after(reset);
  const tr = createTracker({ url: 'https://tracker.example.com', board: 7, user: 'dev@example.com', token: 'demo' });
  const host = createCodeHost({ token: 'demo' }), customers = { owner: 'acme', name: 'customer-service' };
  const before = writes.length;
  addFault({ host: 'tracker.example.com', method: 'post', path: '/rest/api/2/issue/DEMO-4094/transitions', answer: 503 });
  await assert.rejects(tr.transition('DEMO-4094', '31'), /Jira 503/);
  assert.ok((await tr.statusChoices('DEMO-4094')).length, 'a GET on the same path is not faulted');
  addFault({ host: 'wiki.example.com', answer: 'down' });
  await assert.rejects(fetch('https://wiki.example.com/wiki/rest/api/user/current'), e => e.cause?.code === 'ECONNREFUSED');
  addFault({ host: 'jenkins.example.com', answer: 'timeout' });
  // AbortSignal.timeout alone does not keep Node alive while the fake waits.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), 20);
  t.after(() => clearTimeout(timer));
  await assert.rejects(fetch('https://jenkins.example.com/me/api/json', { signal: controller.signal }), { name: 'TimeoutError' });
  addFault({ host: 'api.bitbucket.org', path: '/2.0/user', answer: 'html' });
  assert.match((await fetch('https://api.bitbucket.org/2.0/user')).headers.get('content-type'), /html/);
  assert.throws(() => addFault({ host: 'example.org', answer: 500 }), /host is one of/);
  assert.throws(() => addFault({ host: 'wiki.example.com', answer: 200 }), /answer is/);
  await host.createPr({ repo: customers, from: 'feature/DEMO-4033', to: 'develop', title: 'Kept until reset' });
  reset();
  await tr.transition('DEMO-4094', '31');
  assert.deepEqual(writes.slice(before).map(w => [w.method, w.host, w.status]),
    [['POST', 'tracker.example.com', 503], ['POST', 'api.bitbucket.org', 201], ['POST', 'tracker.example.com', 204]]);
  assert.deepEqual(writes.at(-1).body, { transition: { id: '31' } });
  assert.ok(!(await host.openPrs(customers, { fresh: true })).some(p => p.title === 'Kept until reset'), 'reset drops what the demo made');
});

test('the control port changes nothing without x-hq, serves only 127.0.0.1 and names its routes', async t => {
  control.listen(0, '127.0.0.1');
  await once(control, 'listening');
  t.after(() => control.close());
  const base = `http://127.0.0.1:${control.address().port}/__mock`, hq = { 'x-hq': '1' };
  const fault = JSON.stringify({ host: 'wiki.example.com', answer: 500 });
  assert.equal((await fetch(`${base}/fault`, { method: 'POST', body: fault })).status, 403);
  assert.deepEqual((await (await fetch(`${base}/fault`, { method: 'POST', headers: hq, body: fault })).json()).faults.map(f => f.answer), [500]);
  assert.equal((await fetch(`${base}/fault`, { method: 'POST', headers: hq, body: '{"host":"example.org"}' })).status, 400);
  assert.deepEqual((await (await fetch(`${base}/fault`, { method: 'DELETE', headers: hq })).json()).faults, []);
  const before = writes.length;
  await fetch('https://tracker.example.com/rest/api/2/issue/DEMO-4033/comment', { method: 'POST', body: '{"body":"Seen on the control port"}' });
  const { last, writes: since } = await (await fetch(`${base}/writes?since=${before}`)).json();
  assert.equal(last, before + 1);
  assert.deepEqual(since.map(w => w.body), [{ body: 'Seen on the control port' }]);
  const rebound = await new Promise(ok => request(`${base}/state`, { headers: { host: 'demo.example.com:4791' } }, res => { res.resume(); ok(res.statusCode); }).end());
  assert.equal(rebound, 403, 'a page whose name was rebound to 127.0.0.1');
  assert.match((await (await fetch(`${base}/nope`)).json()).error, /GET \/__mock\/writes/);
});

test('mcp-call asks the workspace sprint-hq entry for a tool, as a Claude session would', async t => {
  const hq = createServer((req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ text: `HQ was asked ${req.url}` })));
  hq.listen(0, '127.0.0.1');
  await once(hq, 'listening');
  t.after(() => hq.close());
  const ws = join(root, 'mcp-ws');
  mkdirSync(ws, { recursive: true });
  writeFileSync(join(ws, '.mcp.json'), JSON.stringify({ mcpServers: { 'sprint-hq': {
    command: process.execPath, args: [fileURLToPath(new URL('../scripts/mcp.mjs', import.meta.url))], env: { HQ_PORT: String(hq.address().port) } } } }));
  const call = fileURLToPath(new URL('../scripts/demo/mcp-call.mjs', import.meta.url));
  const { stdout } = await promisify(execFile)(process.execPath, [call, ws, 'ticket', '{"key":"DEMO-4094"}']);
  assert.equal(stdout.trim(), 'HQ was asked /api/mcp/read?key=DEMO-4094&part=ticket');
  await assert.rejects(promisify(execFile)(process.execPath, [call, ws, 'ticket', '{}']), e => e.code === 1 && /key is required/.test(e.stdout));
  await assert.rejects(promisify(execFile)(process.execPath, [call, ws, 'ticket', '{key']), e => e.code === 2 && /not JSON/.test(e.stderr));
  writeFileSync(join(ws, '.mcp.json'), JSON.stringify({ mcpServers: { 'sprint-hq': { command: process.execPath, args: ['-e', 'process.exit(3)'] } } }));
  await assert.rejects(promisify(execFile)(process.execPath, [call, ws, 'ticket', '{"key":"DEMO-4094"}']), e => e.code === 1 && /ended \(exit code 3\) before it answered/.test(e.stderr));
});

test('a write the fake cannot read is still logged', async () => {
  const before = writes.length;
  await assert.rejects(fetch('https://wiki.example.com/wiki/api/v2/pages/98311', { method: 'PUT', body: 'not JSON' }));
  assert.match(writes.at(-1).status, /^the fake threw/);
  assert.equal(writes.length, before + 1);
});

test('demo Jira keeps a status change and a comment until reset', async t => {
  t.after(reset);
  const tr = createTracker({ url: 'https://tracker.example.com', board: 7, user: 'dev@example.com', token: 'demo' });
  await tr.transition('DEMO-4094', '31');
  assert.equal((await tr.issue('DEMO-4094')).status, 'Done');
  assert.ok(!(await tr.statusChoices('DEMO-4094')).some(c => c.id === '31'), 'no move to where it already is');
  await assert.rejects(tr.transition('DEMO-4094', '31'), /Jira 400/);
  await tr.addComment('DEMO-4094', 'Deployed to test');
  assert.equal((await tr.comments('DEMO-4094')).at(-1).text, 'Deployed to test');
  reset();
  tr.clearCache();
  assert.equal((await tr.issue('DEMO-4094')).status, 'In Review');
});

test('demo Bitbucket keeps decisions, merges and new PRs, and has a PR with conflicts', async t => {
  t.after(reset);
  const host = createCodeHost({ token: 'demo' }), repo = name => ({ owner: 'acme', name });
  await host.decidePr(repo('customer-service'), 133, 'approve');
  assert.ok((await host.openPrs(repo('customer-service'), { fresh: true }))[0].reviewers.some(r => r.name === 'Sam Demo' && r.state === 'approved'));
  assert.deepEqual((await host.prActivity(repo('customer-service'), 133)).filter(a => a.who === 'Sam Demo').map(a => a.what), ['approved']);
  await assert.rejects(host.decidePr(repo('orders-service'), 219, 'approve'), /your own pull request/);
  await host.decidePr(repo('inventory-service'), 64, 'decline');
  assert.equal((await host.branchStatus(repo('inventory-service'), 'feature/DEMO-4094', null, { fresh: true })).prs[0].state, 'DECLINED');
  const made = await host.createPr({ repo: repo('web-app'), from: 'feature/DEMO-4033', to: 'release/1.4', title: 'DEMO-4033 Export button' });
  const opened = (await host.openPrs(repo('web-app'), { fresh: true })).find(p => p.id === made.id);
  assert.equal(opened.destination, 'release/1.4');
  assert.ok(Date.now() - Date.parse(opened.created) < 60_000, 'dated when it was opened');
  const notification = repo('notification-service');
  assert.equal((await host.branchStatus(notification, 'feature/DEMO-4094', null, { fresh: true })).prs[0].conflicts, 1);
  const m = await host.mergeState(notification, 41);
  assert.ok(m.checks.some(c => c.text === 'Merge conflicts with the target branch' && c.blocking));
  await assert.rejects(host.mergePr(notification, 41, m.version, {}), /resolve all merge conflicts/);
  const orders = await host.mergeState(repo('orders-service'), 219);
  assert.equal((await host.mergePr(repo('orders-service'), 219, orders.version, { strategy: 'squash' })).state, 'MERGED');
  assert.ok((await host.prActivity(repo('orders-service'), 219)).some(a => a.what === 'merged' && a.who === 'Sam Demo'));
  reset();
  assert.equal((await host.mergeState(repo('orders-service'), 219)).state, 'OPEN');
  assert.ok((await host.createPr({ repo: repo('web-app'), from: 'feature/DEMO-4033', to: 'develop', title: 'Again' })).id > made.id, 'no PR id twice, also after a reset');
});

test('demo Jenkins runs a job as a running build that the control port finishes', async t => {
  t.after(reset);
  const ci = createCi({ url: 'https://jenkins.example.com', repoJobs: settings(demoPaths(root)).profiles.default.workspaces.jenkins.repos, user: 'sam', token: 'demo' });
  const deploy = ci.repoJobsOf('billing-service', 'feature/DEMO-4094').deploy;
  const before = await ci.lastBuild(deploy, { fresh: true });
  await ci.runJob('billing-service', 'deploy', 'feature/DEMO-4094');
  const running = await ci.lastBuild(deploy, { fresh: true });
  assert.deepEqual([running.number, running.state], [before.number + 1, 'RUNNING']);
  assert.deepEqual(finishBuild({ result: 'FAILURE' }), { job: 'job/deploy-test', number: running.number, result: 'FAILURE' }, 'the newest running build');
  assert.equal((await ci.lastBuild(deploy, { fresh: true })).state, 'FAILURE');
  assert.throws(() => finishBuild({ job: 'job/deploy-test' }), /No build of job\/deploy-test is running/);
  assert.throws(() => finishBuild({ job: 'job/nope', start: true }), /No job job\/nope/);
  const branch = 'job/inventory-service/job/feature%252FDEMO-4094';
  assert.deepEqual(finishBuild({ job: branch, result: 'FAILURE', start: true }), { job: branch, number: 13, result: 'FAILURE' }, 'a branch build nobody in HQ started');
  assert.throws(() => finishBuild({ result: 'GREEN' }), /result is one of/);
  const past = await ci.jobBuilds(deploy);
  await ci.runJob('billing-service', 'deploy', 'feature/DEMO-4094');
  const [latest, ...rest] = await ci.jobBuilds(deploy);
  assert.deepEqual([past[0].state, latest.number, latest.state], ['FAILURE', running.number + 1, 'RUNNING']);
  assert.deepEqual(rest, past, 'another run leaves the builds before it as they were');
});

test('demo Confluence keeps the storage format it was sent and shows its view', async t => {
  t.after(reset);
  const wiki = createWiki({ url: 'https://wiki.example.com', user: 'dev@example.com', token: 'demo' });
  const made = await wiki.createPage({ space: 'ACME', parent: '98311', title: 'DEMO-4033 test plan', markdown: '# Steps\n\n```sh\ncurl -s /export\nif (a[b[0]]>1) {}\n```\n\n![export button](https://example.com/b.png)\n\nR&D' });
  const stored = await (await fetch(`https://wiki.example.com/wiki/api/v2/pages/${made.id}?body-format=storage`)).json();
  assert.match(stored.body.storage.value, /<ac:structured-macro ac:name="code">/);
  assert.equal(stored.parentId, '98311');
  const shown = await wiki.page(made.id, { fresh: true });
  assert.match(shown.markdown, /curl -s \/export\nif \(a\[b\[0\]\]>1\) \{\}\n```/, 'a ]]> in code reads back as written');
  assert.match(shown.markdown, /export button/);
  assert.doesNotMatch(shown.markdown, /ac:|CDATA/);
  assert.deepEqual((await wiki.search('R&D')).map(p => p.id), [made.id]);
  await assert.rejects(wiki.updatePage(made.id, made.version, { title: 'Decision: exports are built in the background', markdown: 'x' }), /already exists/);
  await assert.rejects(wiki.createPage({ space: 'ACME', parent: '424242', title: 'Orphan', markdown: 'x' }), /Parent page not found/);
  await wiki.updatePage(made.id, made.version, { title: made.title, markdown: 'Only this' });
  assert.match((await wiki.page(made.id, { fresh: true })).markdown, /^Only this/);
  reset();
  await assert.rejects(wiki.page(made.id, { fresh: true }), e => e.status === 502 && /404/.test(e.message));
  assert.notEqual((await wiki.createPage({ space: 'ACME', title: 'After the reset', markdown: 'x' })).id, made.id, 'a ticket still linked to the old page must not get this one');
});

test('the control port sets the fake Claude per mode and sends hooks only for sessions that exist', async t => {
  Object.assign(process.env, { HQ_WORKSPACE: join(root, 'hq'), CLAUDE_PROJECTS: join(root, 'claude') });
  t.after(() => { delete process.env.HQ_WORKSPACE; delete process.env.CLAUDE_PROJECTS; rmSync(join(root, 'claude.json'), { force: true }); });
  control.listen(0, '127.0.0.1');
  await once(control, 'listening');
  t.after(() => control.close());
  const base = `http://127.0.0.1:${control.address().port}/__mock`;
  const post = (path, body) => fetch(`${base}/${path}`, { method: 'POST', headers: { 'x-hq': '1' }, body: JSON.stringify(body) });
  assert.equal((await post('claude', { headless: 'sometimes' })).status, 400);
  await post('claude', { headless: 'crash' });
  await post('claude', { interactive: 'approval' });
  assert.deepEqual((await (await fetch(`${base}/claude`)).json()).outcome, { headless: 'crash', interactive: 'approval' }, 'one mode does not undo the other');
  for (const session of ['constructor', '00000000-0000-0000-0000-000000000000'])
    assert.match((await (await post('hook', { session, event: 'Stop' })).json()).error, /No demo session/);
});
