// Loaded with node --import into the demo server: Bitbucket, Jenkins, Jira and Confluence answer with made-up data, nothing leaves the machine.
const day = (offset, hhmm = '08:00') => `${new Date(Date.now() + offset * 864e5).toLocaleDateString('sv-SE')}T${hhmm}:00`;
const realFetch = globalThis.fetch;
const H = 3600_000, now = Date.now();
const iso = ago => new Date(now - ago).toISOString();
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const user = (name, uuid = `{${name}}`) => ({ display_name: name, uuid, nickname: name.split(' ')[0].toLowerCase() });
const ME = user('Sam Demo', '{me}');
const ADA = user('Ada Lovelace'), GRACE = user('Grace Hopper'), ALAN = user('Alan Turing'), LINUS = user('Linus Example');

const pr = (id, repo, branch, title, { state = 'OPEN', author = ME, people = [], comments = 0, tasks = 0, created = 30 * H, mergeHash } = {}) => ({
  id, title, state, created_on: iso(created), updated_on: iso(created / 3), comment_count: comments, task_count: tasks, author,
  links: { html: { href: `https://bitbucket.org/acme/${repo}/pull-requests/${id}` } },
  source: { branch: { name: branch }, commit: { hash: `abc${id}def` } }, destination: { branch: { name: 'develop' } },
  merge_commit: mergeHash ? { hash: mergeHash } : null,
  participants: people.map(([u, st]) => ({ user: u, role: 'REVIEWER', state: st, approved: st === 'approved' })),
  reviewers: people.map(([u]) => u),
});
const PRS = {
  'orders-service': [
    pr(212, 'orders-service', 'bugfix/DEMO-4109', 'DEMO-4109 Handle a repeated payment callback', { state: 'MERGED', people: [[ALAN, 'approved'], [LINUS, 'approved']], comments: 3, created: 8 * 24 * H, mergeHash: 'm212' }),
    pr(219, 'orders-service', 'feature/DEMO-4094', 'DEMO-4094 events-lib 2.4', { people: [[LINUS, 'approved'], [GRACE, 'approved']], comments: 1, created: 50 * H }),
    pr(221, 'orders-service', 'feature/DEMO-4140', 'DEMO-4140 Retry policy for the payment client', { author: LINUS, people: [[ME, null], [ALAN, null]], comments: 4, created: 20 * H }),
  ],
  'billing-service': [pr(87, 'billing-service', 'feature/DEMO-4094', 'DEMO-4094 events-lib 2.4', { people: [[LINUS, 'changes_requested'], [GRACE, null]], comments: 2, tasks: 1, created: 48 * H })],
  'inventory-service': [pr(64, 'inventory-service', 'feature/DEMO-4094', 'DEMO-4094 events-lib 2.4', { people: [[LINUS, 'approved']], created: 30 * H })],
  'notification-service': [pr(41, 'notification-service', 'feature/DEMO-4094', 'DEMO-4094 events-lib 2.4', { people: [[GRACE, null], [LINUS, null]], created: 29 * H })],
  'customer-service': [pr(133, 'customer-service', 'feature/DEMO-4087', 'DEMO-4087 Address validation for EU postcodes', { author: GRACE, people: [[ME, null], [LINUS, 'approved']], comments: 6, created: 70 * H })],
};
const COMMENTS = {
  'billing-service/87': [
    { id: 1, user: LINUS, created_on: iso(20 * H), content: { raw: 'The reconnect test still waits a fixed 5 s. Can it wait on the consumer state instead?' }, inline: { path: 'src/test/java/ReconnectIT.java', to: 42 } },
    { id: 2, user: LINUS, created_on: iso(19 * H), content: { raw: 'Please drop the explicit jackson version now that events-lib 2.4 brings it.' }, inline: { path: 'pom.xml', to: 61 } },
  ],
};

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
const issue = (key, summary, type, st) => ({ key, fields: { summary, issuetype: { name: type, subtask: false }, status: { name: ST[st][0], statusCategory: { key: ST[st][1] } } } });
const ACTIVE = [
  issue('DEMO-4109', 'Order stuck after a second payment callback', 'Bug', 'done'),
  issue('DEMO-4094', 'Event consumers → events-lib 2.4', 'Task', 'review'),
  issue('DEMO-4033', 'Export a customer\'s data on request', 'Story', 'prog'),
  issue('DEMO-4122', 'Test simulators create their own customers', 'Story', 'prog'),
  issue('DEMO-4123', 'Edit and delete public holidays', 'Story', 'todo'),
  issue('DEMO-4061', 'Distributed tracing for all services', 'Story', 'todo'),
  issue('DEMO-4131', 'Holiday import fails for leap years', 'Bug', 'todo'),
];
const WORKLOGS = [{ key: 'DEMO-4033', id: '900', author: { accountId: 'me', displayName: 'Sam Demo' }, started: `${day(0, '00:05')}.000+0000`, timeSpentSeconds: 1800 }];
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
  let m = /^\/rest\/agile\/1\.0\/sprint\/(\d+)\/issue$/.exec(p);
  if (m) return json({ issues: m[1] === '57' ? ACTIVE : NEXT });
  m = /^\/rest\/api\/2\/issue\/([\w-]+)(\/\w+)?$/.exec(p);
  if (m) {
    const i = [...ACTIVE, ...NEXT].find(x => x.key === m[1]);
    if (!m[2]) return i ? json(i) : json({ errorMessages: ['Issue does not exist'] }, 404);
    if (m[2] === '/transitions') return init?.method === 'POST' ? new Response(null, { status: 204 }) : json({ transitions: [
      { id: '11', name: 'Start progress', to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
      { id: '21', name: 'Send to review', to: { name: 'In Review', statusCategory: { key: 'indeterminate' } } },
      { id: '31', name: 'Done', to: { name: 'Done', statusCategory: { key: 'done' } } }] });
    if (m[2] === '/worklog') {
      if (!init?.method || init.method === 'GET') return json({ worklogs: WORKLOGS.filter(w => w.key === m[1]) });
      const sent = JSON.parse(init.body);
      WORKLOGS.push({ key: m[1], id: String(900 + WORKLOGS.length), author: { accountId: 'me', displayName: 'Sam Demo' }, ...sent });
      return json(WORKLOGS.at(-1), 201);
    }
    if (m[2] === '/comment') return init?.method === 'POST' ? json({}, 201) : json({ comments: [] });
  }
  return null;
}

