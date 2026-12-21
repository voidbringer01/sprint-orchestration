import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePlan } from '../lib/parse.mjs';
import { blockGraph, blockedBy, bufferOf, deadlines, estimateOf, nextTickets, priorityOf, unblocks, wipAdvice, workdaysBefore } from '../lib/unblock.mjs';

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

const board = specs => specs.map(({ key, title = 'work', status = 'planned', priority, blocked }) => ({ key, title, status,
  plan: parsePlan(`# ${key}: ${title}\n\n- **Type / SP / Priority:** story / 3${priority ? ` / ${priority}` : ''}\n- **Status:** ${status}\n${blocked ? `- **Blocked by:** ${blocked}\n` : ''}\n## Goal\nx\n`) }));
const keys = list => list.map(x => x.key);

test('API blocked → Docs ready → offer Docs; once the schema is done, API comes first', () => {
  const specs = [
    { key: 'DEMO-1', title: 'API', priority: 'High', blocked: 'DEMO-3' },
    { key: 'DEMO-2', title: 'Docs', priority: 'Low' },
    { key: 'DEMO-3', title: 'Schema', status: 'in progress' },
  ];
  const now = nextTickets(board(specs));
  assert.equal(now.next, 'DEMO-2');
  assert.deepEqual(now.ready, [{ key: 'DEMO-2', title: 'Docs', priority: 'Low', why: 'Low priority' }]);
  assert.deepEqual(now.skipped, [{ key: 'DEMO-1', title: 'API', reason: 'waits for DEMO-3' }]);
  assert.equal(now.wip, 1, 'the schema in progress counts against capacity and is not offered');

  const later = nextTickets(board(specs.map(s => (s.key === 'DEMO-3' ? { ...s, status: 'done' } : s))));
  assert.equal(later.next, 'DEMO-1');
  assert.deepEqual(keys(later.ready), ['DEMO-1', 'DEMO-2']);
});

test('tickets in a cycle, and those waiting on one, are never offered; the cycle is shown', () => {
  const x = nextTickets(board([
    { key: 'DEMO-1', priority: 'Highest', blocked: 'DEMO-2' },
    { key: 'DEMO-2', priority: 'Highest', blocked: 'DEMO-1' },
    { key: 'DEMO-3', priority: 'Highest', blocked: 'DEMO-1' },
    { key: 'DEMO-5', priority: 'High', blocked: 'DEMO-5' },
    { key: 'DEMO-4', priority: 'Lowest' },
  ]));
  assert.equal(x.next, 'DEMO-4');
  assert.deepEqual(x.skipped.map(s => [s.key, s.reason]), [
    ['DEMO-1', 'in a cycle: DEMO-1 → DEMO-2 → DEMO-1'],
    ['DEMO-2', 'in a cycle: DEMO-2 → DEMO-1 → DEMO-2'],
    ['DEMO-3', 'waits for DEMO-1'],
    ['DEMO-5', 'in a cycle: DEMO-5 → DEMO-5'],
  ]);
  assert.deepEqual(x.skipped[0].cycle, ['DEMO-1', 'DEMO-2', 'DEMO-1']);
});

test('a ticket whose repository is unavailable is skipped with the reason', () => {
  const x = nextTickets(board([{ key: 'DEMO-1', priority: 'High' }, { key: 'DEMO-2', priority: 'Low' }]),
    { unavailable: { 'DEMO-1': ['api-service: path not found'], 'DEMO-2': [] } });
  assert.equal(x.next, 'DEMO-2');
  assert.deepEqual(x.skipped, [{ key: 'DEMO-1', title: 'work', reason: 'repository unavailable: api-service: path not found' }]);
});

test('two equal priorities: board order breaks the tie, and both say so; no priority comes last', () => {
  const x = nextTickets(board([
    { key: 'DEMO-9' },
    { key: 'DEMO-7', priority: 'Medium' },
    { key: 'DEMO-8', priority: 'medium' },
    { key: 'DEMO-6', priority: 'High' },
  ]));
  assert.equal(x.next, 'DEMO-6');
  assert.deepEqual(x.ready.map(r => [r.key, r.why]), [
    ['DEMO-6', 'High priority'],
    ['DEMO-7', 'Medium priority; ties with DEMO-8, so board order decides'],
    ['DEMO-8', 'medium priority; ties with DEMO-7, so board order decides'],
    ['DEMO-9', 'no priority in the plan'],
  ]);
  assert.deepEqual(nextTickets(board([{ key: 'DEMO-8', priority: 'Medium' }, { key: 'DEMO-7', priority: 'Medium' }])).next, 'DEMO-8', 'the same input always gives the same answer');
});

