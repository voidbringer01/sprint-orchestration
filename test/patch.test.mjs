import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillLines, fitLines, groupOf, indentOnly, parsePatch, parseRaw, placeThreads } from '../lib/patch.mjs';

const PATCH = String.raw`diff --git a/db/clean.sql b/db/clean.sql
index 111..222 100644
--- a/db/clean.sql
+++ b/db/clean.sql
@@ -3,4 +3,4 @@ begin;
 select 1;
--- drop the old index
-drop index a;
+++ counter
+drop index b;
 commit;
@@ -20 +20,2 @@
-last
\ No newline at end of file
+last
+one more
\ No newline at end of file
diff --git a/src/new file.js b/src/new file.js
new file mode 100644
--- /dev/null
+++ b/src/new file.js
@@ -0,0 +1 @@
+export {};
diff --git a/old.js b/old.js
deleted file mode 100644
--- a/old.js
+++ /dev/null
@@ -1 +0,0 @@
-gone
diff --git a/lib/a.js b/lib/b.js
similarity index 100%
rename from lib/a.js
rename to lib/b.js
diff --git a/src/long/a.js b/c.js
similarity index 100%
copy from src/long/a.js
copy to c.js
diff --git a/logo.png b/logo.png
index 111..222 100644
Binary files a/logo.png and b/logo.png differ
diff --git "a/gr\303\266\303\237e \"x\".md" "b/gr\303\266\303\237e \"x\".md"
--- "a/gr\303\266\303\237e \"x\".md"
+++ "b/gr\303\266\303\237e \"x\".md"
@@ -1 +1 @@
-a
+b
diff --git a/run me.sh b/run me.sh
old mode 100644
new mode 100755
`;

test('parsePatch: names, states and counts of every kind of file', () => {
  assert.deepEqual(parsePatch(PATCH).map(f => [f.path, f.oldPath, f.status, f.binary, f.add, f.del]), [
    ['db/clean.sql', 'db/clean.sql', 'modified', false, 4, 3],
    ['src/new file.js', 'src/new file.js', 'added', false, 1, 0],
    ['old.js', 'old.js', 'removed', false, 0, 1],
    ['lib/b.js', 'lib/a.js', 'renamed', false, 0, 0],
    ['c.js', 'src/long/a.js', 'copied', false, 0, 0],
    ['logo.png', 'logo.png', 'modified', true, 0, 0],
    ['größe "x".md', 'größe "x".md', 'modified', false, 1, 1],
    ['run me.sh', 'run me.sh', 'modified', false, 0, 0]]);
  assert.deepEqual(parsePatch(''), []);
});

test('parsePatch: line numbers of both files; changed lines that look like file headers are lines', () => {
  assert.deepEqual(parsePatch(PATCH.replaceAll('\n', '\r\n'))[0].lines.map(l => [l.kind, l.text, l.old, l.new]), [
    ['hunk', '@@ -3,4 +3,4 @@ begin;', null, null],
    ['ctx', 'select 1;', 3, 3],
    ['del', '-- drop the old index', 4, null],
    ['del', 'drop index a;', 5, null],
    ['add', '++ counter', null, 4],
    ['add', 'drop index b;', null, 5],
    ['ctx', 'commit;', 6, 6],
    ['hunk', '@@ -20 +20,2 @@', null, null],
    ['del', 'last', 20, null],
    ['note', 'No newline at end of file', null, null],
    ['add', 'last', null, 20],
    ['add', 'one more', null, 21],
    ['note', 'No newline at end of file', null, null]]);
});

test('placeThreads: under the right file, or in the general list', () => {
  const on = (id, path, line, side, more = {}) => ({ id, thread: id, author: 'Ana', text: `c${id}`, path, line, side, reply: false, at: null, ...more });
  const { files, general } = placeThreads(parsePatch(PATCH), [
    on(1, 'db/clean.sql', 5, 'old'), on(2, 'db/clean.sql', 5, 'new'), on(3, 'db/clean.sql', 400, 'new'), on(4, 'lib/a.js', null, null),
    on(5, 'not/changed.js', 3, 'new'), on(6, null, null, null), on(7, 'db/clean.sql', 5, 'old', { thread: 1, reply: true }),
    on(9, 'old.js', 1, 'old', { thread: 8, reply: true }), on(10, 'src/new file.js', 1, 'new', { outdated: true })]);
  assert.deepEqual(files[0].threads.map(t => [t.id, t.side, t.line, t.comments.map(c => c.id)]), [[1, 'old', 5, [1, 7]], [2, 'new', 5, [2]], [3, 'new', 400, [3]]]);
  assert.deepEqual(files[3].threads.map(t => t.id), [4], 'found under its old name');
  assert.deepEqual(files[2].threads.map(t => t.id), [9], 'the first comment is gone: the next one is answered');
  assert.deepEqual(files[1].threads.map(t => [t.id, t.outdated]), [[10, true]], 'its line number is one of an older version');
  assert.deepEqual(general.map(t => t.id), [5, 6]);
});

