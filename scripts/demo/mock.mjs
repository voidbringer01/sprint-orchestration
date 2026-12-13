// Loaded with node --import into the demo server: Bitbucket, Jenkins, Jira and Confluence answer with made-up data, nothing leaves the machine.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';

const day = (offset, hhmm = '08:00') => `${new Date(Date.now() + offset * 864e5).toLocaleDateString('sv-SE')}T${hhmm}:00`;
const realFetch = globalThis.fetch;
const H = 3600_000, now = Date.now();
const iso = ago => new Date(now - ago).toISOString();
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const user = (name, uuid = `{${name}}`) => ({ display_name: name, uuid, nickname: name.split(' ')[0].toLowerCase() });
const ME = user('Sam Demo', '{me}');
const ADA = user('Ada Lovelace'), GRACE = user('Grace Hopper'), ALAN = user('Alan Turing'), LINUS = user('Linus Example');

// The branch as the demo's bare repo has it, so a PR's head is a commit the ticket worktree knows; a push moves it.
const pushed = (repo, branch) => {
  try { return execFileSync('git', ['--git-dir', join(process.env.HQ_REPOS_ROOT, '_remote', 'acme', `${repo}.git`), 'rev-parse', '--verify', '-q', '--short=12', `refs/heads/${branch}`], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || null; }
  catch { return null; }
};
const pr = (id, repo, branch, title, { state = 'OPEN', author = ME, people = [], comments = 0, tasks = 0, created = 30 * H, mergeHash, head = `abc${id}def` } = {}) => ({
  id, title, state, created_on: iso(created), updated_on: iso(created / 3), comment_count: comments, task_count: tasks, author,
  links: { html: { href: `https://bitbucket.org/acme/${repo}/pull-requests/${id}` } },
  source: { branch: { name: branch }, commit: { get hash() { return pushed(repo, branch) ?? head; } } }, destination: { branch: { name: 'develop' } },
  merge_commit: mergeHash ? { hash: mergeHash } : null,
  participants: people.map(([u, st]) => ({ user: u, role: 'REVIEWER', state: st, approved: st === 'approved' })),
  reviewers: people.map(([u]) => u),
});
const seedPrs = () => ({
  'orders-service': [
    pr(212, 'orders-service', 'bugfix/DEMO-4109', 'DEMO-4109 Handle a repeated payment callback', { state: 'MERGED', people: [[ALAN, 'approved'], [LINUS, 'approved']], comments: 3, created: 8 * 24 * H, mergeHash: 'm212' }),
    pr(219, 'orders-service', 'feature/DEMO-4094', 'DEMO-4094 events-lib 2.4', { people: [[LINUS, 'approved'], [GRACE, 'approved']], comments: 1, created: 50 * H }),
    pr(221, 'orders-service', 'feature/DEMO-4140', 'DEMO-4140 Retry policy for the payment client', { author: LINUS, people: [[ME, null], [ALAN, null]], comments: 4, created: 20 * H, head: '3f9c2a71d0be' }),
  ],
  'billing-service': [pr(87, 'billing-service', 'feature/DEMO-4094', 'DEMO-4094 events-lib 2.4', { people: [[LINUS, 'changes_requested'], [GRACE, null]], comments: 3, tasks: 1, created: 48 * H })],
  'inventory-service': [pr(64, 'inventory-service', 'feature/DEMO-4094', 'DEMO-4094 events-lib 2.4', { people: [[LINUS, 'approved']], created: 30 * H })],
  'notification-service': [pr(41, 'notification-service', 'feature/DEMO-4094', 'DEMO-4094 events-lib 2.4', { people: [[GRACE, null], [LINUS, null]], created: 29 * H })],
  'customer-service': [pr(133, 'customer-service', 'feature/DEMO-4087', 'DEMO-4087 Address validation for EU postcodes', { author: GRACE, people: [[ME, null], [LINUS, 'approved']], comments: 6, created: 70 * H })],
});
const seedComments = () => ({
  'billing-service/87': [
    { id: 1, user: LINUS, created_on: iso(20 * H), content: { raw: 'The reconnect test still waits a fixed 5 s. Can it wait on the consumer state instead?' }, inline: { path: 'src/test/java/ReconnectIT.java', to: 42 } },
    { id: 2, user: LINUS, created_on: iso(19 * H), content: { raw: 'Please drop the explicit jackson version now that events-lib 2.4 brings it.' }, inline: { path: 'pom.xml', to: 61 } },
    { id: 3, user: ME, created_on: iso(18 * H), content: { raw: 'Agreed, it should wait on the consumer state. I will change it with the jackson cleanup.' },
      inline: { path: 'src/test/java/ReconnectIT.java', to: 42 }, parent: { id: 1 } },
  ],
});
let PRS = seedPrs(), COMMENTS = seedComments();

const SMALL_DIFF = `diff --git a/README.md b/README.md
--- a/README.md
+++ b/README.md
@@ -12,3 +12,4 @@ ## Configuration
 | Variable | Default |
 |---|---|
 | TIMEOUT_MS | 2000 |
+| RETRIES | 3 |
`;
const DIFFS = {
  'billing-service/87': `diff --git a/pom.xml b/pom.xml
--- a/pom.xml
+++ b/pom.xml
@@ -55,9 +55,9 @@
     <dependency>
       <groupId>com.example</groupId>
       <artifactId>events-lib</artifactId>
-      <version>2.3.1</version>
+      <version>2.4.0</version>
     </dependency>
     <dependency>
       <artifactId>jackson-databind</artifactId>
       <version>2.17.0</version>
     </dependency>
diff --git a/src/main/java/InvoiceListener.java b/src/main/java/InvoiceListener.java
--- a/src/main/java/InvoiceListener.java
+++ b/src/main/java/InvoiceListener.java
@@ -18,7 +18,8 @@ public class InvoiceListener {
 
   @EventHandler
   public void on(InvoiceCreated event) {
-    invoices.save(event.invoice());
+    if (!invoices.exists(event.id()))
+      invoices.save(event.invoice());
   }
 
   @Override
diff --git a/src/test/java/ReconnectIT.java b/src/test/java/ReconnectIT.java
new file mode 100644
--- /dev/null
+++ b/src/test/java/ReconnectIT.java
@@ -0,0 +1,46 @@
${Array.from({ length: 46 }, (_, i) => `+${{ 0: 'class ReconnectIT {', 38: '  @Test', 39: '  void readsAgainAfterTheBrokerComesBack() throws Exception {', 40: '    broker.restart();', 41: '    Thread.sleep(5_000);', 42: '    broker.send(invoice("A-1"));', 43: '    assertThat(listener.received()).contains("A-1");', 44: '  }', 45: '}' }[i] ?? (i % 6 ? `  // set up the broker, step ${i}` : '')}`).join('\n')}
`,
};

function bitbucket(url, init) {
  const m = /\/repositories\/acme\/([\w-]+)\/(.*)$/.exec(url.pathname);
  if (url.pathname === '/2.0/user') return json(ME);
  if (!m) return null;
  const [, repo, rest] = m;
  const all = PRS[repo] ?? [];
  if (rest === 'effective-default-reviewers') return json({ values: [ADA, GRACE, ME].map(u => ({ user: u, reviewer_type: 'repository' })) });
  if (rest === 'pullrequests' && init?.method === 'POST') {
    const sent = JSON.parse(init.body), people = [ADA, GRACE, ALAN, LINUS].filter(u => sent.reviewers.some(r => r.uuid === u.uuid));
    const made = pr(300 + Object.values(PRS).flat().length, repo, sent.source.branch.name, sent.title, { people: people.map(u => [u, null]), created: 0 });
    (PRS[repo] ??= []).unshift(made);
    return json(made, 201);
  }
  if (rest === 'pullrequests') {
    const q = url.searchParams.get('q');
    if (q) { const b = /"(.*)"/.exec(q)[1]; return json({ values: all.filter(p => p.source.branch.name === b) }); }
    return json({ values: all.filter(p => p.state === 'OPEN') });
  }
  const one = /^pullrequests\/(\d+)(\/mergeability\/checks|\/merge)?$/.exec(rest), p = one && all.find(x => x.id === Number(one[1]));
  if (p && one[2] === '/merge') { Object.assign(p, { state: 'MERGED', merge_commit: { hash: `m${p.id}` } }); return json(p); }
  if (p && one[2]) {
    const given = p.participants.filter(x => x.approved).length, red = p.id === 87, enforced = repo !== 'inventory-service';
    const check = (kind, ok, needs, has) => ({ type: 'standard_merge_check', status: ok ? 'PASSED' : 'FAILED', required: enforced, blocking: enforced && !ok, check: { kind }, requirement: { [kind]: needs }, observed: { count: has } });
    return json({ values: [{ type: 'pullrequest_state_check', status: 'PASSED', blocking: false, state: p.state }, { type: 'git_mergeability_check', status: 'PASSED', blocking: false, reason: 'clean' },
      check('minimum_approvals', given >= 2, 2, given), check('minimum_successful_builds', !red, 1, red ? 0 : 1)] });
  }
  if (p) return json({ ...p, destination: { ...p.destination, branch: { ...p.destination.branch, merge_strategies: ['merge_commit', 'squash'], default_merge_strategy: 'squash' } } });
  if (/^commit\/[^/]+\/statuses$/.test(rest) || /^pullrequests\/\d+\/statuses$/.test(rest)) {
    const failed = repo === 'billing-service';
    return json({ values: [{ state: failed ? 'FAILED' : 'SUCCESSFUL', name: `${repo} CI`, url: `https://jenkins.example.com/job/${repo}/`, updated_on: iso(5 * H) }] });
  }
  if (/diffstat$/.test(rest)) return json({ values: [] });
  let c = /^pullrequests\/(\d+)\/comments$/.exec(rest);
  if (c && init?.method === 'POST') {
    const sent = JSON.parse(init.body), list = COMMENTS[`${repo}/${c[1]}`] ??= [];
    list.push({ id: 100 + list.length, user: ME, created_on: new Date().toISOString(), ...sent });
    return json(list.at(-1), 201);
  }
  if (c) return json({ values: COMMENTS[`${repo}/${c[1]}`] ?? [] });
  c = /^pullrequests\/(\d+)\/diff$/.exec(rest);
  if (c) return new Response(DIFFS[`${repo}/${c[1]}`] ?? SMALL_DIFF, { headers: { 'content-type': 'text/plain' } });
  c = /^pullrequests\/(\d+)\/activity$/.exec(rest);
  if (c) {
    const p = all.find(x => x.id === Number(c[1]));
    return json({ values: [
      { update: { date: p?.created_on ?? iso(30 * H), state: 'OPEN', author: p?.author } },
      ...(p?.participants ?? []).filter(x => x.state === 'approved').map((x, i) => ({ approval: { date: iso((10 - i) * H), user: x.user } })),
      ...(p?.participants ?? []).filter(x => x.state === 'changes_requested').map(x => ({ changes_requested: { date: iso(19 * H), user: x.user } })),
      ...(COMMENTS[`${repo}/${c[1]}`] ?? []).map(x => ({ comment: x })),
    ] });
  }
  if (/^pullrequests\/\d+\/(approve|request-changes|decline)$/.test(rest)) return json({});
  return null;
}

const BUILDS = { // job path -> [number, result | null (running), hours ago]
  'job/orders-service/job/feature%252FDEMO-4094': [31, 'SUCCESS', 20],
  'job/billing-service/job/feature%252FDEMO-4094': [18, 'FAILURE', 19],
  'job/inventory-service/job/feature%252FDEMO-4094': [12, 'SUCCESS', 22],
  'job/notification-service/job/feature%252FDEMO-4094': [9, null, 0.05],
  'job/orders-service/job/bugfix%252FDEMO-4109': [7, 'SUCCESS', 200],
  'job/orders-service/job/develop': [402, 'SUCCESS', 30],
  'job/customer-service/job/feature%252FDEMO-4033': [4, 'SUCCESS', 26],
  'job/customer-service-artifact': [77, 'SUCCESS', 25],
  'job/deploy-test': [1290, 'SUCCESS', 24],
};
const LOG = `[Pipeline] stage (Test)
[INFO] Running com.acme.billing.ReconnectIT
[ERROR] Tests run: 4, Failures: 1, Errors: 0, Skipped: 0
[ERROR] ReconnectIT.reconnectsAfterBrokerRestart:42 expected consumer state RUNNING but was RECONNECTING
[ERROR] Failed to execute goal org.apache.maven.plugins:maven-failsafe-plugin:3.2.5:verify (default) on project billing-service: There are test failures.
[INFO] BUILD FAILURE
Finished: FAILURE
`;

function jenkins(url) {
  const p = url.pathname.replace(/^\/+|\/+$/g, '');
  const site = 'https://jenkins.example.com/';
  if (p === 'me/api/json') return json({ id: 'sam' });
  let m = /^(.*)\/lastBuild\/api\/json$/.exec(p);
  if (m) {
    const b = BUILDS[m[1]];
    if (!b) return new Response('', { status: 404 });
    return json({ number: b[0], result: b[1], building: b[1] === null, timestamp: now - b[2] * H, url: `${site}${m[1]}/${b[0]}/` });
  }
  m = /^(.*)\/api\/json$/.exec(p);
  if (m && url.searchParams.get('tree')?.startsWith('builds')) {
    const b = BUILDS[m[1]] ?? [20, 'SUCCESS', 30];
    return json({ builds: [0, 1, 2, 3, 4].map(i => ({ number: b[0] - i, result: i === 0 ? b[1] : i === 2 ? 'FAILURE' : 'SUCCESS', building: i === 0 && b[1] === null, timestamp: now - (b[2] + i * 26) * H, url: `${site}${m[1]}/${b[0] - i}/` })) });
  }
  if (/wfapi\/describe$/.test(p)) return json({ stages: [{ name: 'Build', status: 'SUCCESS' }, { name: 'Test', status: 'FAILED' }, { name: 'Publish', status: 'NOT_EXECUTED' }] });
  if (/testReport\/api\/json$/.test(p)) return json({ failCount: 1, suites: [{ cases: [{ className: 'com.acme.billing.ReconnectIT', name: 'reconnectsAfterBrokerRestart', status: 'FAILED', errorDetails: 'expected consumer state RUNNING but was RECONNECTING' }] }] });
  if (/logText\/progressiveText$/.test(p)) return new Response(LOG, { headers: { 'x-text-size': String(LOG.length) } });
  if (/\/(build|buildWithParameters)$/.test(p)) return new Response('', { status: 201, headers: { location: `${site}queue/item/991/` } });
  if (p === 'crumbIssuer/api/json') return json({ crumbRequestField: 'Jenkins-Crumb', crumb: 'x' });
  return null;
}

const ST = { todo: ['To Do', 'new'], prog: ['In Progress', 'indeterminate'], review: ['In Review', 'indeterminate'], done: ['Done', 'done'] };
const issue = (key, summary, type, st, description = null) => ({ key, fields: { summary, issuetype: { name: type, subtask: false }, status: { name: ST[st][0], statusCategory: { key: ST[st][1] } }, description } });
// Long enough to pass the context file's 6000 characters, so sessions see the cut note.
const EXPORT_SPEC = `h2. Goal
A customer can ask for *all data* we keep about them (GDPR art. 15) and gets one ZIP within 24 hours.

h2. Acceptance criteria
# {{GET /customers/{id}/export}} answers 202 and starts a background job.
# The job collects profile, addresses, consents and orders, and mails a download link that expires after 7 days.
# The export is in the audit log: who asked, when, which files.
# A second request while one runs answers 409.

h2. Field mapping
||File||Field||Source||Notes||
${Array.from({ length: 120 }, (_, i) => `|${['profile', 'addresses', 'consents', 'orders', 'payments'][i % 5]}.json|field_${String(i + 1).padStart(2, '0')}|${['customer-service', 'orders-service', 'billing-service'][i % 3]}|${i % 7 ? 'as stored' : 'masked: only the last four digits'}|`).join('\n')}

h2. Out of scope
* Deleting the data (DEMO-4061 follows up).
* Exports for other people than the customer.

{panel:title=Open}Which permission guards the export? See the wiki page "Customer data export: specification".{panel}`;
const ACTIVE = [
  issue('DEMO-4109', 'Order stuck after a second payment callback', 'Bug', 'done'),
  issue('DEMO-4094', 'Event consumers → events-lib 2.4', 'Task', 'review', `h3. Why
events-lib 2.4 fixes the consumer that stops after a broker restart ({{EventConsumer#reconnect}}).

h3. Scope
* orders-service
* billing-service
* inventory-service
* notification-service

{code:xml}<artifactId>events-lib</artifactId>
<version>2.4.0</version>{code}`),
  issue('DEMO-4033', 'Export a customer\'s data on request', 'Story', 'prog', EXPORT_SPEC),
  issue('DEMO-4122', 'Test simulators create their own customers', 'Story', 'prog'),
  issue('DEMO-4123', 'Edit and delete public holidays', 'Story', 'todo'),
  issue('DEMO-4061', 'Distributed tracing for all services', 'Story', 'todo'),
  issue('DEMO-4131', 'Holiday import fails for leap years', 'Bug', 'todo'),
];
const jiraTime = t => new Date(t).toISOString().replace('Z', '+0000');
const SAM = { accountId: 'me', displayName: 'Sam Demo' }, ADA_J = { accountId: 'ada', displayName: 'Ada Lovelace' };
const LINUS_J = { accountId: 'linus', displayName: 'Linus Example' }, GRACE_J = { accountId: 'grace', displayName: 'Grace Hopper' };
const seedWorklogs = () => [
  { key: 'DEMO-4033', id: '900', author: SAM, started: jiraTime(day(0, '00:05')), timeSpentSeconds: 1800 },
  // A teammate's time on the same ticket today: the Log work draft must not take it off mine.
  { key: 'DEMO-4033', id: '901', author: ADA_J, started: jiraTime(day(0, '07:30')), timeSpentSeconds: 3600 },
  // The day the tracker contract kit asks about.
  { key: 'DEMO-4033', id: '902', author: SAM, started: '2026-12-01T09:00:00.000+0000', timeSpentSeconds: 5400 },
];
let WORKLOGS = seedWorklogs();
const COMMENTS_J = {
  'DEMO-4033': [
    { id: '10501', author: GRACE_J, created: jiraTime(now - 26 * H), body: 'The button design is on the wiki page; the spinner is fine.' },
    { id: '10502', author: ADA_J, created: jiraTime(now - 3 * H), body: '[~accountid:me] legal wants consents in the export as well. Can you confirm the ZIP layout with them before the review?' },
  ],
  'DEMO-4094': [{ id: '10480', author: LINUS_J, created: jiraTime(now - 18 * H), body: 'billing-service still fails ReconnectIT on the branch build, see build #18.' }],
};
const TYPES = [['10001', 'Story'], ['10002', 'Task'], ['10004', 'Bug'], ['10003', 'Sub-task', true]].map(([id, name, subtask = false]) => ({ id, name, subtask }));
let CREATED = [];
const NEXT = [
  issue('DEMO-4150', 'Show the export history on the customer page', 'Story', 'todo'),
  issue('DEMO-4151', 'Rate-limit the export endpoint', 'Task', 'todo'),
  issue('DEMO-4158', 'Invoice PDF misses the VAT number', 'Bug', 'todo'),
];

function jira(url, init) {
  const p = url.pathname;
  if (p === '/rest/api/2/myself') return json({ displayName: 'Sam Demo', accountId: 'me' });
  if (p === '/rest/agile/1.0/board/7/sprint') return json({ values: [
    { id: 57, name: 'DEMO Sprint 57', state: 'active', startDate: day(-11), endDate: day(3, '16:00') },
    { id: 58, name: 'DEMO Sprint 58', state: 'future', startDate: day(3), endDate: day(17, '16:00') }] });
  if (p === '/rest/agile/1.0/board/7/issue') return json({ issues: [...ACTIVE, ...NEXT].map(i => {
    const comments = COMMENTS_J[i.key] ?? [];
    return { ...i, fields: { ...i.fields, comment: { total: comments.length, comments } } };
  }) });
  if (p === '/rest/api/2/issue/createmeta/DEMO/issuetypes') return json({ issueTypes: TYPES });
  if (p === '/rest/api/2/issue' && init?.method === 'POST') {
    const { fields } = JSON.parse(init.body), type = TYPES.find(t => t.id === fields.issuetype?.id);
    if (!fields.summary?.trim() || !type) return json({ errorMessages: [], errors: fields.summary?.trim() ? { issuetype: 'Specify a valid issue type' } : { summary: 'You must specify a summary of the issue.' } }, 400);
    const key = `DEMO-${4200 + CREATED.length}`;
    CREATED.push({ key, fields: { summary: fields.summary, issuetype: { name: type.name, subtask: type.subtask }, status: { name: ST.todo[0], statusCategory: { key: ST.todo[1] } }, description: fields.description ?? null } });
    return json({ id: String(20000 + CREATED.length), key, self: `https://tracker.example.com/rest/api/2/issue/${key}` }, 201);
  }
  let m = /^\/rest\/agile\/1\.0\/sprint\/(\d+)\/issue$/.exec(p);
  if (m) return json({ issues: m[1] === '57' ? ACTIVE : NEXT });
  m = /^\/rest\/api\/2\/issue\/([\w-]+)(\/\w+)?$/.exec(p);
  if (m) {
    const i = [...ACTIVE, ...NEXT, ...CREATED].find(x => x.key === m[1]);
    if (!m[2]) return i ? json(i) : json({ errorMessages: ['Issue does not exist'] }, 404);
    if (m[2] === '/transitions') return init?.method === 'POST' ? new Response(null, { status: 204 }) : json({ transitions: [
      { id: '11', name: 'Start progress', to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
      { id: '21', name: 'Send to review', to: { name: 'In Review', statusCategory: { key: 'indeterminate' } } },
      { id: '31', name: 'Done', to: { name: 'Done', statusCategory: { key: 'done' } } }] });
    if (m[2] === '/worklog') {
      if (!init?.method || init.method === 'GET') return json({ worklogs: WORKLOGS.filter(w => w.key === m[1]) });
      const sent = JSON.parse(init.body);
      WORKLOGS.push({ key: m[1], id: String(900 + WORKLOGS.length), author: SAM, ...sent });
      return json(WORKLOGS.at(-1), 201);
    }
    if (m[2] === '/comment') return init?.method === 'POST' ? json({}, 201) : json({ comments: COMMENTS_J[m[1]] ?? [] });
  }
  return null;
}

const seedWiki = () => [
  ['98311', 'Customer data export: specification', '<h1>Goal</h1><p>A customer can ask for <strong>all data</strong> we store about them and gets it as one ZIP file within 24 hours.</p><h2>Contents</h2><table><tbody><tr><th>File</th><th>Source</th></tr><tr><td>profile.json</td><td>customer-service</td></tr><tr><td>orders.json</td><td>orders-service</td></tr></tbody></table>'],
  ['98342', 'Decision: exports are built in the background', '<p>The request returns at once; a job builds the file and sends a mail.</p>'],
  ['98377', 'Payment callbacks: sequence and retries', '<ul><li>The provider may send the same callback twice.</li><li>The second one is answered with 200 and ignored.</li></ul>'],
  ['98390', 'Public holidays: where the data comes from', '<p>Imported once a year, edited by hand afterwards.</p>'],
].map(x => wikiPage(...x));
let WIKI = seedWiki();
function wikiPage(id, title, html, number = 4, createdAt = iso(200 * H)) {
  return { id, title, space: { key: 'ACME', name: 'Acme Shop' }, version: { number, createdAt }, body: { view: { value: html } },
    _links: { base: 'https://wiki.example.com/wiki', webui: `/spaces/ACME/pages/${id}` } };
}

function confluence(url, init) {
  const p = url.pathname, sent = init?.body && JSON.parse(init.body);
  const fail = (status, title) => json({ errors: [{ status, title }] }, status);
  if (p === '/wiki/api/v2/spaces') return json({ results: url.searchParams.get('keys') === 'ACME' ? [{ id: '1', key: 'ACME' }] : [] });
  if (p === '/wiki/api/v2/pages' && init?.method === 'POST') {
    if (WIKI.some(x => x.title === sent.title)) return fail(400, 'A page with this title already exists in this space');
    WIKI.push(wikiPage(String(98500 + WIKI.length), sent.title, sent.body.value, 1, new Date().toISOString()));
    return json(WIKI.at(-1));
  }
  if (p === '/wiki/rest/api/user/current') return json({ displayName: 'Sam Demo' });
  if (p === '/wiki/rest/api/content/search') {
    const words = (/text ~ "(.*)"$/.exec(url.searchParams.get('cql'))?.[1] ?? '').toLowerCase().split(/\s+/);
    return json({ results: WIKI.filter(x => words.every(w => (x.title + x.body.view.value).toLowerCase().includes(w))) });
  }
  const id = /^\/wiki\/api\/v2\/pages\/(\d+)$/.exec(p)?.[1];
  const at = WIKI.findIndex(x => x.id === id);
  if (at < 0) return id ? fail(404, 'Not Found') : null;
  if (init?.method === 'PUT') {
    if (sent.version.number !== WIKI[at].version.number + 1) return fail(409, 'Version conflict');
    WIKI[at] = wikiPage(id, sent.title, sent.body.value, sent.version.number, new Date().toISOString());
  }
  return json(WIKI[at]);
}

const FAKED = { 'api.bitbucket.org': bitbucket, 'jenkins.example.com': jenkins, 'tracker.example.com': jira, 'wiki.example.com': confluence };
const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]'];
export const unanswered = [], writes = [], faults = [];

export function reset() {
  PRS = seedPrs(); COMMENTS = seedComments(); WORKLOGS = seedWorklogs(); CREATED = []; WIKI = seedWiki();
  faults.length = 0; unanswered.length = 0;
}

export const state = () => ({ bitbucket: { prs: PRS, comments: COMMENTS }, jira: { worklogs: WORKLOGS, created: CREATED, comments: COMMENTS_J }, confluence: { pages: WIKI }, faults });

export function addFault({ host, method = null, path = null, answer } = {}) {
  if (!FAKED[host]) throw new Error(`host is one of ${Object.keys(FAKED).join(', ')}`);
  if (!(Number.isInteger(answer) && answer >= 400 && answer < 600) && !['down', 'timeout', 'html'].includes(answer)) throw new Error("answer is an HTTP error status, 'down', 'timeout' or 'html'");
  if (path && !path.startsWith('/')) throw new Error('path is the start of a pathname, e.g. /rest/api/2/issue');
  faults.push({ host, method: method?.toUpperCase() ?? null, path, answer });
}

function faulted(answer, signal = AbortSignal.timeout(60_000)) {
  if (answer === 'down') throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) });
  if (answer === 'html') return new Response('<!DOCTYPE html><html><body><h1>Sign in</h1></body></html>', { headers: { 'content-type': 'text/html' } });
  if (answer === 'timeout') return new Promise((_, fail) => signal.aborted ? fail(signal.reason) : signal.addEventListener('abort', () => fail(signal.reason), { once: true }));
  return json({ message: `Demo fault: HTTP ${answer}`, errorMessages: [`Demo fault: HTTP ${answer}`] }, answer);
}

