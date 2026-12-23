import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('the doctor names every missing tool and fails', () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/doctor.mjs', import.meta.url))],
    { env: { PATH: '', SystemRoot: process.env.SystemRoot }, encoding: 'utf8' });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  for (const name of ['Git', 'PowerShell 7+']) assert.match(r.stdout, new RegExp(`^FAIL  ${name.replace('+', '\\+')} - `, 'm'));
  assert.match(r.stdout, /^OK {4}Node\.js/m);
});
