// The review screen's comparisons (lib/services/review.mjs) on real temporary repositories.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createReviews } from '../lib/services/review.mjs';

const httpError = (status, msg) => Object.assign(new Error(msg), { status });
const numbered = (n, change = {}) => Array.from({ length: n }, (_, i) => change[i + 1] ?? `line ${i + 1}`).join('\n') + '\n';

/** A repo with origin/main, and the ticket's branch in a linked worktree whose folder has a space in its name. */
function setup(t) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'hq review ')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const main = join(root, 'repo'), work = join(root, 'work tree');
  mkdirSync(main);
  const run = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=HQ', '-c', 'user.email=hq@example.com', '-c', 'core.autocrlf=false', ...args], { cwd, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const git = (...args) => run(work, ...args);
  const put = (path, text) => { mkdirSync(join(work, path, '..'), { recursive: true }); writeFileSync(join(work, path), text); };
  const commit = subject => { git('add', '-A'); git('commit', '-qm', subject); };
  run(main, 'init', '-q', '-b', 'main');
  writeFileSync(join(main, 'app.js'), numbered(40));
  writeFileSync(join(main, 'gone.txt'), 'bye\n');
  writeFileSync(join(main, 'old name.txt'), 'a\nb\nc\nd\ne\n');
  writeFileSync(join(main, '.gitignore'), 'secret.env\n');
  run(main, 'add', '-A');
  run(main, 'commit', '-qm', 'Start');
  run(main, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  run(main, 'worktree', 'add', '-q', '-b', 'feature/DEMO-1', work);
  const repo = { name: 'api', path: main, scan: { path: main }, state: { branch: 'feature/DEMO-1', ref: 'feature/DEMO-1', baseRef: 'origin/main', worktree: work } };
  const reviews = createReviews({ ticketRepos: async () => [repo], httpError });
  const ticket = { key: 'DEMO-1' };
  return { root, main, work, git, put, commit, repo, reviews,
    list: (scope = 'all') => reviews.list(ticket, { repo: 0, scope }), file: (path, scope = 'all') => reviews.file(ticket, { repo: 0, scope, path }) };
}
const names = r => r.files.map(f => `${f.status} ${f.path}`).sort();

test('the list has committed, uncommitted and new files, each with its counts', async t => {
  const { git, put, commit, list, file } = setup(t);
  put('app.js', numbered(40, { 3: 'three' }));
  commit('DEMO-1 Change line 3');
  put('app.js', numbered(40, { 3: 'three', 30: 'thirty' }));
  put('src/größe [x].js', 'export {};\n');
  rmSync(join(git('rev-parse', '--show-toplevel'), 'gone.txt'));
  git('mv', 'old name.txt', 'new name.txt');
  const all = await list();
  assert.deepEqual(names(all), ['added src/größe [x].js', 'modified app.js', 'removed gone.txt', 'renamed new name.txt'].sort());
  const app = all.files.find(f => f.path === 'app.js');
  assert.deepEqual([app.add, app.del, app.local], [2, 2, true]);
  assert.equal(all.files.find(f => f.path === 'new name.txt').oldPath, 'old name.txt');
  assert.deepEqual(all.log.map(l => l.split('\t')[2]), ['DEMO-1 Change line 3']);
  const added = await file('src/größe [x].js');
  assert.deepEqual(added.file.lines.filter(l => l.kind === 'add').map(l => l.text), ['export {};'], 'a new file shows its content');

  const local = await list('local');
  assert.deepEqual([local.files.find(f => f.path === 'app.js').add, local.files.length], [1, 4], 'only what is not committed');
  assert.equal((await file('app.js', 'local')).file.lines.filter(l => l.kind === 'add')[0].text, 'thirty');
});

test('one file comes whole, so its unchanged lines can be opened', async t => {
  const { put, file } = setup(t);
  put('app.js', numbered(40, { 20: 'twenty' }));
  const { file: f, whole } = await file('app.js');
  assert.equal(whole, true);
  assert.deepEqual([f.lines.filter(l => l.kind === 'ctx').length, f.lines.filter(l => l.kind === 'hunk').length], [39, 1]);
  assert.equal(f.blob.length, 40);
  put('app.js', numbered(9000, { 20: 'twenty' }));
  assert.deepEqual([(await file('app.js')).whole, (await file('app.js')).file.hidden > 0], [false, true], 'too many lines to show');
});

