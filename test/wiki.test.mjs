// Confluence Cloud adapter against a fake Confluence, and the conversions to and from its markup.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { createConfluence, markdownToStorage, htmlToMarkdown } from '../lib/wiki/confluence.mjs';
import { createWiki } from '../lib/wiki/index.mjs';
import { wikiContract } from './contracts/wiki.contract.mjs';

const AUTH = { user: 'ada@example.com', token: 'secret-token' };
let server, url, calls = [], pages;

before(async () => {
  server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw && JSON.parse(raw), u = new URL(req.url, url), p = u.pathname;
    calls.push({ method: req.method, path: p, q: u.searchParams, auth: req.headers.authorization, body });
    const json = (b, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(b));
    const error = (status, title) => json({ errors: [{ status, code: 'X', title, detail: null }] }, status);
    const links = pg => ({ webui: `/spaces/DEMO/pages/${pg.id}` });
    const answer = pg => ({ id: pg.id, title: pg.title, version: { number: pg.version, createdAt: pg.createdAt ?? '2026-12-01T10:00:00.000Z' }, body: { view: { value: pg.html } }, _links: { ...links(pg), base: `${url}/wiki` } });
    if (p === '/wiki/rest/api/user/current') return json({ displayName: 'Ada' });
    if (p === '/wiki/rest/api/content/search') return json({ results: [{ id: '100', title: 'Payment spec', space: { key: 'DEMO', name: 'Demo space' }, _links: links({ id: 100 }) }], _links: { base: `${url}/wiki` } });
    if (p === '/wiki/api/v2/spaces') return json({ results: u.searchParams.get('keys') === 'DEMO' ? [{ id: '7', key: 'DEMO' }] : [] });
    if (p === '/wiki/api/v2/pages' && req.method === 'GET') return json({ results: pages.values().filter(x => x.title === u.searchParams.get('title')).map(x => ({ ...answer(x), _links: links(x) })).toArray(), _links: { base: `${url}/wiki` } });
    if (p === '/wiki/api/v2/pages' && req.method === 'POST') {
      if (body.title === 'Never arrived') return req.socket.destroy();
      if ([...pages.values()].some(x => x.title === body.title)) return error(400, 'A page with this title already exists');
      const pg = { id: String(200 + pages.size), title: body.title, version: 1, html: body.body.value };
      pages.set(pg.id, pg);
      if (pg.title === 'Answer lost') { pg.createdAt = new Date().toISOString(); return req.socket.destroy(); }
      return json(answer(pg));
    }
    if (p === '/wiki/api/v2/pages/500') return res.writeHead(200).end('<html>login</html>');
    const pg = pages.get(/^\/wiki\/api\/v2\/pages\/(\d+)$/.exec(p)?.[1]);
    if (!pg) return error(404, 'Not Found');
    if (req.method === 'PUT') {
      if (body.version.number !== pg.version + 1) return error(409, 'Version conflict');
      Object.assign(pg, { title: body.title, version: body.version.number, html: body.body.value });
    }
    json(answer(pg));
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  url = `http://127.0.0.1:${server.address().port}`;
  pages = new Map([['100', { id: '100', title: 'Payment spec', version: 3, html: '<h1>Goal</h1><p>Retry &amp; log</p>' }]]);
});
after(() => server.close());

// The port is only known once the fake listens, so pageUrl is read late.
wikiContract('Confluence', { create: (a = {}) => createConfluence({ url, ...a }), auth: AUTH, text: 'payment', id: '100', missing: '404', space: 'DEMO',
  pageUrl: { toString: () => `${url}/wiki/spaces/DEMO/pages/100/Payment+spec` } });

test('Confluence: needs URL, email and token; the site URL may carry /wiki', async () => {
  for (const c of [{ url }, { url, token: 't' }, { url, user: 'a@x' }, AUTH]) assert.equal(createConfluence(c).configured(), false);
  for (const site of [url, `${url}/`, `${url}/wiki`, `${url}/wiki/spaces/DEMO/overview`]) {
    calls = [];
    assert.deepEqual(await createConfluence({ url: site, ...AUTH }).check(), { ok: true, text: 'Confluence: signed in as Ada.' });
    assert.deepEqual([calls[0].path, calls[0].auth], ['/wiki/rest/api/user/current', `Basic ${Buffer.from(`${AUTH.user}:${AUTH.token}`).toString('base64')}`]);
  }
});

test('Confluence: page ids come only from a number or a URL of this site', () => {
  const c = createConfluence({ url: 'https://acme.example.com', ...AUTH });
  const id = s => c.pageId(s);
  assert.equal(id('https://acme.example.com/wiki/spaces/DEMO/pages/12345/Some+Title?focusedCommentId=9'), '12345');
  assert.equal(id('https://acme.example.com/wiki/spaces/DEMO/pages/edit-v2/12345'), '12345');
  assert.equal(id('https://acme.example.com/wiki/pages/viewpage.action?pageId=12345'), '12345');
  for (const s of ['https://other.example.com/wiki/spaces/DEMO/pages/12345', 'https://acme.example.com.evil.example/wiki/spaces/D/pages/1', 'https://acme.example.com/wiki/spaces/DEMO/overview', 'spec 12345'])
    assert.equal(id(s), null, s);
});