test('two tickets sharing a blocker both wait for it; at the work in progress limit nothing is offered', () => {
  const specs = [
    { key: 'DEMO-1', status: 'PR (web #12)' },
    { key: 'DEMO-2', blocked: 'DEMO-1' },
    { key: 'DEMO-3', blocked: 'DEMO-1, DEMO-40' },
    { key: 'DEMO-4', status: 'blocked — waiting for access' },
    { key: 'DEMO-5', status: 'done', blocked: 'DEMO-2' },
    { key: 'DEMO-6' },
  ];
  const x = nextTickets(board(specs), { wipLimit: 2 });
  assert.deepEqual(x.skipped.map(s => [s.key, s.reason]), [
    ['DEMO-2', 'waits for DEMO-1'],
    ['DEMO-3', 'waits for DEMO-1, DEMO-40 (not on this board)'],
    ['DEMO-4', 'its status is blocked'],
  ]);
  assert.deepEqual([x.next, x.wip, x.full], ['DEMO-6', 1, false]);
  const full = nextTickets(board([...specs, { key: 'DEMO-7', status: 'in progress' }]), { wipLimit: 2 });
  assert.deepEqual([full.next, full.wip, full.full, keys(full.ready)], [null, 2, true, ['DEMO-6']]);
  assert.equal(nextTickets(board([...specs, { key: 'DEMO-7', status: 'in progress' }]), { wipLimit: 0 }).next, 'DEMO-6', '0: no limit');
});

test('priority comes from the Type / SP / Priority line or a Priority field', () => {
  assert.equal(priorityOf(parsePlan('# DEMO-1: x\n\n- **Type / SP / Priority:** story / 2 / Low\n')), 'Low');
  assert.equal(priorityOf(parsePlan('# DEMO-1: x\n\n- **Priority:** Blocker\n')), 'Blocker');
  assert.equal(priorityOf(parsePlan('# DEMO-1: x\n\n- **Type / SP / Priority:** Local\n')), null);
  assert.equal(priorityOf(null), null);
});

test('review the parser change before starting another export format: at the limit the parser change in review is the one to move', () => {
  const specs = [
    { key: 'DEMO-1', title: 'Export as CSV', status: 'in progress' },
    { key: 'DEMO-2', title: 'Parser change', status: 'PR (api #70)' },
    { key: 'DEMO-3', title: 'Export as XML', status: 'in progress' },
    { key: 'DEMO-4', title: 'Export as JSON' },
    { key: 'DEMO-5', title: 'Fix the date filter' },
  ];
  const x = wipAdvice(board(specs), 'DEMO-4', { wipLimit: 3 });
  assert.deepEqual(x.over, ['3 of 3 tickets in progress or in review']);
  assert.deepEqual(x.move, { key: 'DEMO-2', title: 'Parser change', status: 'PR (api #70)', why: 'its pull request waits for review: reviewing or merging it frees a place' });
  assert.deepEqual(wipAdvice(board(specs), 'DEMO-5', { wipLimit: 3 }), x, 'the same for any ticket that is not started yet');

  assert.equal(wipAdvice(board(specs), 'DEMO-4', { wipLimit: 4 }), null, 'under the limit: no warning');
  assert.equal(wipAdvice(board(specs), 'DEMO-4', { wipLimit: 0 }), null, '0: no limit');
  assert.equal(wipAdvice(board(specs), 'DEMO-1', { wipLimit: 3 }), null, 'a ticket already in progress adds nothing');
  assert.equal(wipAdvice(board(specs), 'DEMO-2', { wipLimit: 1, reviewLimit: 1 }), null, 'nor one in review');
});

test('the review limit is a phase of its own; a ticket waiting for an open blocker cannot move', () => {
  const specs = [
    { key: 'DEMO-1', status: 'in progress' },
    { key: 'DEMO-2', status: 'PR', blocked: 'DEMO-9' },
    { key: 'DEMO-3', status: 'PR' },
    { key: 'DEMO-4', status: 'done' },
    { key: 'DEMO-5' },
  ];
  const x = wipAdvice(board(specs), 'DEMO-5', { wipLimit: 5, reviewLimit: 2 });
  assert.deepEqual(x.over, ['2 of 2 in review']);
  assert.equal(x.move.key, 'DEMO-3', 'DEMO-2 waits for DEMO-9, not on this board');
  assert.deepEqual(wipAdvice(board(specs), 'DEMO-5', { wipLimit: 3, reviewLimit: 2 }).over, ['3 of 3 tickets in progress or in review', '2 of 2 in review']);
  const stuck = wipAdvice(board([{ key: 'DEMO-1', status: 'in progress', blocked: 'DEMO-2' }, { key: 'DEMO-2' }]), 'DEMO-2', { wipLimit: 1 });
  assert.deepEqual(stuck, { over: ['1 of 1 tickets in progress or in review'], move: null });
  assert.equal(wipAdvice(board([{ key: 'DEMO-1', status: 'in progress' }, { key: 'DEMO-2' }]), 'DEMO-2', { wipLimit: 1 }).move.why, 'in progress: finishing it frees a place');
});

const dated = specs => specs.map(({ key, status = 'planned', lines = [] }) => ({ key, status,
  plan: parsePlan(`# ${key}: work\n\n- **Status:** ${status}\n${lines.map(l => `- **${l[0]}:** ${l[1]}\n`).join('')}\n## Goal\nx\n`) }));
const row = (map, key) => map.rows.find(r => r.key === key);

