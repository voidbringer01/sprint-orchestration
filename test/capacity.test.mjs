import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePlan } from '../lib/parse.mjs';
import { capacityNote, isTeam, parseSlots, reviewCapacity, reviewTeamsOf } from '../lib/capacity.mjs';

const ticket = (key, lines = [], status = 'in progress') => ({ key, plan: parsePlan(`# ${key}: work\n\n- **Status:** ${status}\n${lines.map(l => `- **${l}\n`).join('')}\n## Goal\nx\n`) });
const MON = '2026-12-14', FRI = '2026-12-18';

test('three export PRs need the same data team on Friday: two of them wait for a slot', () => {
  const tickets = [ticket('DEMO-1'), ticket('DEMO-2'), ticket('DEMO-3')];
  const owners = { 'DEMO-1': ['@acme/data'], 'DEMO-2': ['@acme/data', '@linus'], 'DEMO-3': ['@ACME/data'] };
  const cap = reviewCapacity(tickets, { owners, slots: parseSlots('@acme/data: Fri 1'), release: FRI, today: MON });
  assert.deepEqual(cap.days, ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']);
  const [data] = cap.teams;
  assert.equal(data.team, '@acme/data');
  assert.deepEqual(data.cells.at(-1), { date: FRI, weekday: 'Fri', arrive: ['DEMO-1', 'DEMO-2', 'DEMO-3'], slots: 1, waiting: 2 });
  assert.equal(data.peak, 2);
  assert.deepEqual(cap.tickets.map(t => t.from), ['CODEOWNERS', 'CODEOWNERS', 'CODEOWNERS']);
  assert.deepEqual(capacityNote(cap, 'DEMO-2'), { key: 'DEMO-2', day: FRI, weekday: 'Fri',
    short: [{ team: '@acme/data', entered: true, arrive: ['DEMO-1', 'DEMO-2', 'DEMO-3'], slots: 1, waiting: 2 }] });
  const enough = reviewCapacity(tickets, { owners, slots: parseSlots('@acme/data: Fri 3'), release: FRI, today: MON });
  assert.equal(capacityNote(enough, 'DEMO-2'), null, 'enough slots: no note');
});

test('ownership does not imply availability: a code owner team without slots has none', () => {
  const cap = reviewCapacity([ticket('DEMO-1')], { owners: { 'DEMO-1': ['@acme/web'] }, slots: parseSlots('@acme/data: Mon 5, Fri 5'), release: FRI, today: MON });
  const [web] = cap.teams;
  assert.equal(web.entered, false);
  assert.deepEqual(web.cells.map(c => c.slots), [0, 0, 0, 0, 0]);
  assert.equal(web.cells.at(-1).waiting, 1);
  assert.equal(capacityNote(cap, 'DEMO-1').short[0].entered, false);
});

test('slots carry: a review that waits on Thursday is taken by a free slot on Friday', () => {
  const tickets = [ticket('DEMO-1', ['Needed by:** 2026-12-17']), ticket('DEMO-2', ['Needed by:** 2026-12-17'])];
  const cap = reviewCapacity(tickets, { owners: { 'DEMO-1': ['@acme/data'], 'DEMO-2': ['@acme/data'] }, slots: parseSlots('@acme/data: Thu 1, Fri 1'), release: FRI, today: MON });
  assert.deepEqual(cap.teams[0].cells.slice(-1).map(c => c.waiting), [1], 'cut at the last arrival day');
  const longer = reviewCapacity([...tickets, ticket('DEMO-3', ['Review team:** @acme/other'])],
    { owners: { 'DEMO-1': ['@acme/data'], 'DEMO-2': ['@acme/data'] }, slots: parseSlots('@acme/data: Thu 1, Fri 1'), release: FRI, today: MON });
  assert.deepEqual(longer.teams.find(t => t.team === '@acme/data').cells.slice(-2).map(c => c.waiting), [1, 0]);
});

test('the day: in review is today, a passed day counts today as late, Buffer moves it earlier, a ticket it blocks can pull it earlier', () => {
  const tickets = [
    ticket('DEMO-1', ['Review team:** @acme/data'], 'PR'),
    ticket('DEMO-2', ['Review team:** @acme/data', 'Needed by:** 2026-12-10']),
    ticket('DEMO-3', ['Review team:** @acme/data', 'Buffer:** 2 days']),
    ticket('DEMO-4', ['Review team:** @acme/data']),
    ticket('DEMO-5', ['Review team:** @acme/web', 'Blocked by:** DEMO-4', 'Estimate:** 3 days']),
  ];
  const cap = reviewCapacity(tickets, { release: FRI, today: MON });
  const day = key => cap.tickets.find(t => t.key === key);
  assert.deepEqual([day('DEMO-1').day, day('DEMO-1').late], [MON, false]);
  assert.deepEqual([day('DEMO-2').day, day('DEMO-2').late], [MON, true]);
  assert.equal(day('DEMO-3').day, '2026-12-16');
  assert.equal(day('DEMO-4').day, '2026-12-15');
  assert.equal(day('DEMO-5').day, FRI);
  assert.equal(day('DEMO-1').from, 'plan');
});

test('a ticket with no team, or no date, is named and not guessed; done tickets are left out', () => {
  const tickets = [ticket('DEMO-1'), ticket('DEMO-2', ['Review team:** @acme/data']), ticket('DEMO-3', ['Review team:** @acme/data'], 'Done')];
  const cap = reviewCapacity(tickets, { owners: { 'DEMO-1': ['@linus', 'privacy@example.com'] }, today: MON });
  assert.deepEqual(cap.unknown.map(u => [u.key, u.missing]), [['DEMO-1', 'team'], ['DEMO-2', 'date']]);
  assert.deepEqual(cap.teams, []);
  assert.deepEqual(capacityNote(cap, 'DEMO-1'), { key: 'DEMO-1', title: 'work', missing: 'team' });
});

test('a weekend today starts on Monday', () => {
  const cap = reviewCapacity([ticket('DEMO-1', ['Review team:** @acme/data'], 'PR')], { release: FRI, today: '2026-12-12' });
  assert.deepEqual(cap.days, [MON]);
  assert.equal(cap.tickets[0].late, false);
});

test('slots parse per team and working day; anything else is refused', () => {
  assert.deepEqual(parseSlots(' @Acme/Data: mon 1, Friday 2 ; @acme/web: Tue 3 '), { '@acme/data': { Mon: 1, Fri: 2 }, '@acme/web': { Tue: 3 } });
  assert.deepEqual(parseSlots(''), {});
  assert.throws(() => parseSlots('@linus: Mon 1'), /not a team/);
  assert.throws(() => parseSlots('@acme/data: Sat 1'), /working day/);
  assert.throws(() => parseSlots('@acme/data Mon 1'), /not a team/);
  assert.equal(isTeam('privacy@example.com'), false);
  assert.deepEqual(reviewTeamsOf(parsePlan('# x\n\n- **Review team:** @acme/data, @linus\n')), ['@acme/data']);
});
