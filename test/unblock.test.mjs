import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePlan } from '../lib/parse.mjs';
import { blockGraph, blockedBy, unblocks } from '../lib/unblock.mjs';

const plan = (key, blocked) => `# ${key}: work\n\n- **Status:** planned\n${blocked ? `- **Blocked by:** ${blocked}\n` : ''}\n## Goal\nx\n`;
const sprint = specs => specs.map(([key, blocked]) => ({ key, plan: parsePlan(plan(key, blocked)) }));

test('one pagination answer unblocks both API work and QA, and QA counts once though it waits on both', () => {
  const blocks = blockGraph(sprint([
    ['DEMO-1'],
    ['DEMO-2', 'DEMO-1'],
    ['DEMO-3', 'DEMO-1, demo-2'],
    ['DEMO-4'],
  ]));
  assert.deepEqual(unblocks(blocks, 'DEMO-1'), { unblocks: ['DEMO-2', 'DEMO-3'], cycles: [] });
  assert.deepEqual(unblocks(blocks, 'DEMO-2'), { unblocks: ['DEMO-3'], cycles: [] });
  assert.deepEqual(unblocks(blocks, 'DEMO-4'), { unblocks: [], cycles: [] }, 'an unrelated ticket frees nothing');
});

test('a cycle is shown as a cycle, its tickets count once, and the count ends', () => {
  const blocks = blockGraph(sprint([
    ['DEMO-1'],
    ['DEMO-2', 'DEMO-1, DEMO-3'],
    ['DEMO-3', 'DEMO-2'],
    ['DEMO-5', 'DEMO-5'],
  ]));
  assert.deepEqual(unblocks(blocks, 'DEMO-1'), { unblocks: ['DEMO-2', 'DEMO-3'], cycles: [['DEMO-2', 'DEMO-3', 'DEMO-2']] });
  assert.deepEqual(unblocks(blocks, 'DEMO-3'), { unblocks: ['DEMO-2'], cycles: [['DEMO-3', 'DEMO-2', 'DEMO-3']] }, 'its own ticket is not one it frees');
  assert.deepEqual(unblocks(blocks, 'DEMO-5'), { unblocks: [], cycles: [['DEMO-5', 'DEMO-5']] });
});

test('the line names only keys of the project; a plan without it blocks nothing', () => {
  assert.deepEqual(blockedBy(parsePlan(plan('DEMO-7', 'DEMO-12 (API), OTHER-3 and demo-L4'))), ['DEMO-12', 'DEMO-L4']);
  assert.deepEqual(blockedBy(parsePlan('# DEMO-7: x\n\n- **blocked BY:** DEMO-9\n')), ['DEMO-9']);
  assert.deepEqual(blockedBy(parsePlan(plan('DEMO-7'))), []);
  assert.deepEqual(blockedBy(null), []);
});
