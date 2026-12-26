import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { flagRegister } from '../lib/release-flags.mjs';
import { projectKey, sprintDir } from '../lib/project.mjs';

test('a missing archived sprint does not hide other overdue flags', async t => {
  const root = mkdtempSync(join(tmpdir(), 'hq-flag-register-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, sprintDir(1)));
  writeFileSync(join(root, sprintDir(1), projectKey() + '-123-release.md'),
    'HQ flag | legacy.csv | Ana | 2026-01-10 | pending | All tenants migrated | 2026-01-01');
  const result = await flagRegister(root, [2, 1], '2026-01-10');
  assert.deepEqual(result.unreadable, [sprintDir(2)]);
  assert.equal(result.flags[0].due, true);
});
