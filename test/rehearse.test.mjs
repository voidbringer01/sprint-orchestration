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

test('a clean combination can break the approved ordering and pagination fixture', t => {
  const root = mkdtempSync(join(tmpdir(), 'hq-combined-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Demo', '-c', 'user.email=test@example.invalid', ...args], { cwd, stdio: 'pipe' });
  git(root, 'init', '-q', '-b', 'base');
  writeFileSync(join(root, 'rows.cjs'), "module.exports = require('./order.cjs')(require('./page.cjs')([3,1,2]))");
  for (const name of ['page', 'order']) writeFileSync(join(root, name + '.cjs'), 'module.exports = rows => rows');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'base');
  for (const [name, op, expected] of [['page', '.slice(0,2)', [3, 1]], ['order', '.sort()', [1, 2, 3]]]) {
    git(root, 'switch', '-c', name, 'base');
    writeFileSync(join(root, name + '.cjs'), 'module.exports = rows => rows' + op);
    git(root, 'commit', '-qam', name);
    assert.equal(execFileSync(process.execPath, ['-p', "JSON.stringify(require('./rows.cjs'))"], { cwd: root }).toString().trim(), JSON.stringify(expected));
  }
  const { cwd, conflicts, verified } = rehearse(root, 'page', 'order');
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  assert.equal(conflicts, '');
  assert.equal(verified, false);
  git(cwd, 'commit', '-qm', 'combined');
  assert.throws(() => checkResolution(cwd, process.execPath, ['-e', "if(String(require('./rows.cjs')) !== '1,2')process.exit(1)"]));
});

test('conflict suggestions combine only independent JSON properties and preserve deletions', async () => {
  const { mergeObject } = await import('../scripts/rehearse.mjs');
  const base = { order: 'name', limit: 10, obsolete: true };
  const api = { order: 'id', limit: 10 };
  assert.deepEqual({ ...mergeObject(base, api, { ...base, limit: 20 }) }, { order: 'id', limit: 20 });
  assert.equal(mergeObject(base, api, { ...base, order: 'date' }), null);
});
