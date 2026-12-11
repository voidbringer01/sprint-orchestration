import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from '../lib/http/router.mjs';

const h = () => null;

test('router: exact paths, :params, method must match, no match = null', () => {
  const r = createRouter([
    { method: 'GET', path: '/api/sprint', scope: 'sprint', handler: h },
    { method: 'POST', path: '/api/sprint', handler: h },
    { method: 'GET', path: '/api/repos/:name/branches/:branch', handler: h },
  ]);
  assert.equal(r.match('GET', '/api/sprint').route.scope, 'sprint');
  assert.equal(r.match('POST', '/api/sprint').route.scope, 'none', 'scope defaults to none');
  assert.deepEqual(r.match('GET', '/api/repos/web-app/branches/feature%2FDEMO-1').params, { name: 'web-app', branch: 'feature/DEMO-1' });
  assert.equal(r.match('GET', '/api/sprint/x'), null);
  assert.equal(r.match('GET', '/api/sprintx'), null);
  assert.equal(r.match('DELETE', '/api/sprint'), null);
  assert.deepEqual(r.list().map(x => `${x.method} ${x.path}`), ['GET /api/sprint', 'POST /api/sprint', 'GET /api/repos/:name/branches/:branch']);
});

test('router: dots in paths are literal; bad routes are refused when added', () => {
  const r = createRouter([{ method: 'GET', path: '/api/a.b', handler: h }]);
  assert.equal(r.match('GET', '/api/axb'), null);
  assert.throws(() => r.add([{ method: 'GET', path: '/api/a.b', handler: h }]), /Duplicate route GET \/api\/a\.b/);
  assert.throws(() => r.add([{ method: 'PUT', path: '/x', handler: h }]), /method must be one of/);
  assert.throws(() => r.add([{ method: 'GET', path: 'x', handler: h }]), /must start with \//);
  assert.throws(() => r.add([{ method: 'GET', path: '/x' }]), /has no handler/);
  assert.throws(() => r.add([{ method: 'GET', path: '/x', scope: 'repo', handler: h }]), /scope must be one of/);
});
