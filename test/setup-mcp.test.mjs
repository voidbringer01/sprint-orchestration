import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { syncMcp } from '../lib/setup.mjs';

test('syncMcp: writes only when something changes, keeps other keys, leaves a broken file alone', () => {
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
    writeFileSync(file, '{ broken');
    assert.equal(syncMcp(dir, true, 4777), false);
    assert.equal(readFileSync(file, 'utf8'), '{ broken');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
