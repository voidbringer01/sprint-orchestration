// The review screen's comparisons (lib/services/review.mjs) on real temporary repositories.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createReviews } from '../lib/services/review.mjs';
import { requirementsOf, withRequirements } from '../lib/requirements.mjs';

const httpError = (status, msg) => Object.assign(new Error(msg), { status });
const numbered = (n, change = {}) => Array.from({ length: n }, (_, i) => change[i + 1] ?? `line ${i + 1}`).join('\n') + '\n';

/** A repo with origin/main, and the ticket's branch in a linked worktree whose folder has a space in its name. */
function setup(t, on = true, runs = []) {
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
  const reviews = createReviews({ dir: join(root, 'local-reviews'), on: () => on, ticketRepos: async () => [repo], runsOf: () => runs, httpError });
  const ticket = { key: 'DEMO-1' };
  return { ticket, kept: join(root, 'local-reviews'), root, main, work, git, put, commit, repo, reviews,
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
  assert.deepEqual(all.log.map(c => c.subject), ['DEMO-1 Change line 3']);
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

const line = (n, code, more = {}) => ({ repo: 0, action: 'add', path: 'app.js', side: 'new', line: n, end: n, code, body: 'Rename this', ...more });
const notesOf = async x => Object.fromEntries((await x.list()).notes.map(n => [n.body, n]));

test('a read mark belongs to the content: it survives a commit and an edit that is undone', async t => {
  const x = setup(t), state = async () => (await x.list()).files.find(f => f.path === 'app.js').read;
  x.put('app.js', numbered(40, { 3: 'three' }));
  x.put('b.js', 'b\n');
  const { blob } = (await x.list()).files.find(f => f.path === 'app.js');
  assert.equal(await state(), 'no');
  assert.deepEqual(await x.reviews.read(x.ticket, { repo: 0, path: 'app.js', blob, read: true }), { round: null });
  assert.equal(await state(), 'yes');
  x.commit('Three');
  assert.equal(await state(), 'yes', 'a commit changes no line');
  x.put('app.js', numbered(40, { 3: 'drei' }));
  assert.equal(await state(), 'again');
  x.put('app.js', numbered(40, { 3: 'three' }));
  assert.equal(await state(), 'yes');
  await x.reviews.read(x.ticket, { repo: 0, path: 'app.js', blob, read: false });
  assert.equal(await state(), 'no');
});

test('reading the last file ends the review, and later only what changed since then is new', async t => {
  const x = setup(t), read = (f, last) => x.reviews.read(x.ticket, { repo: 0, path: f.path, blob: f.blob, read: true, last });
  x.put('app.js', numbered(40, { 3: 'three' }));
  x.put('b.js', 'b\n');
  const { files: [a, b], tree } = await x.list('auto');
  await assert.rejects(x.list('new'), { status: 409 });
  assert.deepEqual(await read(a, tree), { round: null }, 'one file is not read');
  assert.ok((await read(b, tree)).round.at);
  assert.equal((await x.list('auto')).scope, 'all', 'nothing new yet');
  x.put('b.js', 'b\nc\n');
  const now = await x.list('auto');
  assert.deepEqual([now.scope, names(now), now.round.files], ['new', ['modified b.js'], 1]);
  assert.deepEqual((await x.file('b.js', 'new')).file.lines.filter(l => l.kind === 'add').map(l => l.text), ['c'], 'compared with a file Git never had');
  x.git('gc', '-q', '--prune=now');
  assert.deepEqual(names(await x.list('new')), ['modified b.js'], 'the kept version is not in the user\'s repo');
  rmSync(join(x.kept, 'DEMO-1'), { recursive: true });
  const gone = await x.list('auto');
  assert.deepEqual([gone.scope, gone.round.gone], ['all', true]);
});

test('notes: checked, kept per repo, changed and removed; a file that does not read is not overwritten', async t => {
  const x = setup(t), send = b => x.reviews.note(x.ticket, { repo: 0, ...b });
  x.put('app.js', numbered(40, { 3: 'three' }));
  const { note } = await send(line(3, 'three', { body: '  "quoted" 100%\nsecond line ' }));
  assert.equal(note.body, '"quoted" 100%\nsecond line');
  for (const bad of [{ body: ' ' }, { body: 'x'.repeat(1001) }, { side: 'left' }, { line: 0 }, { line: '3' }, { path: '' }]) await assert.rejects(send(line(3, 'three', bad)), { status: 400 });
  assert.equal((await send({ action: 'edit', id: note.id, body: 'Shorter' })).note.body, 'Shorter');
  assert.deepEqual(x.reviews.notes('DEMO-1', 'api').map(n => [n.repo, n.path, n.line, n.body]), [['api', 'app.js', 3, 'Shorter']]);
  await send({ action: 'remove', id: note.id });
  await assert.rejects(send({ action: 'edit', id: note.id, body: 'x' }), { status: 409 });
  writeFileSync(join(x.kept, 'DEMO-1.json'), '{ broken');
  await assert.rejects(send(line(3, 'three')), { status: 409 });
  assert.match((await x.list()).broken, /local-reviews\/DEMO-1\.json/, 'the change itself still shows');
  assert.equal(readFileSync(join(x.kept, 'DEMO-1.json'), 'utf8'), '{ broken');
});

test('a sent note says whether its lines changed since, and only a version that was on the screen is sent', async t => {
  const x = setup(t);
  x.put('app.js', numbered(40, { 3: 'three', 20: 'twenty' }));
  x.put('gone soon.js', 'soon\n');
  for (const [n, body, more] of [[3, 'here'], [12, 'moved'], [20, 'near'], [1, 'deleted', { path: 'gone soon.js', code: 'soon' }], [3, 'old side', { side: 'old', code: 'line 3' }]])
    await x.reviews.note(x.ticket, line(n, numbered(40, { 3: 'three', 20: 'twenty' }).split('\n')[n - 1], { body, ...more }));
  const { tree } = await x.list();
  const dropped = await x.reviews.hold(x.ticket, { repo: 0, tree });
  dropped.drop();
  assert.ok((await x.list()).notes.every(n => n.state === 'draft'), 'a start that failed sends nothing');
  assert.equal((await x.list()).round, null);
  (await x.reviews.hold(x.ticket, { repo: 0, tree })).use();
  assert.ok((await x.list()).notes.every(n => n.state === 'sent' && n.change === 'none'));

  x.put('app.js', numbered(40, { 3: 'drei\nvier', 20: 'twenty', 23: 'near it' }));
  rmSync(join(x.work, 'gone soon.js'));
  let now = await notesOf(x);
  assert.deepEqual(Object.values(now).map(n => [n.body, n.change, n.line]), [['here', 'here', 3], ['moved', 'none', 13], ['near', 'near', 21], ['deleted', 'here', 1], ['old side', 'here', 3]]);
  (await x.reviews.hold(x.ticket, { repo: 0, tree })).use(); // a start tried again sends nothing twice

  await x.reviews.note(x.ticket, { repo: 0, action: 'again', id: now.here.id, ...line(3, 'drei\nvier', { action: 'again', end: 4 }) });
  await assert.rejects(x.reviews.hold(x.ticket, { repo: 0, tree }), { status: 409 }, 'the files changed after the notes');
  (await x.reviews.hold(x.ticket, { repo: 0, tree: (await x.list()).tree })).use();
  now = await notesOf(x);
  assert.deepEqual([now.here.change, now.moved.line, now.near.change], ['none', 13, 'near'], 'a second round starts from now and keeps what the first one found');
  const { near } = now['old side'];
  x.put('app.js', `top\n${readFileSync(join(x.work, 'app.js'), 'utf8')}`);
  now = await notesOf(x);
  assert.deepEqual([now['old side'].line, now['old side'].near, now.moved.line], [3, near + 1, 14], 'a note on a removed line keeps its old number');
  assert.deepEqual(x.reviews.notes('DEMO-1').map(n => n.body), ['here'], 'an agent asking later gets the notes sent last');
  await x.reviews.note(x.ticket, line(5, 'line 5', { body: 'later' }));
  assert.deepEqual([x.reviews.notes('DEMO-1'), x.reviews.notes('DEMO-1', 'api'), x.reviews.notes('DEMO-1', 'web')].map(l => l.map(n => n.body)), [['here'], ['later'], []]);
  x.reviews.forget('DEMO-1', 'api');
  assert.deepEqual([(await x.list()).notes, x.reviews.kept('DEMO-1', 'api')], [[], false]);
});

test('without the switch the screen only reads', async t => {
  const x = setup(t, false);
  x.put('app.js', numbered(40, { 3: 'three' }));
  const now = await x.list('auto');
  assert.deepEqual([now.scope, 'notes' in now, 'read' in now.files[0], x.reviews.notes('DEMO-1')], ['all', false, false, null]);
  await assert.rejects(x.reviews.note(x.ticket, line(3, 'three')), { status: 409 });
});

const finding = (line, issue, more = {}) => ({ file: 'app.js', line, code: `line ${line}`, severity: 'minor', category: 'bug', issue, suggested_fix: '', ...more });
const reviewRun = (id, findings, more = {}) => ({ id, kind: 'review', ok: true, repo: 'api', branch: 'feature/DEMO-1', finishedAt: '2026-01-05T10:00:00Z', review: { summary: 'Two', findings }, ...more });

test('the findings of the newest agent review of the branch: a dismissed one stays away until the next review, a note takes its place', async t => {
  const runs = [reviewRun('r2', [finding(5, 'a'), finding(9, 'b'), finding(null, 'c')]), reviewRun('r1', [finding(1, 'old')])];
  const x = setup(t, true, runs), open = async () => (await x.list()).review.findings.map(f => f.issue);
  x.put('app.js', numbered(40, { 3: 'three' }));
  runs.unshift(reviewRun('web', [], { repo: 'web' }), reviewRun('other', [], { branch: 'feature/DEMO-2' }), reviewRun('failed', [], { ok: false }), reviewRun('prose', [], { review: null }), reviewRun('t', [], { kind: 'triage' }));
  assert.deepEqual(await open(), ['a', 'b', 'c']);
  await x.reviews.dismiss(x.ticket, { repo: 0, finding: 'r2:0' });
  assert.deepEqual([await open(), (await x.list()).review.total], [['b', 'c'], 3]);
  const take = async () => (await x.reviews.note(x.ticket, line(9, 'line 9', { finding: 'r2:1', body: 'b' }))).note;
  const drop = id => x.reviews.note(x.ticket, { repo: 0, action: 'remove', id });
  const draft = await take();
  assert.deepEqual(await open(), ['c']);
  await drop(draft.id);
  assert.deepEqual(await open(), ['b', 'c'], 'a note that was never sent settles nothing');
  const { id } = await take();
  (await x.reviews.hold(x.ticket, { repo: 0, tree: (await x.list()).tree })).use();
  await drop(id);
  assert.deepEqual(await open(), ['c'], 'resolving the note settles the finding');
  runs.unshift(reviewRun('r3', [finding(5, 'a')]));
  assert.deepEqual(await open(), ['a'], 'a new review counts again');
  await x.reviews.dismiss(x.ticket, { repo: 0, finding: 'r3:0' });
  assert.deepEqual(JSON.parse(readFileSync(join(x.kept, 'DEMO-1.json'), 'utf8')).repos.api.dismissed, ['r3:0'], 'ids of older reviews are not kept');
  await assert.rejects(x.reviews.dismiss(x.ticket, { repo: 0 }), { status: 400 });
});

test('a security review shows next to the agent review: each keeps what was dismissed in the other', async t => {
  const runs = [], x = setup(t, true, runs), now = async () => { const d = await x.list(); return [d.security, d.review?.findings.map(f => f.issue)]; };
  x.put('app.js', numbered(40, { 3: 'three' }));
  const security = (id, findings, more) => reviewRun(id, findings, { kind: 'security', commit: x.git('rev-parse', 'HEAD').trim(), ...more });
  assert.deepEqual(await now(), [undefined, undefined]);
  runs.unshift(security('s1', [finding(5, 'way in'), finding(9, 'other way')]));
  assert.deepEqual(await now(), ['now', ['way in', 'other way']], 'also alone');
  await x.reviews.dismiss(x.ticket, { repo: 0, finding: 's1:0' });
  runs.unshift(reviewRun('r1', [finding(1, 'bug')]));
  assert.deepEqual(await now(), ['now', ['other way', 'bug']]);
  await x.reviews.dismiss(x.ticket, { repo: 0, finding: 'r1:0' });
  assert.deepEqual([await now(), (await x.list()).review.total], [['now', ['other way']], 3]);
  x.commit('DEMO-1 Three');
  assert.equal((await now())[0], 'older');
});

test('the requirements of the newest agent review: out of date after a commit, and gone in a review that was not asked', async t => {
  const md = '## Acceptance criteria\n- Export CSV\n', runs = [], x = setup(t, true, runs), requirements = async () => (await x.list()).review.requirements;
  x.put('app.js', numbered(40, { 3: 'three' }));
  Object.assign(x.ticket, { md });
  const run = reviewRun('r1', [], { commit: x.git('rev-parse', 'HEAD').trim() });
  runs.push({ ...run, review: withRequirements(run.review, { requirements: [{ n: 1, status: 'met', file: 'app.js', line: 3 }] }, requirementsOf({ md })) });
  assert.deepEqual([(await requirements()).stale, (await requirements()).rows[0].status], [null, 'met']);
  x.commit('DEMO-1 Three');
  assert.equal((await requirements()).stale, 'commit');
  runs.unshift(reviewRun('r2', []));
  assert.equal(await requirements(), undefined);
});

test('each commit has the files it changed', async t => {
  const x = setup(t);
  x.put('app.js', numbered(40, { 3: 'three' }));
  x.put('größe [x].js', 'x\n');
  x.commit('DEMO-1 Two\tfiles');
  x.git('commit', '-q', '--allow-empty', '-m', 'Nothing');
  assert.deepEqual((await x.list()).log.map(c => [c.subject, c.files]), [['Nothing', []], ['DEMO-1 Two\tfiles', ['app.js', 'größe [x].js']]]);
});