const asJson = text => { try { return JSON.parse(text); } catch { return text; } };
function logWrite(url, method, body, status) {
  writes.push({ seq: writes.length + 1, at: new Date().toISOString(), method, host: url.host, path: url.pathname + url.search, body: body == null ? null : asJson(String(body)), status });
  // Only the demo server keeps a file: a test run may have HQ_WORKSPACE pointing at someone's real workspace.
  if (!process.env.HQ_MOCK_PORT) return;
  try { appendFileSync(join(process.env.HQ_WORKSPACE, '.config', 'mock-writes.jsonl'), JSON.stringify(writes.at(-1)) + '\n'); }
  catch (e) { console.log('[mock] could not keep the write log:', e.message); }
}

globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input.url), method = (init?.method ?? 'GET').toUpperCase();
  const fake = FAKED[url.host];
  if (!fake && LOOPBACK.includes(url.hostname)) return realFetch(input, init);
  if (!fake) { console.log('[mock] refused', method, url.href); throw new TypeError('fetch failed', { cause: new Error(`the demo never calls ${url.host}`) }); }
  const fault = faults.find(f => f.host === url.host && (!f.method || f.method === method) && (!f.path || url.pathname.startsWith(f.path)));
  let res = null;
  try { res = fault ? null : fake(url, init); }
  catch (e) { if (method !== 'GET') logWrite(url, method, init?.body, `the fake threw: ${e.message}`); throw e; }
  if (method !== 'GET') logWrite(url, method, init?.body, fault ? fault.answer : res?.status ?? 404);
  if (fault) return faulted(fault.answer, init?.signal);
  if (res === null) { unanswered.push(`${method} ${url.href}`); console.log('[mock] unanswered', unanswered.at(-1)); return new Response('', { status: 404 }); }
  return res;
};
