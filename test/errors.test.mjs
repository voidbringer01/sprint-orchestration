import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createErrors, ERRORS_PORT } from '../lib/errors/index.mjs';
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
