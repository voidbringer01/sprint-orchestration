// Conformance kit for the wiki port (lib/wiki/index.mjs). An adapter's test calls it with its fake server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WIKI_PORT } from '../../lib/wiki/index.mjs';

const written = p => typeof p.id === 'string' && typeof p.title === 'string' && /^https?:\/\//.test(p.url) && Number.isInteger(p.version);

/**
 * create(auth) builds the adapter against the fake server (no auth = no credentials). The fake finds a page for `text`,
 * has the page `id` at the URL `pageUrl`, no page `missing`, and a space `space`; it keeps what is created and updated.
 */
export function wikiContract(name, { create, auth, text, id, pageUrl, missing, space }) {
  test(`${name}: wiki port without credentials: not configured, no calls`, async () => {
    const w = create();
    for (const m of WIKI_PORT) assert.ok(m in w, `missing ${m}`);
    assert.equal(typeof w.name, 'string');
    assert.equal(w.configured(), false);
    assert.equal((await w.check()).ok, false);
    for (const call of [() => w.search(text), () => w.page(id), () => w.createPage({ space, title: 'x', markdown: 'x' }), () => w.updatePage(id, 1, { title: 'x', markdown: 'x' })])
      await assert.rejects(call(), e => e.status === 409, 'not set up is a 409 the page explains');
    assert.equal(w.stats.requests, 0);
  });

  test(`${name}: wiki port with credentials: shapes linking and publishing rely on`, async () => {
    const w = create(auth);
    assert.equal(w.configured(), true);
    assert.deepEqual([w.pageId(id), w.pageId(` ${pageUrl} `), w.pageId('no page'), w.pageId('')], [id, id, null, null]);
    const hits = await w.search(text);
    assert.ok(hits.length && hits.every(p => typeof p.id === 'string' && typeof p.title === 'string' && /^https?:\/\//.test(p.url) && typeof p.space === 'string'));
    const before = w.stats.requests;
    assert.deepEqual(await w.search('  '), []);
    assert.equal(w.stats.requests, before, 'nothing to search for: no call');

    const page = await w.page(id);
    assert.ok(written(page) && page.id === id && typeof page.markdown === 'string' && !Number.isNaN(Date.parse(page.updated)));
    const asked = w.stats.requests;
    await w.page(id);
    assert.equal(w.stats.requests, asked, 'asked again at once: from the cache');
    assert.deepEqual(await w.page(id, { fresh: true }), page);
    assert.ok(w.stats.requests > asked, 'fresh: asks the service');
    await assert.rejects(w.page(missing), e => Number.isInteger(e.status));

    const made = await w.createPage({ space, parent: id, title: 'Release info', markdown: '# One\n\nfirst text' });
    assert.ok(written(made) && made.title === 'Release info');
    assert.match((await w.page(made.id)).markdown, /first text/);
    const next = await w.updatePage(made.id, made.version, { title: 'Release info 2', markdown: 'second text' });
    assert.ok(written(next) && next.id === made.id && next.version > made.version);
    assert.match((await w.page(made.id)).markdown, /second text/, 'an update is seen at once');
    await assert.rejects(w.updatePage(made.id, made.version, { title: 'x', markdown: 'lost' }), e => e.status === 409, 'a newer version is never overwritten');
    assert.match((await w.page(made.id, { fresh: true })).markdown, /second text/);
    assert.equal(typeof (await w.check()).ok, 'boolean');
    w.clearCache();
  });
}
