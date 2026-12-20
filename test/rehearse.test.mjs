import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rehearse, checkResolution } from '../scripts/rehearse.mjs';

test('conflict rehearsal isolates dirty originals and requires a fresh test', t => {
  const root = mkdtempSync(join(tmpdir(), 'hq-pair-'));
  const clean = path => t.after(() => rmSync(path, { recursive: true, force: true }));
  clean(root);
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Demo', '-c', 'user.email=test@example.invalid', ...args], { cwd, stdio: 'pipe' });
  function commit(cwd, text) {
    writeFileSync(join(cwd, 'query'), text);
    git(cwd, 'add', 'query');
    git(cwd, 'commit', '-qm', text);
  }
  git(root, 'init', '-q', '-b', 'base');
  commit(root, 'query');
  for (const name of ['sort', 'page']) {
    git(root, 'switch', '-c', name, 'base');
    commit(root, name);
  }
  writeFileSync(join(root, 'query'), 'unsaved');
  const result = rehearse(root, 'sort', 'page');
  clean(result.cwd);
  assert.equal(result.conflicts, 'query');
  assert.equal(result.verified, false);
  assert.throws(() => checkResolution(result.cwd, process.execPath, ['-v']));
  commit(result.cwd, 'sort then page');
  assert.throws(() => checkResolution(result.cwd, process.execPath, ['-e', 'process.exit(1)']));
  assert.equal(checkResolution(result.cwd, process.execPath, ['-e', "require('assert').equal(require('fs').readFileSync('query','utf8'),'sort then page')"]).verified, true);
  assert.equal(readFileSync(join(root, 'query'), 'utf8'), 'unsaved');
});
