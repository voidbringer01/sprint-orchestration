import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sessionFacts } from '../lib/routes/sessions.mjs';

test('resume identifies a new pagination decision without repeating the branch tip', () => {
  const facts = decision => sessionFacts([{ name: 'app', state: { branch: 'fix', localSha: 'abc' } }],
    [{ repo: 'app', entries: [{ decision }] }], []);
  const before = facts('one page');
  assert.deepEqual(facts('all pages').filter(x => !before.some(y => x.hash === y.hash)).map(x => x.text), ['app · all pages']);
});

test('a pinned decision replaces only selected log text and counts against the limit', async () => {
  const { pinContext } = await import('../public/ws/sprint/session-tools.js');
  const full = 'log'.repeat(2666);
  assert.equal(pinContext(full, 0, 0, 'All pages'), null);
  assert.match(pinContext(full, 3, full.length, 'All pages'), /^log\n\nPinned context\nAll pages$/);
});
