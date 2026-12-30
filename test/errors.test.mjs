import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createErrors, createLogs, ERRORS_PORT, LOGS_PORT } from '../lib/errors/index.mjs';
import routes from '../lib/routes/repos.mjs';
import { withIncident } from '../public/ws/sprint/incidents.js';

const options = { type: 'sentry', organization: 'team', project: 'web', repo: 'client', token: 'test-token' };
const issue = { shortId: 'WEB-1', title: 'No rows', count: '4', firstSeen: '2026-10-12T08:00:00Z', project: { slug: 'web' }, metadata: { email: 'private' } };
const version = 'app@1.0+4';

test('release query sends only an exact version and returns summaries and sprint ticket keys', async () => {
  let calls = 0;
  const errors = createErrors({ ...options, request: async (url, init) => {
    calls++;
    const u = new URL(url);
    assert.equal(u.origin, 'https://sentry.io');
    assert.equal(u.searchParams.get('query'), 'firstRelease:"app@1.0+4"');
    assert.equal(u.searchParams.get('project'), 'web');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, 'Bearer test-token');
    return Response.json([issue, { ...issue, firstRelease: { version: 'wrong' } }, { ...issue, project: { slug: 'other' } }]);
  } });
  assert.ok(ERRORS_PORT.every(name => typeof errors[name] === 'function'));
  const route = routes({ integrations: { errors: () => errors } }).find(r => r.path === '/api/errors/release');
  const result = await route.handler({ q: new URLSearchParams({ version }), sprint: { tickets: [{ key: 'DEMO-1' }] } });
  assert.deepEqual(result.tickets, ['DEMO-1']);
  assert.equal(result.partial, true);
  assert.equal(result.rows.length, 1);
  const [row] = result.rows;
  assert.deepEqual(row, { id: 'WEB-1', repo: 'client', version, count: 4, firstSeen: '2026-10-12T08:00:00.000Z', symptom: 'No rows' });
  const first = withIncident(null, row);
  const next = withIncident(JSON.stringify(first), { ...row, count: 7 });
  assert.equal(next.length, 1);
  assert.equal(next[0].count, 7);
  assert.equal(withIncident(JSON.stringify(next), { ...row, id: 'WEB-2' }).length, 2);
  await assert.rejects(errors.forRelease('latest'), { status: 400 });
  await assert.rejects(errors.forRelease('x" OR is:unresolved'), { status: 400 });
  assert.equal(calls, 1);
});

test('Sentry fails closed for missing credentials, permission failures and malformed replies', async () => {
  assert.equal(createErrors(), null);
  await assert.rejects(createErrors({ ...options, token: '' }).forRelease(version), { status: 409 });
  for (const reply of [new Response('private', { status: 403 }), Response.json({ error: 'private' })]) {
    const result = await createErrors({ ...options, request: async () => reply }).check();
    assert.equal(result.ok, false);
    assert.doesNotMatch(result.text, /private|test-token/);
  }
});

const explore = (uid, type, query) => `https://grafana.example.com/explore?panes=${encodeURIComponent(JSON.stringify({ a: { datasource: uid, queries: [{ refId: 'A', datasource: { uid, type }, ...query }] } }))}`;
const logsLink = explore('os1', 'grafana-opensearch-datasource', { query: 'level:ERROR', timeField: '@timestamp' });
const frame = (...columns) => ({ schema: { fields: columns.map(([name, type, , labels]) => ({ name, type, labels })) }, data: { values: columns.map(c => c[2]) } });
const period = { from: 1_800_000_000_000, to: 1_800_000_600_000 };

test('Grafana: one log search with the token in the header only, fields as set, and the real total', async () => {
  let sent;
  const logs = createLogs({ link: logsLink, token: 'glsa_secret', fields: { service: 'kubernetes.labels.app.keyword' }, request: async (url, init) => {
    sent = { url, init, body: JSON.parse(init.body) };
    return Response.json({ results: { Q0: { frames: [frame(['@timestamp', 'time', [period.to]], ['kubernetes.labels.app', 'string', ['orders']], ['message', 'string', ['Boom']])] }, Q1: { frames: [frame(['Time', 'time', [period.from]], ['Value', 'number', [812]])] } } });
  } });
  assert.ok(LOGS_PORT.every(name => typeof logs[name] === 'function'));
  assert.deepEqual(await logs.recent(period), { rows: [{ at: new Date(period.to).toISOString(), service: 'orders', version: '', message: 'Boom', stack: '' }], total: 812, columns: ['@timestamp', 'kubernetes.labels.app', 'message'] });
  assert.equal(sent.url, 'https://grafana.example.com/api/ds/query');
  assert.equal(sent.init.headers.authorization, 'Bearer glsa_secret');
  assert.equal(sent.init.redirect, 'error');
  assert.ok(!sent.init.body.includes('glsa_secret'));
  assert.deepEqual([sent.body.queries[0].query, sent.body.queries[0].datasource.uid, sent.body.queries[0].metrics[0].settings.size], ['level:ERROR', 'os1', '500']);
});

