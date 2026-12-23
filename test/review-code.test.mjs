import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePatch } from '../lib/patch.mjs';
import { changedPart, changedWords, codeHtml, fileHtml, rows, tokens } from '../public/ws/sprint/review/code.js';

const ctx = n => Array.from({ length: n }, (_, i) => ({ kind: 'ctx', text: `line ${i + 1}`, old: i + 1, new: i + 1 }));
const del = (text, old) => ({ kind: 'del', text, old, new: null }), add = (text, now) => ({ kind: 'add', text, old: null, new: now });
const plain = html => html.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot|#39);/g, (_, n) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[n]);

test('unchanged lines far from a change fold, and stay open around a note or where the reader opened them', () => {
  const lines = [...ctx(20), add('new', 21), ...ctx(3)];
  assert.deepEqual(rows(lines, { whole: true })[0], { fold: [0, 16] });
  assert.deepEqual(rows(lines, { whole: true }).slice(1).map(r => r.at[0]), [17, 18, 19, 20, 21, 22, 23]);
  assert.deepEqual(rows(lines, { whole: true, keep: new Set([8]) }).filter(r => r.fold), [{ fold: [0, 4] }, { fold: [12, 16] }]);
  assert.equal(rows(ctx(4).concat(add('x', 5)), { whole: true }).length, 5, 'one line is shown, not folded');
  const every = rows(lines, { whole: true }).flatMap(r => (r.fold ? Array.from({ length: r.fold[1] - r.fold[0] + 1 }, (_, k) => r.fold[0] + k) : r.at));
  assert.deepEqual(every, lines.map((_, i) => i), 'no line is lost');
});

test('side by side puts removed lines next to the ones that replaced them, and keeps the ones without a partner', () => {
  const [{ lines }] = parsePatch(['diff --git a/a b/a', '--- a/a', '+++ b/a', '@@ -1,4 +1,3 @@ void run()', ' keep', '-one', '-two', '-three', '\\ No newline at end of file', '+uno', '+dos'].join('\n'));
  assert.deepEqual(rows(lines, { split: true }), [{ text: 'void run()' }, { at: [1, 1] }, { at: [2, 6] }, { at: [3, 7] }, { at: [4, null] }, { text: 'No newline at end of file' }]);
  const html = fileHtml({ path: 'a', lines, split: true });
  assert.match(html, /is-del"><span class="rv-n"><i>2<\/i>.*is-add"><span class="rv-n"><i>2<\/i>/, 'the old number is on the left, the new one on the right');
  assert.match(html, /is-none/);
});

test('changed words are whole words, only in lines that belong together', () => {
  assert.deepEqual(changedPart('const retry1 = 2;', 'const retry2 = 2;'), [[6, 12], [6, 12]]);
  assert.deepEqual(changedPart('call(a)', 'call(a, b)'), [[6, 6], [6, 9]]);
  assert.equal(changedPart('return x;', '} catch (e) {'), null, 'nothing in common');
  assert.equal(changedPart('        a', '        b'), null, 'only spaces in common');
  assert.deepEqual(changedPart('say("😀") now', 'say("😁") now'), [[5, 7], [5, 7]], 'an emoji is not cut in half');
  assert.deepEqual([...changedWords([del('size = 1', 1), add('size = 2', 1), ...ctx(1), del('a = 1', 3), add('a = 2', 3), add('b = 2', 4)]).keys()], [0, 1]);
});

test('colours and marks never drop or change a character', () => {
  const nasty = ['', ' ', '\t// a "b" /* c', 'x = "it\'s" + \'"\' // end', '/* a */ return 1; /* open', ' * @param a <b>&amp;</b>', '"unclosed \\', '😀 "ü" // ß', '`a ${b}` #c', '-- select', '<!-- <a href="x"> --> <b>',
    '<img src=x onerror=alert(1)>', '&lt;script&gt;', `${'"'.repeat(1999)}`, `${"/*'".repeat(1000)}`];
  for (const path of ['A.java', 'a.py', 'q.sql', 'p.xml', 'README.md', 'x.lua', 'Makefile', 'none']) for (const text of nasty) {
    assert.equal(tokens(text, path).map(([t]) => t).join(''), text, path);
    for (const mark of [undefined, [0, text.length], [1, 3], [text.length, text.length]]) {
      const html = codeHtml(text, path, mark);
      assert.equal(plain(html), text, path);
      assert.doesNotMatch(html.replace(/<\/?(span|mark)( class="tk-[cks]")?>/g, ''), /[<>"']/, 'everything else is escaped');
    }
  }
  assert.deepEqual(tokens('return "a"; // done', 'A.java').filter(([, c]) => c), [['return', 'k'], ['"a"', 's'], ['// done', 'c']]);
  assert.deepEqual(tokens('url: http://a # note', 'a.yml').filter(([, c]) => c), [['# note', 'c']]);
  assert.deepEqual(tokens('SELECT id FROM t', 'a.sql').filter(([, c]) => c).map(([t]) => t), ['SELECT', 'FROM']);
});

test('names and code from a change are escaped everywhere on the page', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const [{ lines }] = parsePatch(`diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1,1 +1,2 @@ ${evil}\n ${evil}\n+${evil}`);
  for (const split of [true, false]) assert.doesNotMatch(fileHtml({ path: evil, lines, split, notes: true }), /<img/);
});
