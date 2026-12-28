import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePlan } from '../lib/parse.mjs';
import { fileOverlaps } from '../lib/file-overlaps.mjs';

function ticket(key, files, path = '/code/api') {
  return { key, plan: parsePlan(`# SAMPLE-1: Change

## Repositories
| Repo | Path | Base branch | What changes | Planned files |
|---|---|---|---|---|
| api | ${path} | main | Update | ${files} |`) };
}

test('groups exact file matches by ticket pair and repository', () => {
  const result = fileOverlaps([ticket('A', './src/a.js, src/a.js, b.js'), ticket('B', 'src\\a.js, b.js'),
    ticket('C', 'b.js'), ticket('D', 'b.js', '/other/api')]);
  assert.deepEqual(result.pairs, [
    { first: 'A', second: 'B', repo: 'api', files: ['src/a.js', 'b.js'] },
    { first: 'A', second: 'C', repo: 'api', files: ['b.js'] },
    { first: 'B', second: 'C', repo: 'api', files: ['b.js'] },
  ]);
  assert.deepEqual(result.incomplete, []);
});

test('unknown, legacy and unsafe paths do not count as shared files', () => {
  const invalid = '../outside, /absolute, src/*, TBD, —';
  const legacy = { key: 'D', plan: { repos: [{ path: '/code/api', note: 'b.js' }] } };
  assert.deepEqual(fileOverlaps([ticket('A', invalid), ticket('B', invalid), { key: 'C' }, legacy]),
    { pairs: [], incomplete: ['A', 'B', 'C', 'D'] });
});