test('Grafana: counts come in batches, and text from a log line cannot leave its quotes', async () => {
  const sizes = [], queries = [];
  const logs = createLogs({ link: logsLink, token: 't', request: async (_, init) => {
    const body = JSON.parse(init.body);
    sizes.push(body.queries.length);
    queries.push(...body.queries.map(q => q.query));
    return Response.json({ results: Object.fromEntries(body.queries.map(q => [q.refId, { frames: [frame(['Time', 'time', [1]], ['Value', 'number', [queries.length]])] }])) });
  } });
  const errors = Array.from({ length: 45 }, () => ({ service: 'orders', phrases: ['say "hi" OR *'] }));
  assert.equal((await logs.counts(errors, period)).length, 45);
  assert.deepEqual(sizes, [20, 20, 5]);
  assert.equal(queries[0], String.raw`(level:ERROR) AND service.name:"orders" AND message:"say \"hi\" OR *"`);
  await logs.counts([{ service: 'orders', all: true }], period);
  assert.equal(queries.at(-1), 'service.name:"orders"');
});

test('Grafana: what went wrong is said without the token or the answer', async () => {
  const says = async (answer, over) => {
    const logs = createLogs({ link: logsLink, token: 'glsa_secret', request: async () => answer(), ...over });
    const { ok, text } = await logs.check();
    assert.equal(ok, false);
    assert.ok(!/glsa_secret|leak/.test(text), text);
    return text;
  };
  assert.match(await says(() => Response.json({ message: 'leak' }, { status: 403 })), /rejected the token/);
  assert.match(await says(() => Response.json({ results: { Q0: { error: 'leak' } } }, { status: 400 })), /could not run the query/);
  assert.match(await says(() => new Response('<html>leak')), /did not answer with JSON/);
  assert.match(await says(() => { throw new TypeError('leak glsa_secret', { cause: { code: 'ECONNREFUSED' } }); }), /did not answer \(ECONNREFUSED\)/);
  assert.match(await says(null, { link: explore('p', 'prometheus', { expr: 'up' }) }), /reads logs from OpenSearch/);
  assert.match(await says(null, { metrics: explore('p', 'prometheus', {}).replace('grafana.', 'other.') }), /same Grafana/);
  assert.match(await says(null, { fields: { service: 'a"b' } }), /field name/);
  assert.equal(createLogs({ link: logsLink }).configured(), false);
});

test('Grafana: only active alerts, and restarts with their reason', async () => {
  const logs = createLogs({ link: logsLink, metrics: explore('prom', 'prometheus', { expr: 'up' }), token: 't', request: async (url, init) => {
    if (url.includes('alertmanager')) return Response.json([{ fingerprint: 'abc', status: { state: 'active' }, startsAt: 'x', labels: { alertname: 'Down', service: 'orders' } }, { fingerprint: 'def', status: { state: 'suppressed' } }, { fingerprint: '../x', status: { state: 'active' } }]);
    assert.ok(JSON.parse(init.body).queries[0].expr.includes('pod=~"orders(-.*)?"'));
    return Response.json({ results: { Q0: { frames: [frame(['Time', 'time', [1]], ['Value', 'number', [2.7], { pod: 'orders-1' }])] }, Q1: { frames: [frame(['Time', 'time', [1]], ['Value', 'number', [1], { pod: 'orders-1', reason: 'OOMKilled' }])] } } });
  } });
  assert.deepEqual((await logs.alerts()).map(a => [a.id, a.service, a.title]), [['abc', 'orders', 'Down']]);
  assert.deepEqual(await logs.restarts('orders'), [{ pod: 'orders-1', restarts: 3, reason: 'OOMKilled' }]);
  assert.equal(await createLogs({ link: logsLink, token: 't' }).restarts('orders'), null);
});
