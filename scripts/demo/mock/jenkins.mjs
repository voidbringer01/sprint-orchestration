// The demo's fake Jenkins: seed data, the answers HQ's adapter needs, and what writes change.
import { H, now, json } from './common.mjs';

const seedBuilds = () => Object.fromEntries(Object.entries({ // job path -> [number, result | null (running), hours ago]
  'job/orders-service/job/feature%252FDEMO-4094': [31, 'SUCCESS', 20],
  'job/billing-service/job/feature%252FDEMO-4094': [18, 'FAILURE', 19],
  'job/inventory-service/job/feature%252FDEMO-4094': [12, 'SUCCESS', 22],
  'job/notification-service/job/feature%252FDEMO-4094': [9, null, 0.05],
  'job/orders-service/job/bugfix%252FDEMO-4109': [7, 'SUCCESS', 200],
  'job/orders-service/job/develop': [402, 'SUCCESS', 30],
  'job/customer-service/job/feature%252FDEMO-4033': [4, 'SUCCESS', 26],
  'job/customer-service-artifact': [77, 'SUCCESS', 25],
  'job/deploy-test': [1290, 'SUCCESS', 24],
}).map(([job, [number, result, ago]]) => [job, { number, result, at: now - ago * H }]));
const RESULTS = ['SUCCESS', 'FAILURE', 'UNSTABLE', 'ABORTED'];
let BUILDS;
export function reset() { BUILDS = seedBuilds(); }
reset();
export const state = () => ({ builds: BUILDS });

/** Ends a running build: the one of `job` (a job path, e.g. job/deploy-test), else the newest running one. */
export function finish({ job, result = 'SUCCESS' } = {}) {
  if (!RESULTS.includes(result)) throw new Error(`result is one of ${RESULTS.join(', ')}`);
  const running = Object.keys(BUILDS).filter(k => BUILDS[k].result === null).sort((a, b) => BUILDS[b].at - BUILDS[a].at);
  const path = job ? String(job).replace(/^\/+|\/+$/g, '') : running[0];
  if (!running.includes(path)) throw new Error(`No build of ${path ?? 'any job'} is running. Running: ${running.join(', ') || 'none'}.`);
  BUILDS[path].result = result;
  return { job: path, number: BUILDS[path].number, result };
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
  if (p === 'me/api/json') return json({ id: 'sam' });
  let m = /^(.*)\/(build|buildWithParameters)$/.exec(p);
  if (m && init?.method === 'POST') {
    const number = (BUILDS[m[1]]?.number ?? 0) + 1;
    BUILDS[m[1]] = { number, result: null, at: Date.now(), params: Object.fromEntries(url.searchParams) };
    return new Response('', { status: 201, headers: { location: `${site}queue/item/${9000 + number}/` } });
  }
  m = /^(.*)\/lastBuild\/api\/json$/.exec(p);
  if (m) {
    const b = BUILDS[m[1]];
    if (!b) return new Response('', { status: 404 });
    return json({ number: b.number, result: b.result, building: b.result === null, timestamp: b.at, url: `${site}${m[1]}/${b.number}/` });
  }
  m = /^(.*)\/api\/json$/.exec(p);
  if (m && url.searchParams.get('tree')?.startsWith('builds')) {
    const b = BUILDS[m[1]] ?? { number: 20, result: 'SUCCESS', at: now - 30 * H };
    return json({ builds: [0, 1, 2, 3, 4].filter(i => b.number - i > 0).map(i => ({ number: b.number - i, result: i === 0 ? b.result : i === 2 ? 'FAILURE' : 'SUCCESS',
      building: i === 0 && b.result === null, timestamp: b.at - i * 26 * H, url: `${site}${m[1]}/${b.number - i}/` })) });
  }
  if (/wfapi\/describe$/.test(p)) return json({ stages: [{ name: 'Build', status: 'SUCCESS' }, { name: 'Test', status: 'FAILED' }, { name: 'Publish', status: 'NOT_EXECUTED' }] });
  if (/testReport\/api\/json$/.test(p)) return json({ failCount: 1, suites: [{ cases: [{ className: 'com.acme.billing.ReconnectIT', name: 'reconnectsAfterBrokerRestart', status: 'FAILED', errorDetails: 'expected consumer state RUNNING but was RECONNECTING' }] }] });
  if (/logText\/progressiveText$/.test(p)) return new Response(LOG, { headers: { 'x-text-size': String(LOG.length) } });
  if (p === 'crumbIssuer/api/json') return json({ crumbRequestField: 'Jenkins-Crumb', crumb: 'x' });
  return null;
}

