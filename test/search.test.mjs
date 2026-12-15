import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { search } from '../lib/services/search.mjs';

test('search matches literal text in notes and tracked code once per repo', async t => {
  const path = mkdtempSync(join(tmpdir(), 'hq-search-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', path]);
  writeFileSync(join(path, 'demo.txt'), 'first\n--option[demo]\n');
  writeFileSync(join(path, 'ignored.txt'), '--option[demo]');
  execFileSync('git', ['-C', path, 'add', 'demo.txt']);
  const plan = { repos: [{ name: 'demo', path }] };
  const sprint = { tickets: [{ key: 'DEMO-123', plan }, { key: 'DEMO-124', plan }] };
  const notes = async () => [{ text: 'Try --option[demo]', list: 'Flags', href: '#/notes/list/flags/demo' }];
  const { results } = await search('--OPTION[demo]', sprint, notes, false, 5000);
  assert.deepEqual(results, [
    { kind: 'Note', label: 'Try --option[demo]', hint: 'Flags', link: '#/notes/list/flags/demo' },
    { kind: 'Code', label: '--option[demo]', hint: 'demo/demo.txt:2', link: '#/sprint/repos/demo' },
  ]);
});

test('a stalled notes source does not prevent plan results', async () => {
  const sprint = { tickets: [{ key: 'DEMO-123', md: 'Ready to ship' }] };
  const { results } = await search('ship', sprint, () => new Promise(() => {}), false, 10);
  assert.deepEqual(results.map(r => r.link), ['#/sprint/t/123/plan']);
});
