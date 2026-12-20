import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import sessions from '../lib/routes/sessions.mjs';
import { repoDiff } from '../lib/git.mjs';
import { noteText } from '../public/ws/sprint/diff-notes.js';
import { renderPatch } from '../public/ws/sprint/render.js';

test('line notes preserve coordinates, sides and range and are optional', () => {
  const patch = 'diff --git a/a b/a\n@@ -40,2 +40,2 @@\n context\n-before\n+after';
  const render = enabled => renderPatch(patch, 'w', [{ file: 'a' }], enabled);
  assert.doesNotMatch(render(false), /data-note-file/);
  assert.match(render(true), /data-side="old" data-line="41"/);
  assert.match(render(true), /data-side="new" data-line="41"/);
  const data = { noteFile: 'a', part: 'w', side: 'new', line: '41' };
  assert.match(noteText(data, 44, 'Check IDs'), /a:41–44 .*Check IDs/);
  assert.throws(() => noteText(data, 39, 'Check'));
});

test('a moved local diff prevents session dispatch', async t => {
  const path = mkdtempSync(join(tmpdir(), 'hq-notes-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: path, windowsHide: true });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(path, 'a'), 'old');
  git('add', 'a');
  git('-c', 'user.name=HQ', '-c', 'user.email=hq@example.com', 'commit', '-qm', 'first');
  const r = { scan: { path, baseRef: 'main' }, state: { ref: 'main', worktree: path } };
  writeFileSync(join(path, 'a'), 'before');
  const { anchor } = await repoDiff(r.scan, r.state);
  let starts = 0;
  const route = sessions({
    sessionFolders: () => [{ path }], sessionPresets: () => [{ id: 'implement' }], ticketRepos: () => [r],
    httpError: (status, msg) => Object.assign(new Error(msg), { status }), agents: { start: () => ++starts },
  }).find(x => x.method === 'POST' && x.path === '/api/session');
  const request = { t: { key: 'DEMO-1' }, b: { path, diffAnchor: { repo: 0, hash: anchor } } };
  await route.handler(request);
  writeFileSync(join(path, 'a'), 'after');
  await assert.rejects(route.handler(request), { status: 409 });
  assert.equal(starts, 1);
});
