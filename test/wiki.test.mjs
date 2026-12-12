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
    const answer = pg => ({ id: pg.id, title: pg.title, version: { number: pg.version, createdAt: '2026-12-01T10:00:00.000Z' }, body: { view: { value: pg.html } }, _links: { ...links(pg), base: `${url}/wiki` } });
    if (p === '/wiki/rest/api/user/current') return json({ displayName: 'Ada' });
    if (p === '/wiki/rest/api/content/search') return json({ results: [{ id: '100', title: 'Payment spec', space: { key: 'DEMO', name: 'Demo space' }, _links: links({ id: 100 }) }], _links: { base: `${url}/wiki` } });
    if (p === '/wiki/api/v2/spaces') return json({ results: u.searchParams.get('keys') === 'DEMO' ? [{ id: '7', key: 'DEMO' }] : [] });
    if (p === '/wiki/api/v2/pages' && req.method === 'POST') {
      if ([...pages.values()].some(x => x.title === body.title)) return error(400, 'A page with this title already exists');
      const pg = { id: String(200 + pages.size), title: body.title, version: 1, html: body.body.value };
      pages.set(pg.id, pg);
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