test('Confluence: search text cannot leave the CQL string', async () => {
  calls = [];
  const hits = await createConfluence({ url, ...AUTH }).search('a" OR space = "X\\');
  assert.equal(calls[0].q.get('cql'), 'type = page AND text ~ "a\\" OR space = \\"X\\\\"');
  assert.deepEqual(hits, [{ id: '100', title: 'Payment spec', url: `${url}/wiki/spaces/DEMO/pages/100`, space: 'Demo space' }]);
});

test('Confluence: what is sent on create and update', async () => {
  const c = createConfluence({ url, ...AUTH });
  calls = [];
  const made = await c.createPage({ space: 'DEMO', title: 'Sent', markdown: 'a **b**' });
  assert.deepEqual(calls.at(-1).body, { spaceId: '7', status: 'current', title: 'Sent', body: { representation: 'storage', value: '<p>a <strong>b</strong></p>\n' } });
  await c.updatePage(made.id, 1, { title: 'Sent', markdown: 'c' });
  assert.deepEqual(calls.at(-1).body, { id: made.id, status: 'current', title: 'Sent', body: { representation: 'storage', value: '<p>c</p>\n' }, version: { number: 2 } });
  await assert.rejects(c.createPage({ space: 'NOPE', title: 'x', markdown: 'x' }), { status: 409, message: 'Confluence has no space NOPE that you can see.' });
  await assert.rejects(c.createPage({ space: 'DEMO', title: 'Sent', markdown: 'x' }), { status: 502, message: 'Confluence 400: A page with this title already exists' });
});

test('Confluence: a create whose answer is lost finds the page it made, never an older one', async () => {
  const c = createConfluence({ url, ...AUTH });
  const made = await c.createPage({ space: 'DEMO', title: 'Answer lost', markdown: 'x' });
  assert.deepEqual(made, { id: made.id, title: 'Answer lost', url: `${url}/wiki/spaces/DEMO/pages/${made.id}`, version: 1 });
  assert.equal(pages.get(made.id).title, 'Answer lost');
  pages.set('150', { id: '150', title: 'Never arrived', version: 1, html: '' });
  await assert.rejects(c.createPage({ space: 'DEMO', title: 'Never arrived', markdown: 'x' }), { status: 502, message: 'Confluence did not answer.' });
});

test('Confluence: a site URL without a scheme is https', () => {
  assert.equal(createConfluence({ url: 'acme.example.com/wiki', ...AUTH }).pageId('https://acme.example.com/wiki/spaces/DEMO/pages/7'), '7');
  assert.equal(createConfluence({ url: ' ', ...AUTH }).configured(), false);
});

test('Confluence: failures say why, never with the token', async () => {
  const c = createConfluence({ url, ...AUTH });
  await assert.rejects(c.page('404'), { status: 502, message: 'Confluence 404 — not found or not visible to you: Not Found' });
  assert.equal(c.stats.lastError, 'HTTP 404');
  await assert.rejects(c.page('500'), { status: 502, message: 'Confluence sent an answer that is not JSON.' });
  const down = createConfluence({ url: 'http://127.0.0.1:9', ...AUTH });
  await assert.rejects(down.page('1'), e => e.status === 502 && !e.message.includes(AUTH.token));
  assert.equal((await down.check()).ok, false);
});

