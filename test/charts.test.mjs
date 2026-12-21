import { test } from 'node:test';
import assert from 'node:assert/strict';
import { budgetBar, dayBars, flowBars } from '../public/ws/sprint/charts.js';

const widths = html => [...html.matchAll(/class="viz-(\w+)" style="width:([\d.]+)%" title="([^"]+)"/g)].map(m => m.slice(1));

test('Flow bars share one scale, name each stretch and explain only the colours in use', () => {
  const html = flowBars([
    { key: 'DEMO-1', title: 'Slow', working: 4, pickup: 3, review: 0, waits: [{ reason: 'customer: <file>', days: 1 }], unknown: 0, age: 8, biggest: { phase: 'working', days: 4 } },
    { key: 'DEMO-2', title: 'Quick', working: 2, cycle: 2, biggest: { phase: 'working', days: 2 } },
  ]);
  assert.deepEqual(widths(html), [['working', '50.0', 'Working: 4 d'], ['pickup', '37.5', 'Waiting for review: 3 d'],
    ['marked', '12.5', 'customer: &lt;file&gt;: 1 d'], ['working', '25.0', 'Working: 2 d']]);
  assert.deepEqual([...html.matchAll(/<li><i class="viz-(\w+)"/g)].map(m => m[1]), ['working', 'pickup', 'marked']);
  assert.match(html, /<b>8 d<\/b> so far/);
  assert.match(html, /<b>2 d<\/b> <span/);
});

test('Usage has a bar for every day of the sprint, also those without usage, and marks the selected one', () => {
  const day = output => ({ input: 0, output, cacheWrite: 0, cacheRead: 0 });
  const html = dayBars({ '2026-12-14': day(500), '2026-12-16': day(2000) }, '2026-12-13', '2026-12-16', '2026-12-14');
  assert.deepEqual([...html.matchAll(/data-day="([\d-]+)" aria-pressed="(\w+)"/g)].map(m => m.slice(1)),
    [['2026-12-13', 'false'], ['2026-12-14', 'true'], ['2026-12-15', 'false'], ['2026-12-16', 'false']]);
  assert.deepEqual([...html.matchAll(/height:([\d.]+)px/g)].map(m => Number(m[1])), [0, 25, 0, 100]);
  assert.equal([...html.matchAll(/ disabled>/g)].length, 2);
});

test('A budget bar stops at its end and says in words when the budget is over', () => {
  assert.match(budgetBar({ usd: 1.5, budgetUsd: 1, level: 'over' }), /width:100\.0%.*\$1\.50 of \$1 · over budget/s);
  assert.match(budgetBar({ usd: 0.2, budgetUsd: 1, level: null }), /width:20\.0%.*\$0\.20 of \$1<\/small>/s);
});
