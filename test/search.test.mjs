import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createSearch } from '../lib/services/search.mjs';

const noNotes = async () => [];
const searcher = ({ notes = noNotes, sessions = [] } = {}) =>
  createSearch({ notes, sessionsSince: () => sessions.map(s => ({ ...s, text: () => s.text })) }).search;

function repoWith(t, files) {
  const path = mkdtempSync(join(tmpdir(), 'hq-search-'));
  // A git grep that was cut off can hold the folder a moment longer; rmSync does not wait for that on Windows, whatever maxRetries says.
  t.after(() => rm(path, { recursive: true, force: true, maxRetries: 10 }));
  execFileSync('git', ['init', '-q', path]);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(path, name), text);
  execFileSync('git', ['-C', path, '-c', 'core.autocrlf=false', 'add', ...Object.keys(files).filter(f => !f.startsWith('untracked'))]);
  return path;
}

test('search matches literal text in notes and tracked code once per repo', async t => {
  const path = repoWith(t, { 'demo.txt': 'first\n--option[demo]\n', 'untracked.txt': '--option[demo]' });
  const plan = { repos: [{ name: 'demo', path }] };
  const sprint = { tickets: [{ key: 'DEMO-123', plan }, { key: 'DEMO-124', plan }] };
  const notes = async () => [{ text: 'Try --option[demo]', list: 'Flags', href: '#/notes/list/flags/demo' }];
  const { results } = await searcher({ notes })('--OPTION[demo]', sprint, 5000);
  assert.deepEqual(results, [
    { kind: 'Note', label: 'Try --option[demo]', hint: 'Flags', link: '#/notes/list/flags/demo' },
    { kind: 'Code', label: '--option[demo]', hint: 'demo/demo.txt:2', link: '#/sprint/repos/demo' },
  ]);
});

test('code matches survive git grep output larger than the buffer', async t => {
  const long = 'x'.repeat(100_000) + ' needle\n';
  const path = repoWith(t, Object.fromEntries([1, 2, 3, 4, 5, 6].map(n => [`big${n}.txt`, long])));
  const sprint = { tickets: [{ key: 'DEMO-123', plan: { repos: [{ name: 'big', path }] } }] };
  const { results } = await searcher()('needle', sprint, 5000);
  assert.ok(results.length >= 1 && results.every(r => r.kind === 'Code' && r.link === '#/sprint/repos/big'));
});

test('a newer search stops an older one from starting more git processes', async t => {
  const repos = ['a', 'b', 'c'].map(name => ({ name, path: repoWith(t, { 'f.txt': 'needle\n' }) }));
  const sprint = { tickets: [{ key: 'DEMO-123', plan: { repos } }] };
  const search = searcher();
  const older = search('needle', sprint, 5000);
  const newer = search('needle', sprint, 5000);
  assert.equal((await older).results.length, 2);
  assert.equal((await newer).results.length, 3);
});

test('a stalled notes source does not prevent plan results', async () => {
  const sprint = { tickets: [{ key: 'DEMO-123', md: 'Ready to ship' }] };
  const { results } = await searcher({ notes: () => new Promise(() => {}) })('ship', sprint, 10);
  assert.deepEqual(results.map(r => r.link), ['#/sprint/t/123/plan']);
});

test('the snippet is cut around the match even when lowercasing changes the text length', async () => {
  const notes = async () => [{ text: `${'İ'.repeat(40)} abc needle xyz`, list: 'Places', href: '#/notes/list/places/1' }];
  const [hit] = (await searcher({ notes })('NEEDLE', null, 1000)).results;
  assert.match(hit.label, /abc needle xyz$/);
});

test('session matches come newest first', async () => {
  const sessions = ['2026-12-01', '2026-12-09', '2026-12-05'].map(day => ({ id: day, title: day, lastAt: `${day}T09:00:00Z`, text: 'retry policy' }));
  const { results } = await searcher({ sessions })('retry', { tickets: [] }, 1000);
  assert.deepEqual(results.map(r => r.hint), ['2026-12-09', '2026-12-05', '2026-12-01']);
});

test('plan, note and session results read as text, not as Markdown; code stays as it is', async t => {
  const path = repoWith(t, { 'a.md': '**needle** `x`\n' });
  const sprint = { tickets: [{ key: 'DEMO-123', plan: { repos: [{ name: 'demo', path }] },
    md: '## Goal\n- [ ] **Export**: needle in `customer_export` ([plan](https://example.com/a/b/c/d/e/f/g/h/i))',
    testPlan: '| 1 | needle | ok |' }] };
  const { results } = await searcher({ notes: async () => [{ text: 'See [the needle page](https://example.com) - now', list: 'L', href: '#/n' },
    { text: `needle${' word'.repeat(10)} a ## Heading`, list: 'L', href: '#/m' }] })('needle', sprint, 5000);
  assert.deepEqual(results.map(r => [r.kind, r.label]), [
    ['Plan', 'Goal Export: needle in customer_export (plan'],
    ['Plan', '1 needle ok'],
    ['Note', 'See the needle page - now'],
    ['Note', `needle${' word'.repeat(10)} a …`],
    ['Code', '**needle** `x`'],
  ]);
});