/** Fails on markup Confluence would refuse: a tag that is not closed, or a bare & or <. */
function assertXml(xml) {
  const open = [];
  const text = xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<(\/?)([\w:-]+)((?:\s[\w:-]+="[^"<]*")*)\s*(\/?)>/g, (m, close, tag, attrs, self) => {
    assert.doesNotMatch(attrs, /&(?!(?:amp|lt|gt|quot|nbsp|#\d+);)/, m);
    if (close) assert.equal(open.pop(), tag, `closes ${tag}`);
    else if (!self) open.push(tag);
    return '';
  });
  assert.deepEqual(open, [], 'every tag closed');
  assert.doesNotMatch(text, /[<>]|&(?!(?:amp|lt|gt|quot|nbsp|#\d+);)/);
}

test('markdownToStorage: the shipped templates and awkward Markdown become well-formed XML', () => {
  for (const f of ['release-info.md', 'test-plan.md', 'ticket-plan.md'])
    assertXml(markdownToStorage(readFileSync(new URL(`../workspace-template/templates/${f}`, import.meta.url), 'utf8')));
  assertXml(markdownToStorage('a & b &foo; <x> \u0007\n\n<details>\n<b>open\n\n![i](https://e.com/a.png?x=1&y=2 "t") <https://e.com/?a=1&b=2>\n\n---\n\n1. [ ] x\n\n   y\n'));
});

test('markdownToStorage: code macro, line breaks, links, placeholders, task boxes', () => {
  assert.equal(markdownToStorage('```js\na && b ]]> c\n```'),
    '<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">js</ac:parameter><ac:plain-text-body><![CDATA[a && b ]]]]><![CDATA[> c]]></ac:plain-text-body></ac:structured-macro>\n');
  assert.equal(markdownToStorage('x<br>y <repo #id> <!-- note -->'), '<p>x<br/>y &lt;repo #id&gt; </p>\n');
  assert.equal(markdownToStorage('[plan](DEMO-1.md) [js](javascript:alert(1)) [w](https://e.com/?a=1&b=2)'), '<p>plan js <a href="https://e.com/?a=1&amp;b=2">w</a></p>\n');
  assert.match(markdownToStorage('- [ ] open\n- [x] done'), /<li>☐ open<\/li>\n<li>☑ done<\/li>/);
});

test('markdownToStorage: entities are the characters the preview shows', () => {
  assert.equal(markdownToStorage('v1 &rarr; v2 &mdash; &copy; &#x2713; &amp;lt; &foo; a&nbsp;b'), '<p>v1 → v2 — © ✓ &amp;lt; &amp;foo; a\u00a0b</p>\n');
  assert.equal(markdownToStorage('`&mdash;`'), '<p><code>&amp;mdash;</code></p>\n');
  assert.equal(markdownToStorage('- [ ] a < b &mdash; c'), '<ul>\n<li>☐ a &lt; b — c</li>\n</ul>\n');
  assert.equal(markdownToStorage('[x](https://e.com/?a=1&amp;b=2)'), '<p><a href="https://e.com/?a=1&amp;b=2">x</a></p>\n');
});

test('htmlToMarkdown: struck-out text, task state, images and lists directly in a list are kept', () => {
  assert.equal(htmlToMarkdown('<p>Export as <s>CSV</s> <del>XML</del> JSON</p>'), 'Export as ~~CSV~~ ~~XML~~ JSON');
  assert.equal(htmlToMarkdown('<ul class="inline-task-list" data-x="1"><li class="checked"><span>done</span></li><li><span>open</span></li></ul><ul><li class="checked">plain</li></ul>'),
    '- [x] done\n- [ ] open\n\n- plain');
  assert.equal(htmlToMarkdown('<p>Flow: <img src="/a.png" alt="Ada\'s diagram"/> <img src="/b.png"></p>'), "Flow: [image: Ada's diagram] [image]");
  assert.equal(htmlToMarkdown('<ul><li>a</li><ul><li>nested</li></ul><li>b</li></ul>'), '- a\n  - nested\n- b');
  assert.equal(htmlToMarkdown('<ul><ul><li>only</li></ul></ul>'), '- - only');
  assert.equal(htmlToMarkdown('<p>&eacute; &euro; &scaron; &constructor;</p>'), 'é € š &constructor;');
});

test('htmlToMarkdown: code blocks keep their blank lines, also in lists, quotes and tables', () => {
  assert.equal(htmlToMarkdown('<pre>a\n\n\n\nb</pre>'), '```\na\n\n\n\nb\n```');
  assert.equal(htmlToMarkdown('<ol><li>x<pre>k:\n  - x\n\n  - y</pre></li></ol><p>after</p>'), '1. x\n\n   ```\n   k:\n     - x\n\n     - y\n   ```\n\nafter');
  assert.equal(htmlToMarkdown('<blockquote><pre>a\n\nb</pre></blockquote>'), '> ```\n> a\n>\n> b\n> ```');
  assert.equal(htmlToMarkdown('<table><tr><td><pre>x\ny</pre></td></tr></table>'), '| ``` x y ``` |\n| --- |');
  assert.equal(htmlToMarkdown('<pre>a&nbsp;b</pre>'), '```\na b\n```');
});

test('htmlToMarkdown: headings, nested lists, tables, code, links, entities', () => {
  assert.equal(htmlToMarkdown('<h2>Goal</h2><p>Retry <strong>twice </strong>&amp; log&nbsp;&uuml;&#8211;</p><ul><li><p>one</p><ol><li>two</li></ol></li><li>three</li></ul>'),
    '## Goal\n\nRetry **twice** & log ü–\n\n- one\n  1. two\n- three');
  assert.equal(htmlToMarkdown('<div><table><tbody><tr><th><p>A</p></th><th>B</th></tr><tr><td><p>1</p><p>2</p></td><td>x|y</td></tr></tbody></table></div>'),
    '| A | B |\n| --- | --- |\n| 1 2 | x\\|y |');
  assert.equal(htmlToMarkdown('<pre class="c">if (a &lt; b) {\n    go();\n b\n}</pre>'), '```\nif (a < b) {\n    go();\n b\n}\n```');
  assert.equal(htmlToMarkdown('<a href="https://e.com/?a=1&amp;b=2">web</a> <a href="/wiki/x">local</a><script>no()</script><!-- no -->'), '[web](https://e.com/?a=1&b=2) local');
  assert.equal(htmlToMarkdown('a < b </p> <b>open &#99999999;'), 'a < b  **open &#99999999;**');
  assert.equal(htmlToMarkdown(undefined), '');
});

test('createWiki picks the adapter; unknown type is null, no settings is not configured', () => {
  assert.equal(createWiki({ url, ...AUTH }).name, 'Confluence');
  assert.equal(createWiki({ type: 'nope' }), null);
  assert.equal(createWiki().configured(), false);
});
