import { H, now, json } from './common.mjs';

const history = (number, result, at) => [0, 1, 2, 3, 4].values().filter(i => number - i > 0)
  .map(i => ({ number: number - i, result: i === 0 ? result : i === 2 ? 'FAILURE' : 'SUCCESS', at: at - i * 26 * H })).toArray();
const seedBuilds = () => Object.fromEntries(Object.entries({ // job path -> its last build [number, result | null (running), hours ago]; kept as a list, newest first
  'job/orders-service/job/feature%252FDEMO-4094': [31, 'SUCCESS', 20],
  'job/billing-service/job/feature%252FDEMO-4094': [18, 'FAILURE', 19],
  'job/inventory-service/job/feature%252FDEMO-4094': [12, 'SUCCESS', 22],
  'job/notification-service/job/feature%252FDEMO-4094': [9, null, 0.05],
  'job/orders-service/job/bugfix%252FDEMO-4109': [7, 'SUCCESS', 200],
  'job/orders-service/job/develop': [402, 'SUCCESS', 30],
  'job/customer-service/job/feature%252FDEMO-4033': [4, 'SUCCESS', 26],
  'job/customer-service-artifact': [77, 'SUCCESS', 25],
  'job/deploy-test': [1290, 'SUCCESS', 24],
}).map(([job, [number, result, ago]]) => [job, history(number, result, now - ago * H)]));
const RESULTS = ['SUCCESS', 'FAILURE', 'UNSTABLE', 'ABORTED'];
let BUILDS;
export function reset() { BUILDS = seedBuilds(); }
reset();
export const state = () => ({ builds: BUILDS });

export function finish({ job, commit, result = 'SUCCESS', start = false } = {}) {
  if (!RESULTS.includes(result)) throw new Error(`result is one of ${RESULTS.join(', ')}`);
  if (start) {
    if (!BUILDS[job]) throw new Error(`No job ${job}. Jobs: ${Object.keys(BUILDS).join(', ')}`);
    BUILDS[job].unshift({ number: BUILDS[job][0].number + 1, result: null, at: Date.now() });
  }
  const running = Object.entries(BUILDS).flatMap(([path, builds]) => builds.filter(b => b.result === null).map(build => ({ path, build }))).sort((a, b) => b.build.at - a.build.at);
  const want = job && String(job).replace(/^\/+|\/+$/g, ''), hit = running.find(r => !want || r.path === want);
  if (!hit && commit && BUILDS[want]?.length) {
    const number = BUILDS[want][0].number + 1;
    BUILDS[want].unshift({ number, result, at: Date.now(), commit });
    return { job: want, number, result };
  }
  if (!hit) throw new Error(`No build of ${want || 'any job'} is running. Running: ${running.map(r => r.path).join(', ') || 'none'}.`);
  if (commit) hit.build.commit = commit;
  hit.build.result = result;
  return { job: hit.path, number: hit.build.number, result };
}
const LOG = `[Pipeline] stage (Test)
[INFO] Running com.acme.billing.ReconnectIT
[ERROR] Tests run: 4, Failures: 1, Errors: 0, Skipped: 0
[ERROR] ReconnectIT.reconnectsAfterBrokerRestart:42 expected consumer state RUNNING but was RECONNECTING
[ERROR] Failed to execute goal org.apache.maven.plugins:maven-failsafe-plugin:3.2.5:verify (default) on project billing-service: There are test failures.
[INFO] BUILD FAILURE
Finished: FAILURE
`;

export function handle(url, init) {
  const p = url.pathname.replace(/^\/+|\/+$/g, '');
  const site = 'https://jenkins.example.com/';
  const shown = (job, b) => ({ queueId: 9000 + b.number, actions: b.commit ? [{ lastBuiltRevision: { SHA1: b.commit } }] : [], number: b.number, result: b.result, building: b.result === null, timestamp: b.at, url: `${site}${job}/${b.number}/` });
  if (p === 'me/api/json') return json({ id: 'sam' });
  let m = /^(.*)\/(build|buildWithParameters)$/.exec(p);
  if (m && init?.method === 'POST') {
    const builds = BUILDS[m[1]] ??= [], number = (builds[0]?.number ?? 0) + 1;
    builds.unshift({ number, result: null, at: Date.now(), params: Object.fromEntries(url.searchParams) });
    return new Response('', { status: 201, headers: { location: `${site}queue/item/${9000 + number}/` } });
  }
  m = /^(.*)\/lastBuild\/api\/json$/.exec(p);
  if (m) {
    const b = BUILDS[m[1]]?.[0];
    return b ? json(shown(m[1], b)) : new Response('', { status: 404 });
  }
  m = /^(.*)\/api\/json$/.exec(p);
  if (m && url.searchParams.get('tree')?.startsWith('builds')) {
    return json({ builds: (BUILDS[m[1]] ?? history(20, 'SUCCESS', now - 30 * H)).slice(0, 30).map(b => shown(m[1], b)) });
  }
  if (p.endsWith('wfapi/describe')) return json({ stages: [{ name: 'Build', status: 'SUCCESS' }, { name: 'Test', status: 'FAILED' }, { name: 'Publish', status: 'NOT_EXECUTED' }] });
  if (p.endsWith('testReport/api/json')) return json({ failCount: 1, suites: [{ cases: [{ className: 'com.acme.billing.ReconnectIT', name: 'reconnectsAfterBrokerRestart', status: 'FAILED', errorDetails: 'expected consumer state RUNNING but was RECONNECTING' }] }] });
  if (p.endsWith('logText/progressiveText')) return new Response(LOG, { headers: { 'x-text-size': String(LOG.length) } });
  if (p === 'crumbIssuer/api/json') return json({ crumbRequestField: 'Jenkins-Crumb', crumb: 'x' });
  return null;
}

