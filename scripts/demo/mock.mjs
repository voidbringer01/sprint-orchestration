// Loaded with node --import into the demo server: Bitbucket, Jenkins and Jira answer with made-up data, nothing leaves the machine.
const day = (offset, hhmm = '08:00') => `${new Date(Date.now() + offset * 864e5).toLocaleDateString('sv-SE')}T${hhmm}:00`;
const realFetch = globalThis.fetch;
const H = 3600_000, now = Date.now();
const iso = ago => new Date(now - ago).toISOString();
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const user = (name, uuid = `{${name}}`) => ({ display_name: name, uuid });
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

function bitbucket(url) {
  const m = /\/repositories\/acme\/([\w-]+)\/(.*)$/.exec(url.pathname);
  if (url.pathname === '/2.0/user') return json(ME);
  if (!m) return null;
  const [, repo, rest] = m;
  const all = PRS[repo] ?? [];
  if (rest === 'pullrequests') {
    const q = url.searchParams.get('q');
    if (q) { const b = /"(.*)"/.exec(q)[1]; return json({ values: all.filter(p => p.source.branch.name === b) }); }
    return json({ values: all.filter(p => p.state === 'OPEN') });
  }
  if (/^commit\/[^/]+\/statuses$/.test(rest) || /^pullrequests\/\d+\/statuses$/.test(rest)) {
    const failed = repo === 'billing-service' && rest.startsWith('pullrequests/87');
    return json({ values: [{ state: failed ? 'FAILED' : 'SUCCESSFUL', name: `${repo} CI`, url: `https://jenkins.example.com/job/${repo}/`, updated_on: iso(5 * H) }] });
  }
  if (/diffstat$/.test(rest)) return json({ values: [] });
  let c = /^pullrequests\/(\d+)\/comments$/.exec(rest);
  if (c) return json({ values: COMMENTS[`${repo}/${c[1]}`] ?? [] });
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
const NEXT = [
  issue('DEMO-4150', 'Show the export history on the customer page', 'Story', 'todo'),
  issue('DEMO-4151', 'Rate-limit the export endpoint', 'Task', 'todo'),
  issue('DEMO-4158', 'Invoice PDF misses the VAT number', 'Bug', 'todo'),
];

function jira(url, init) {
  const p = url.pathname;
  if (p === '/rest/api/2/myself') return json({ displayName: 'Sam Demo' });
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
    if (m[2] === '/comment') return init?.method === 'POST' ? json({}, 201) : json({ comments: [] });
  }
  return null;
}

globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  const res = url.host === 'api.bitbucket.org' ? bitbucket(url)
    : url.host === 'jenkins.example.com' ? jenkins(url)
    : url.host === 'tracker.example.com' ? jira(url, init) : undefined;
  if (res === undefined) return realFetch(input, init);
  if (res === null) { console.log('[mock] unanswered', init?.method ?? 'GET', url.href); return new Response('', { status: 404 }); }
  return res;
};
