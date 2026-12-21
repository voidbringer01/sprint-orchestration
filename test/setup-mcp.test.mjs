import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureBoard, ensureIgnored, syncMcp } from '../lib/setup.mjs';
import { parseSprintReadme } from '../lib/parse.mjs';
import { mergeInstance } from '../lib/settings.mjs';

test('syncMcp: writes only when something changes, keeps other keys, reads a BOM, says so and leaves a broken file alone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-mcp-'));
  const file = join(dir, '.mcp.json');
  try {
    assert.equal(syncMcp(dir, false, 4777), false);
    assert.equal(existsSync(file), false, 'off and no file: nothing written');
    assert.equal(syncMcp(dir, true, 4777), true);
    assert.equal(syncMcp(dir, true, 4777), false);
    assert.equal(syncMcp(dir, true, 4800), true);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).mcpServers['sprint-hq'].env.HQ_PORT, '4800');
    writeFileSync(file, JSON.stringify({ other: 1, mcpServers: { a: { command: 'a' }, 'sprint-hq': { command: 'old' } } }));
    assert.equal(syncMcp(dir, false, 4777), true);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { other: 1, mcpServers: { a: { command: 'a' } } });
    assert.equal(syncMcp(dir, false, 4777), false);
    writeFileSync(file, '﻿{"other":2}');
    assert.equal(syncMcp(dir, true, 4777), true);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).other, 2);
    for (const broken of ['{ broken', '[]']) {
      writeFileSync(file, broken);
      assert.throws(() => syncMcp(dir, true, 4777), /not a JSON object, so the sprint-hq entry was not added/);
      assert.equal(readFileSync(file, 'utf8'), broken);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('.mcp.json is git-ignored when it has only the entry HQ wrote, never with servers of the user', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-mcp-')), file = join(dir, '.mcp.json');
  const ignored = () => /^\.mcp\.json$/m.test(readFileSync(join(dir, '.gitignore'), 'utf8'));
  try {
    mkdirSync(join(dir, '.git'));
    ensureIgnored(dir);
    assert.equal(ignored(), false, 'no file yet: it may become the user\'s own');
    writeFileSync(file, JSON.stringify({ mcpServers: { tracker: { command: 'x' } } }));
    syncMcp(dir, true, 4777);
    ensureIgnored(dir);
    assert.equal(ignored(), false);
    rmSync(file);
    syncMcp(dir, true, 4777);
    assert.equal(ignored(), true);
    assert.equal(ensureIgnored(dir), false, 'only once');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('ensureBoard: a Kanban workspace gets an empty board once; a Scrum one none', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-board-'));
  try {
    assert.equal(ensureBoard(dir, { method: 'scrum', projectKey: 'DEMO' }), false);
    assert.equal(existsSync(join(dir, 'board')), false);
    assert.equal(ensureBoard(dir, { method: 'kanban', projectKey: 'DEMO' }), true);
    const board = parseSprintReadme(readFileSync(join(dir, 'board', 'README.md'), 'utf8'));
    assert.deepEqual(board, { title: 'DEMO board', tickets: [] });
    writeFileSync(join(dir, 'board', 'README.md'), 'mine');
    assert.equal(ensureBoard(dir, { method: 'kanban', projectKey: 'DEMO' }), false);
    assert.equal(readFileSync(join(dir, 'board', 'README.md'), 'utf8'), 'mine', 'never overwritten');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('method and keepDoneDays: defaults and limits', () => {
  assert.deepEqual(mergeInstance({}, { method: '', keepDoneDays: '' }), { method: 'scrum', keepDoneDays: 14 });
  assert.deepEqual(mergeInstance({}, { method: 'kanban', keepDoneDays: '0' }), { method: 'kanban', keepDoneDays: 0 });
  assert.throws(() => mergeInstance({}, { method: 'waterfall' }), e => e.status === 400);
  for (const d of ['-1', '1.5', '366', 'two']) assert.throws(() => mergeInstance({}, { keepDoneDays: d }), e => e.status === 400, d);
  assert.deepEqual(mergeInstance({}, { wipLimit: '' }), { wipLimit: 3 });
  for (const d of ['-1', '51', '2.5']) assert.throws(() => mergeInstance({}, { wipLimit: d }), e => e.status === 400, d);
  assert.deepEqual(mergeInstance({ wipLimit: 2 }, { reviewLimit: '' }), { wipLimit: 2, reviewLimit: 0 });
  for (const d of ['-1', '51', '2.5']) assert.throws(() => mergeInstance({}, { reviewLimit: d }), e => e.status === 400, d);
});
