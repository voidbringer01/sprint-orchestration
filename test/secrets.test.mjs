import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSecrets } from '../lib/secrets.mjs';
import { isOn, parseField, showField, FEATURE_IDS } from '../public/shell/features.js';

const fakeDpapi = { protect: async b => Buffer.from(b.toString('base64').split('').reverse().join('')), unprotect: async b => Buffer.from(b.toString().split('').reverse().join(''), 'base64') };

test('tokens: saved encrypted, status shows only where they come from, environment tokens move in and are removed there', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-secrets-'));
  try {
    const envVars = { BITBUCKET_TOKEN: 'bb-from-env', GITHUB_TOKEN: 'gh-of-other-tools' }, removed = [];
    const env = { read: n => envVars[n] ?? null, remove: n => { removed.push(n); delete envVars[n]; } };
    const s = createSecrets({ path: join(dir, 'secrets.bin'), ...fakeDpapi, env });
    assert.deepEqual(await s.status(), { BITBUCKET_TOKEN: 'environment', GITHUB_TOKEN: null, JENKINS_TOKEN: null, TRACKER_TOKEN: null, WIKI_TOKEN: null }, 'GITHUB_TOKEN in the environment is not HQ\'s');
    await s.set('JENKINS_TOKEN', 'jt-123');
    assert.doesNotMatch(readFileSync(join(dir, 'secrets.bin'), 'utf8'), /jt-123/, 'never plain text on disk');
    assert.deepEqual(await s.importFromEnvironment(), ['BITBUCKET_TOKEN']);
    assert.deepEqual(removed, ['BITBUCKET_TOKEN'], 'GITHUB_TOKEN stays in the environment');
    const again = createSecrets({ path: join(dir, 'secrets.bin'), ...fakeDpapi, env });
    assert.equal(await again.get('BITBUCKET_TOKEN'), 'bb-from-env');
    assert.deepEqual(await again.status(), { BITBUCKET_TOKEN: 'file', GITHUB_TOKEN: null, JENKINS_TOKEN: 'file', TRACKER_TOKEN: null, WIKI_TOKEN: null });
    await again.set('JENKINS_TOKEN', '');
    assert.equal(await again.get('JENKINS_TOKEN'), null, 'empty removes a token');
    await assert.rejects(again.set('PASSWORD', 'x'), /Unknown token/);
    await assert.rejects(again.set('JENKINS_TOKEN', 'a b'), /one line without spaces/);
    mkdirSync(join(dir, 'repo', '.git'), { recursive: true });
    await assert.rejects(createSecrets({ path: join(dir, 'repo', 'secrets.bin'), ...fakeDpapi, env }).set('JENKINS_TOKEN', 'x'), /inside the git repository/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('features: needs, field parsing both ways', () => {
  assert.equal(isOn({ features: { notes: false } }, 'vault'), false, 'the Vault needs Notes');
  assert.equal(isOn({ features: {} }, 'jenkins'), true);
  assert.equal(isOn({ features: { jenkins: false } }, 'jenkins'), false);
  assert.equal(isOn({ features: {} }, 'github'), false, 'GitHub replaces Bitbucket, so it starts off');
  assert.equal(isOn({ features: { github: true } }, 'github'), true);
  assert.ok(FEATURE_IDS.includes('gitfetch') && FEATURE_IDS.every(id => /^[a-z]+$/.test(id)));
  assert.deepEqual(parseField('pairs', 'dev=sandbox, qa=sandbox'), { dev: 'sandbox', qa: 'sandbox' });
  assert.deepEqual(parseField('list', 'ns-test, ns-stage'), ['ns-test', 'ns-stage']);
  assert.equal(parseField('number', '30'), 30);
  assert.equal(parseField('text', '  '), null);
  assert.throws(() => parseField('pairs', 'dev'), /key=value/);
  assert.throws(() => parseField('number', '-1'), /0 or more/);
  assert.equal(showField('pairs', { dev: 'sandbox' }), 'dev=sandbox');
});
