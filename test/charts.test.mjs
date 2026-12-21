import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flowBars } from '../public/ws/sprint/charts.js';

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
