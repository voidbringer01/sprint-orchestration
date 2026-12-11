import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'hq-projects-'));
process.env.CLAUDE_PROJECTS = root;
const { listSessions, parseSession, warmSessions } = await import('../lib/sessions.mjs');

test('listSessions reads a growing transcript by its new lines and ends up equal to a full parse', () => {
  try {
    mkdirSync(join(root, 'C--x'));
    const file = join(root, 'C--x', 'abc.jsonl');
    const at = new Date().toISOString();
    const lines = [
      { type: 'custom-title', timestamp: at, customTitle: 'DEMO-1: grow' },
      { type: 'user', timestamp: at, message: { content: 'DEMO-1: start — ünïcode' } },
      { type: 'assistant', timestamp: at, message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'mvn verify' } }] } },
      { type: 'user', timestamp: at, message: { content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'BUILD SUCCESS' }] } },
      { type: 'assistant', timestamp: at, message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'done' }] } },
    ].map(o => JSON.stringify(o) + '\n').join('');
    const cut = lines.indexOf('ünïcode') + 2; // mid-line and mid-character
    const bump = n => utimesSync(file, new Date(), new Date(Date.now() + n * 1000));
    writeFileSync(file, lines.slice(0, cut)); bump(1);
    const first = listSessions(0).find(s => s.id === 'abc');
    assert.equal(first.title, 'DEMO-1: grow');
    assert.equal(first.firstPrompt, null); // the half-written line is not read yet
    appendFileSync(file, lines.slice(cut)); bump(2);
    const grown = listSessions(0).find(s => s.id === 'abc');
    assert.deepEqual(grown, parseSession(lines, 'abc'));
    assert.deepEqual([grown.firstPrompt, grown.turn, grown.lastBuild.ok], ['DEMO-1: start — ünïcode', 'ended', true]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('warmSessions reads big transcripts in chunks without blocking, then listSessions equals a full parse', async () => {
  try {
    mkdirSync(join(root, 'C--y'), { recursive: true });
    const file = join(root, 'C--y', 'big.jsonl');
    const at = new Date().toISOString();
    const line = o => JSON.stringify(o) + '\n';
    const filler = Array.from({ length: 9000 }, (_, i) => line({ type: 'assistant', timestamp: at, message: { id: `m${i}`, content: [{ type: 'text', text: 'x'.repeat(1000) }] } })).join('');
    const whole = line({ type: 'custom-title', timestamp: at, customTitle: 'DEMO-2: big' }) + filler
      + line({ type: 'assistant', timestamp: at, message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'last' }] } });
    writeFileSync(file, whole + '{"type":"user","timestamp":"' + at + '","mess');
    assert.ok(whole.length > 8 << 20, 'more than two chunks');
    let ticks = 0;
    const counter = setInterval(() => ticks++, 0);
    const warm = warmSessions(0);
    assert.deepEqual(listSessions(0).filter(s => s.id === 'big'), [], 'not read yet: answered from what is cached');
    await warm;
    clearInterval(counter);
    assert.ok(ticks > 0, 'timers ran while it read');
    const got = listSessions(0).find(s => s.id === 'big');
    assert.deepEqual(got, parseSession(whole, 'big'), 'the unfinished last line is left for later');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
