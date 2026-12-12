import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitLines, parsePatch, placeThreads } from '../lib/patch.mjs';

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

test('placeThreads: on the line of the right file, under the file, or in the general list', () => {
  const on = (id, path, line, side, more = {}) => ({ id, thread: id, author: 'Ana', text: `c${id}`, path, line, side, reply: false, at: null, ...more });
  const { files, general } = placeThreads(parsePatch(PATCH), [
    on(1, 'db/clean.sql', 5, 'old'), on(2, 'db/clean.sql', 5, 'new'), on(3, 'db/clean.sql', 400, 'new'), on(4, 'lib/a.js', null, null),
    on(5, 'not/changed.js', 3, 'new'), on(6, null, null, null), on(7, 'db/clean.sql', 5, 'old', { thread: 1, reply: true }),
    on(9, 'old.js', 1, 'old', { thread: 8, reply: true })]);
  const sql = files[0];
  assert.deepEqual(sql.threads.map(t => [t.id, sql.lines[t.at]?.text, t.comments.map(c => c.id)]), [[1, 'drop index a;', [1, 7]], [2, 'drop index b;', [2]], [3, undefined, [3]]]);
  assert.deepEqual(files[3].threads.map(t => [t.id, t.at]), [[4, null]], 'found under its old name');
  assert.deepEqual(files[2].threads.map(t => [t.id, t.at]), [[9, 1]], 'the first comment is gone: the next one is answered');
  assert.deepEqual(general.map(t => t.id), [5, 6]);
});

test('fitLines: long files and what does not fit are left out; files with threads go first', () => {
  const file = (path, n, threads = []) => ({ path, threads, lines: Array(n).fill({}) });
  const fit = files => fitLines(files, { perFile: 10, total: 20 }).map(f => [f.path, f.lines.length, f.hidden]);
  assert.deepEqual(fit([file('lock', 11, [1]), file('a', 10), file('b', 8), file('c', 9, [1]), file('d', 1)]),
    [['lock', 0, 11], ['a', 10, 0], ['b', 0, 8], ['c', 9, 0], ['d', 1, 0]]);
});