const WIKI = [
  ['98311', 'Customer data export: specification', '<h1>Goal</h1><p>A customer can ask for <strong>all data</strong> we store about them and gets it as one ZIP file within 24 hours.</p><h2>Contents</h2><table><tbody><tr><th>File</th><th>Source</th></tr><tr><td>profile.json</td><td>customer-service</td></tr><tr><td>orders.json</td><td>orders-service</td></tr></tbody></table>'],
  ['98342', 'Decision: exports are built in the background', '<p>The request returns at once; a job builds the file and sends a mail.</p>'],
  ['98377', 'Payment callbacks: sequence and retries', '<ul><li>The provider may send the same callback twice.</li><li>The second one is answered with 200 and ignored.</li></ul>'],
  ['98390', 'Public holidays: where the data comes from', '<p>Imported once a year, edited by hand afterwards.</p>'],
].map(x => wikiPage(...x));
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

globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  const res = url.host === 'api.bitbucket.org' ? bitbucket(url, init)
    : url.host === 'jenkins.example.com' ? jenkins(url)
    : url.host === 'tracker.example.com' ? jira(url, init)
    : url.host === 'wiki.example.com' ? confluence(url, init) : undefined;
  if (res === undefined && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return realFetch(input, init);
  if (res === undefined) { console.log('[mock] refused', init?.method ?? 'GET', url.href); throw new TypeError('fetch failed', { cause: new Error(`the demo never calls ${url.host}`) }); }
  if (res === null) { console.log('[mock] unanswered', init?.method ?? 'GET', url.href); return new Response('', { status: 404 }); }
  return res;
};
