// Adapters kept in the workspace instead of the app: loading, refusals, and the container choosing one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadAdapters } from '../lib/runtime/adapters.mjs';
import { createContainer } from '../lib/runtime/container.mjs';

const TRACKER = `export default { label: 'Acme Tracker', create: c => ({ name: 'Acme Tracker', url: c.url, token: c.token,
  configured: () => !!c.token, clearCache() {} }) };\n`;

function workspace(files) {
  const dir = mkdtempSync(join(tmpdir(), 'hq-adapters-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

test('loadAdapters: adds valid files, refuses built-in ids and files without { label, create }, skips missing folders', async () => {
  const dir = workspace({
    'tracker/acme.mjs': TRACKER,
    'tracker/jira.mjs': TRACKER,
    'tracker/broken.mjs': 'export default { label: 1 };\n',
    'tracker/throws.mjs': 'throw new Error("boom");\n',
    'tracker/notes.txt': 'ignored',
  });
  try {
    const jira = { label: 'Jira', create: () => null };
    const trackers = { jira }, wikis = {};
    const r = await loadAdapters(dir, { tracker: trackers, wiki: wikis });
    assert.deepEqual(r.loaded, [{ kind: 'tracker', id: 'acme', label: 'Acme Tracker' }]);
    assert.deepEqual(r.failed.map(f => f.id).sort(), ['broken', 'jira', 'throws']);
    assert.equal(trackers.jira, jira, 'a built-in is never replaced');
    assert.equal(trackers.acme.create({ token: 't' }).configured(), true);
    assert.deepEqual(wikis, {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('container: tracker.type picks a workspace adapter and hands it the profile fields and token', async () => {
  const dir = workspace({ 'tracker/acme-ws.mjs': TRACKER });
  try {
    const c = createContainer({ legacyEnv: {}, adaptersDir: dir, secrets: { load: async () => ({ TRACKER_TOKEN: 'tt' }) } });
    await c.rebuild({ instance: { projectKey: 'DEMO' }, features: {}, workspaces: { tracker: { type: 'acme-ws', url: 'https://tracker.example.com' } } });
    assert.equal(c.trackerName(), 'Acme Tracker');
    assert.equal(c.trackerConfigured(), true);
    assert.equal(c.tracker().url, 'https://tracker.example.com');
    await c.rebuild({ instance: { projectKey: 'DEMO' }, features: {}, workspaces: { wiki: { type: 'gone', url: 'https://wiki.example.com' } } });
    assert.equal(c.wiki().configured(), false, 'an unknown wiki type falls back to an unconfigured client');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