test('looking changes nothing in the repository and leaves no snapshot behind', async t => {
  const { root, git, put, work, main, list, file } = setup(t);
  const { TEMP, TMP } = process.env, temp = join(root, 'temp');
  mkdirSync(temp);
  Object.assign(process.env, { TEMP: temp, TMP: temp }); // a folder no other test writes to
  t.after(() => Object.assign(process.env, { TEMP, TMP }));
  put('app.js', numbered(40, { 5: 'five' }));
  put('staged.js', 'staged\n');
  git('add', 'staged.js');
  put('new.js', 'new\n');
  const index = () => readFileSync(git('rev-parse', '--path-format=absolute', '--git-path', 'index')).toString('base64');
  const look = () => [index(), execFileSync('git', ['count-objects'], { cwd: main, encoding: 'utf8' }), readdirSync(work).join()];
  const before = look();
  assert.equal((await list()).files.length, 3);
  await file('new.js');
  assert.deepEqual(look(), before);
  assert.deepEqual(readdirSync(temp), []);
});

test('ignored files stay out, and a big new file is named instead of read', async t => {
  const { put, git, list, work } = setup(t);
  put('secret.env', 'TOKEN=1\n');
  put('dump [1].bin', Buffer.alloc(2 << 20));
  put('small.js', 'x\n');
  mkdirSync(join(work, 'nested'));
  execFileSync('git', ['init', '-q'], { cwd: join(work, 'nested') });
  const { files, left } = await list();
  assert.deepEqual(files.map(f => f.path), ['small.js']);
  assert.deepEqual(left.sort(), ['dump [1].bin', 'nested/']);
  git('add', 'dump [1].bin');
  assert.ok((await list()).files.find(f => f.path === 'dump [1].bin').binary, 'once it is staged it is part of the change');
});

test('a branch without a worktree shows its commits', async t => {
  const { put, commit, repo, list, file, work } = setup(t);
  put('app.js', numbered(40, { 7: 'seven' }));
  commit('DEMO-1 Seven');
  put('later.js', 'not committed\n');
  repo.state.worktree = null;
  assert.deepEqual(names(await list()), ['modified app.js']);
  assert.equal((await file('app.js')).file.add, 1);
  await assert.rejects(list('local'), { status: 409 });
  repo.state.worktree = join(work, 'missing');
  assert.deepEqual(names(await list()), ['modified app.js'], 'the folder is gone');
});

test('only a file of the change can be asked for', async t => {
  const { put, list, file, reviews, repo } = setup(t);
  put('app.js', numbered(40, { 7: 'seven' }));
  for (const path of ['.gitignore', '../repo/app.js', ':(glob)**', '', undefined]) await assert.rejects(file(path), { status: 404 });
  await assert.rejects(list('nonsense'), { status: 400 });
  await assert.rejects(reviews.list({ key: 'DEMO-1' }, { repo: 5, scope: 'all' }), { status: 400 });
  repo.state = { stage: 'planned' };
  await assert.rejects(list(), { status: 409 });
});

test('files that need no close look are sorted out by rule', async t => {
  const { put, commit, git, list, work } = setup(t);
  put('Mapper.java', 'class Mapper {\n    int a;\n}\n');
  put('config.yml', 'a:\n    b: 1\n');
  put('words.java', 'String s = "a b";\n');
  commit('Base files');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  put('Mapper.java', 'class Mapper {\n  int a;\n}\n');
  put('config.yml', 'a:\n  b: 1\n');
  put('words.java', 'String s = "ab";\n');
  put('package-lock.json', '{}\n');
  put('src/app.test.js', 'test();\n');
  git('mv', 'old name.txt', 'moved.txt');
  appendFileSync(join(work, 'app.js'), 'end\n');
  const { files } = await list();
  assert.deepEqual(files.map(f => [f.group, f.skim, f.path]), [
    [0, null, 'app.js'], [0, null, 'words.java'], [1, null, 'config.yml'], [1, null, 'src/app.test.js'],
    [2, 'indent', 'Mapper.java'], [2, 'renamed', 'moved.txt'], [2, 'generated', 'package-lock.json']]);
});
