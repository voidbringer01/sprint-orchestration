'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderMarkdown, isSafeLink } = require('../public/ws/notes/core/markdown.js');

// Minimal hyperscript: plain objects instead of DOM or Preact nodes.
const h = (tag, props, ...children) => ({
  tag,
  props: props || {},
  children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false),
});
const all = (nodes) => nodes.flatMap((n) => (typeof n === 'string' ? [] : [n, ...all(n.children)]));
const text = (nodes) => nodes.map((n) => (typeof n === 'string' ? n : text(n.children))).join('');
const tags = (nodes) => all(nodes).map((n) => n.tag);
const FENCE = '`'.repeat(3);

test('renders headings, emphasis and inline code as elements', () => {
  const out = renderMarkdown('# Title\n\nSome **bold**, *em* and `code`.', h);
  assert.deepEqual(tags(out), ['h3', 'p', 'strong', 'em', 'code']);
  assert.equal(text(out), 'TitleSome bold, em and code.');
});

test('raw HTML is shown as text and never becomes an element', () => {
  const out = renderMarkdown('Hi <script>alert(1)</script> there\n\n<div onclick="x()">raw</div>', h);
  const found = tags(out);
  assert.equal(found.includes('script'), false);
  assert.equal(found.includes('div'), false);
  assert.ok(text(out).includes('<script>'));
  assert.ok(text(out).includes('<div onclick="x()">raw</div>'));
});

test('safe links call onLink; unsafe schemes stay plain text', () => {
  const opened = [];
  const out = renderMarkdown('[ok](https://a.b/c) and [bad](javascript:alert(1))', h, (href) => opened.push(href));
  const links = all(out).filter((n) => n.tag === 'a');
  assert.equal(links.length, 1);
  assert.equal(links[0].props.title, 'https://a.b/c');
  links[0].props.onClick({ preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(opened, ['https://a.b/c']);
  assert.ok(text(out).includes('bad'));
});

test('isSafeLink accepts web, mail and file paths only', () => {
  for (const href of ['https://a.b', 'http://a.b', 'mailto:x@y.z', 'www.example.com', 'C:\\docs\\a.pdf', '\\\\server\\share']) {
    assert.equal(isSafeLink(href), true, href);
  }
  for (const href of ['javascript:alert(1)', 'data:text/html,x', 'vbscript:x', '', null]) {
    assert.equal(isSafeLink(href), false, String(href));
  }
});

test('fenced code keeps its text verbatim', () => {
  const out = renderMarkdown(`${FENCE}java\nint x = 1 < 2;\n${FENCE}`, h);
  const pre = out.find((n) => n.tag === 'pre');
  assert.equal(pre.children[0].tag, 'code');
  assert.equal(pre.children[0].props['data-lang'], 'java');
  assert.equal(text([pre]), 'int x = 1 < 2;');
});

test('renders tables with alignment', () => {
  const out = renderMarkdown('| a | b |\n|---|:-:|\n| 1 | 2 |', h);
  const found = tags(out);
  assert.equal(found.filter((t) => t === 'th').length, 2);
  assert.equal(found.filter((t) => t === 'td').length, 2);
  assert.equal(all(out).filter((n) => n.tag === 'th')[1].props.style, 'text-align:center');
});

test('renders lists, nested lists and task items', () => {
  const out = renderMarkdown('- one\n- [x] two\n  - nested\n\n1. first\n2. second', h);
  const found = tags(out);
  assert.equal(found.filter((t) => t === 'ul').length, 2);
  assert.equal(found.filter((t) => t === 'ol').length, 1);
  assert.equal(found.filter((t) => t === 'li').length, 5);
  const box = all(out).find((n) => n.tag === 'input');
  assert.equal(box.props.checked, true);
  assert.equal(box.props.disabled, true);
});

test('images are not loaded: only their alt text is shown', () => {
  const out = renderMarkdown('![diagram](http://x/y.png)', h);
  assert.equal(tags(out).includes('img'), false);
  assert.equal(text(out), 'diagram');
});

test('empty and non-string input render nothing', () => {
  assert.deepEqual(renderMarkdown('', h), []);
  assert.deepEqual(renderMarkdown(undefined, h), []);
});
