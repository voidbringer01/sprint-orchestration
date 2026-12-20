import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareBuilds } from '../scripts/export-replay.mjs';

const services = [
  'module.exports = q => ({ ids: q.orders.filter(r => r.status === q.filter).map(r => r.id), legacy: true })',
  'module.exports = q => ({ ids: q.orders.filter(r => r.status === q.filter).slice(0, q.pageSize).map(r => r.id) })',
];
const clients = ['module.exports = response => response.legacy === true', 'module.exports = response => Array.isArray(response.ids)'];

function check(result) {
  assert.deepEqual(result.difference.missing, ['4']);
  assert.deepEqual(result.clientsByService.map(r => r.checks), [['pass', 'fail'], ['pass', 'pass']]);
}

test('two supported clients receive isolated copies of both responses', () => {
  const fake = (source, data) => {
    if (services.includes(source)) {
      assert.equal(data.orders.pop().id, 4);
      return { ids: source === services[0] ? [1, 3, 4] : [1, 3] };
    }
    return source === clients[1] || data.ids.includes(4);
  };
  check(compareBuilds(services, clients, fake));
  assert.throws(() => compareBuilds(services, clients.slice(1), fake));
});

if (process.env.HQ_DOCKER_REPLAY === '1') test('disposable containers detect a lost paid order and a broken legacy client', () => {
  check(compareBuilds(services, clients));
});