test('fillLines: puts the unchanged lines back, with their numbers on both sides', () => {
  const diff = body => parsePatch(`diff --git a/a b/a\n--- a/a\n+++ b/a\n${body}`)[0].lines;
  const now = 'one\ntwo\nthree\r\nnew\nfour\nsix\nseven\n', show = lines => lines.map(l => [l.old, l.new, l.text]);
  const lines = diff('@@ -3 +3,2 @@ head\n three\n+new\n@@ -5 +5,0 @@\n-five\n');
  assert.deepEqual(show(fillLines(lines, now)), [[1, 1, 'one'], [2, 2, 'two'], [3, 3, 'three'], [null, 4, 'new'], [4, 5, 'four'], [5, null, 'five'], [6, 6, 'six'], [7, 7, 'seven']]);
  assert.equal(fillLines(lines, now.replace('new', 'other')), null, 'the text is of another version');
  assert.equal(fillLines(lines, 'one\n'), null);
  assert.equal(fillLines(diff('@@ -9 +3,2 @@\n three\n+new\n'), now), null, 'the numbers do not fit');
  assert.deepEqual(show(fillLines(diff('@@ -0,0 +1,2 @@\n+a\n+b\n\\ No newline at end of file\n'), 'a\nb')), [[null, 1, 'a'], [null, 2, 'b'], [null, null, 'No newline at end of file']]);
});

test('fitLines: long files and what does not fit are left out; files with threads go first', () => {
  const file = (path, n, threads = []) => ({ path, threads, lines: Array(n).fill({ text: '' }) });
  const fit = files => fitLines(files, { perFile: 10, total: 20 }).map(f => [f.path, f.lines.length, f.hidden]);
  assert.deepEqual(fit([file('lock', 11, [1]), file('a', 10), file('b', 8), file('c', 9, [1]), file('d', 1)]),
    [['lock', 0, 11], ['a', 10, 0], ['b', 0, 8], ['c', 9, 0], ['d', 1, 0]]);
  const long = chars => ({ path: 'app.min.js', threads: [], lines: [{ text: 'x'.repeat(chars) }] });
  assert.deepEqual(fit([long(2000), long(2001)]), [['app.min.js', 1, 0], ['app.min.js', 0, 1]], 'a very long line counts as several');
});

test('parseRaw: names of every kind of change, with and without a second name', () => {
  const raw = [':100644 100644 aaa bbb M', 'a b.js', ':000000 100644 000 ccc A', 'new.js', ':100644 000000 ddd 000 D', 'gone.js', ':100644 100644 eee fff R090', 'old.js', 'dir/new\tname.js', ''].join('\0');
  const stat = ['3\t1\ta b.js', '-\t-\tnew.js', '0\t2\tgone.js', '1\t1\t', 'old.js', 'dir/new\tname.js', ''].join('\0');
  assert.deepEqual(parseRaw(raw, stat), [
    { path: 'a b.js', oldPath: 'a b.js', status: 'modified', blob: 'bbb', add: 3, del: 1, binary: false },
    { path: 'new.js', oldPath: 'new.js', status: 'added', blob: 'ccc', add: 0, del: 0, binary: true },
    { path: 'gone.js', oldPath: 'gone.js', status: 'removed', blob: '000', add: 0, del: 2, binary: false },
    { path: 'dir/new\tname.js', oldPath: 'old.js', status: 'renamed', blob: 'fff', add: 1, del: 1, binary: false }]);
  assert.deepEqual(parseRaw('', ''), []);
});

test('groupOf: what to read closely, what to check, what to skim', () => {
  const group = (path, more) => { const { group: g, skim } = groupOf({ path, status: 'modified', add: 1, del: 1, ...more }); return [g, skim]; };
  for (const path of ['src/app.js', 'src/contest.js', 'src/Latest.java', 'docs/lockers.md']) assert.deepEqual(group(path), [0, null], path);
  for (const path of ['src/app.test.ts', 'src/test/java/A.java', 'AppTest.java', 'tests/run.py', 'settings.json', 'Dockerfile', '.env.example', 'vite.config.js', 'pom.xml']) assert.deepEqual(group(path), [1, null], path);
  assert.deepEqual(group('logo.png', { binary: true }), [1, null]);
  for (const path of ['yarn.lock', 'pnpm-lock.yaml', 'package-lock.json', 'dist/app.js', 'vendor/x.go', 'src/generated/A.java', 'a.min.js', 'go.sum']) assert.deepEqual(group(path), [2, 'generated'], path);
  assert.deepEqual(group('b.js', { status: 'renamed', add: 0, del: 0 }), [2, 'renamed']);
  assert.deepEqual(group('b.js', { status: 'renamed' }), [0, null], 'renamed and changed');
  assert.deepEqual(group('A.java', { indent: true }), [2, 'indent']);
  for (const path of ['a.py', 'b.yaml', 'Makefile', 'c.pug']) assert.notEqual(group(path, { indent: true })[1], 'indent', `${path}: indentation has a meaning there`);
});

test('indentOnly: the same lines in the same order, only moved sideways', () => {
  const lines = pairs => ({ lines: pairs.map(([kind, text]) => ({ kind, text })) });
  assert.equal(indentOnly(lines([['del', '    a();'], ['del', '    b();'], ['add', '\ta();'], ['add', '\tb();  ']])), true);
  assert.equal(indentOnly(lines([['del', 'x = "a b"'], ['add', 'x = "ab"']])), false);
  assert.equal(indentOnly(lines([['del', ' a'], ['del', ' b'], ['add', 'b'], ['add', 'a']])), false, 'another order');
  assert.equal(indentOnly(lines([])), false);
});
