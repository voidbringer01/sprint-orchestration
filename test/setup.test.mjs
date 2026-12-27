import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

test('tests do not see the HQ settings of this computer, only the switch for the Docker replay', () => {
  const out = execFileSync(process.execPath, ['--import', new URL('setup.mjs', import.meta.url).href, '-p', 'JSON.stringify(process.env)'],
    { env: { ...process.env, HQ_WORKSPACE: 'D:/real', HQ_PROJECT_KEY: 'REAL', HQ_DOCKER_REPLAY: '1' } });
  const seen = Object.entries(JSON.parse(out)).filter(([name]) => name.startsWith('HQ_'));
  assert.deepEqual(Object.fromEntries(seen), { HQ_PROJECT_KEY: 'DEMO', HQ_DOCKER_REPLAY: '1' });
});