test('estimates, buffers and dates are read from the plan lines; anything not in working days is no estimate', () => {
  const p = lines => dated([{ key: 'DEMO-1', lines }])[0].plan;
  assert.deepEqual(estimateOf(p([['Estimate', '2-3 days']])), { low: 2, high: 3 });
  assert.deepEqual(estimateOf(p([['Estimate', '4 – 2']])), { low: 2, high: 4 });
  assert.deepEqual(estimateOf(p([['Estimate', '1 day']])), { low: 1, high: 1 });
  assert.equal(estimateOf(p([['Estimate', '3 SP']])), null);
  assert.equal(estimateOf(p([['Type / SP / Priority', 'story / 3 / Low']])), null, 'story points are not turned into days');
  assert.equal(bufferOf(p([['Buffer', '2 days']])), 2);
  assert.equal(bufferOf(p([])), 0);
  assert.equal(workdaysBefore('2026-12-21', 1), '2026-12-18', 'Monday minus one working day is the Friday before');
  assert.equal(workdaysBefore('2026-12-18', 0), '2026-12-18');
});

test('the schema must settle before the UI team freezes its test data: its last useful day is the freeze date minus the UI estimate and buffer', () => {
  const tickets = dated([
    { key: 'DEMO-1' },
    { key: 'DEMO-2', lines: [['Blocked by', 'DEMO-1'], ['Needed by', '2026-12-18 (UI test data freeze)'], ['Estimate', '2-3 days'], ['Buffer', '1 day']] },
    { key: 'DEMO-9' },
  ]);
  const map = deadlines(tickets, { release: '2026-12-23', today: '2026-12-11' });
  assert.deepEqual(map.rows.map(r => r.key), ['DEMO-1'], 'only prerequisites are listed; an unrelated ticket is not');
  assert.deepEqual(row(map, 'DEMO-1'), { key: 'DEMO-1', title: 'work', blocks: ['DEMO-2'], last: { earliest: '2026-12-14', latest: '2026-12-15' },
    via: { key: 'DEMO-2', date: '2026-12-18', estimate: { low: 2, high: 3 }, buffer: 1 }, risk: null, missing: [], cycle: null });
  assert.equal(row(deadlines(tickets, { release: '2026-12-23', today: '2026-12-15' }), 'DEMO-1').risk, 'at risk');
  assert.equal(row(deadlines(tickets, { release: '2026-12-23', today: '2026-12-16' }), 'DEMO-1').risk, 'late');
});

test('dates carry back along a chain, the earliest dependent wins, and a missing estimate is flagged instead of guessed', () => {
  const map = deadlines(dated([
    { key: 'DEMO-1' },
    { key: 'DEMO-2', lines: [['Blocked by', 'DEMO-1'], ['Estimate', '2 days']] },
    { key: 'DEMO-3', lines: [['Blocked by', 'DEMO-1, DEMO-2'], ['Estimate', '1-2 days'], ['Buffer', '1 day']] },
    { key: 'DEMO-4' },
    { key: 'DEMO-5', lines: [['Blocked by', 'DEMO-4']] },
    { key: 'DEMO-6', status: 'done' },
    { key: 'DEMO-7', lines: [['Blocked by', 'DEMO-6'], ['Estimate', '1 day']] },
  ]), { release: '2026-12-18' });
  assert.deepEqual(row(map, 'DEMO-2').last, { earliest: '2026-12-15', latest: '2026-12-16' }, 'Friday minus 2+1 and 1+1 working days');
  assert.deepEqual(row(map, 'DEMO-1').last, { earliest: '2026-12-11', latest: '2026-12-14' }, 'through DEMO-2, earlier than DEMO-3 directly');
  assert.equal(row(map, 'DEMO-1').via.key, 'DEMO-2');
  assert.deepEqual([row(map, 'DEMO-4').last, row(map, 'DEMO-4').missing], [null, ['DEMO-5']]);
  assert.equal(row(map, 'DEMO-6'), undefined, 'a done prerequisite is settled');
  assert.equal(map.rows.at(-1).key, 'DEMO-4', 'undated rows come last');
});

test('a cycle gets no date, shows the loop and does not hang; what feeds into it carries the cycle', () => {
  const map = deadlines(dated([
    { key: 'DEMO-1', lines: [['Blocked by', 'DEMO-2'], ['Estimate', '1 day']] },
    { key: 'DEMO-2', lines: [['Blocked by', 'DEMO-1, DEMO-3'], ['Estimate', '1 day']] },
    { key: 'DEMO-3' },
  ]), { release: '2026-12-18' });
  assert.deepEqual(row(map, 'DEMO-1').cycle, ['DEMO-1', 'DEMO-2', 'DEMO-1']);
  assert.deepEqual(row(map, 'DEMO-2').cycle, ['DEMO-2', 'DEMO-1', 'DEMO-2']);
  assert.deepEqual([row(map, 'DEMO-3').last, row(map, 'DEMO-3').cycle], [null, ['DEMO-2', 'DEMO-1', 'DEMO-2']]);
});
