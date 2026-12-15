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

function repoWith(t, files) {
  const path = mkdtempSync(join(tmpdir(), 'hq-search-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', path]);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(path, name), text);
  execFileSync('git', ['-C', path, '-c', 'core.autocrlf=false', 'add', '.']);
  return path;
}
const noNotes = async () => [];

test('code matches survive git grep output larger than the buffer', async t => {
  const long = 'x'.repeat(100_000) + ' needle\n';
  const path = repoWith(t, Object.fromEntries([1, 2, 3, 4, 5, 6].map(n => [`big${n}.txt`, long])));
  const sprint = { tickets: [{ key: 'DEMO-123', plan: { repos: [{ name: 'big', path }] } }] };
  const { results } = await search('needle', sprint, noNotes, false, 5000);
  assert.ok(results.length >= 1 && results.every(r => r.kind === 'Code' && r.link === '#/sprint/repos/big'));
});

test('a newer search stops an older one from starting more git processes', async t => {
  const repos = ['a', 'b', 'c'].map(name => ({ name, path: repoWith(t, { 'f.txt': 'needle\n' }) }));
  const sprint = { tickets: [{ key: 'DEMO-123', plan: { repos } }] };
  const older = search('needle', sprint, noNotes, false, 5000);
  const newer = search('needle', sprint, noNotes, false, 5000);
  assert.equal((await older).results.length, 2);
  assert.equal((await newer).results.length, 3);
});

test('a stalled notes source does not prevent plan results', async () => {
  const sprint = { tickets: [{ key: 'DEMO-123', md: 'Ready to ship' }] };
  const { results } = await search('ship', sprint, () => new Promise(() => {}), false, 10);
  assert.deepEqual(results.map(r => r.link), ['#/sprint/t/123/plan']);
});
