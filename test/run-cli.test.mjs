import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { argsOf, claudeStream, flagOf, outcome, runCli } from '../lib/agents/run-cli.mjs';

test('only a write run gets Edit and Write, and no agent gets a shell', () => {
  const read = argsOf({ id: 'claude' }, 0.5, 'haiku', '--resume', false), write = argsOf({ id: 'claude' }, 0.5, '', '--resume', true);
  assert.equal(read[read.indexOf('--tools') + 1], 'Read,Grep,Glob');
  assert.ok(!read.includes('--allowedTools'));
  assert.equal(read[read.indexOf('--max-budget-usd') + 1], '0.5');
  assert.equal(read[read.indexOf('--model') + 1], 'haiku');
  assert.equal(write[write.indexOf('--tools') + 1], 'Read,Grep,Glob,Edit,Write');
  assert.equal(write[write.indexOf('--allowedTools') + 1], 'Edit,Write');
  assert.ok(!write.includes('--model'));
  const codex = argsOf({ id: 'codex' }, 0.5), copilot = argsOf({ id: 'copilot' }, 0.5, '', '--session-id');
  assert.equal(codex[codex.indexOf('--sandbox') + 1], 'read-only');
  assert.match(copilot.join(' '), /^--session-id 00000000-\S+ --available-tools view grep glob --allow-tool view grep glob --disable-builtin-mcps/);
  assert.doesNotMatch([...read, ...write, ...codex, ...copilot].join(' '), /bash|allow-all|yolo|bypass|workspace-write/i);
});

test('a demo script comes first, and only a real Copilot is asked for its flag', async () => {
  assert.equal(argsOf({ id: 'codex', demo: 'fake.mjs' }, 1)[0], 'fake.mjs');
  assert.equal(await flagOf({ id: 'claude', cli: 'missing' }), '--resume');
  assert.equal(await flagOf({ id: 'copilot', cli: 'missing', demo: 'fake.mjs' }), '--resume');
});

test('Claude stream keeps only the final result and structured provider signal', async () => {
  const signals = [];
  const stream = claudeStream(signal => signals.push(signal));
  stream.accept('{"type":"assistant","message":"private"}\n{"type":"rate_limit_');
  stream.accept('event","rate_limit_info":{"status":"rejected","resetsAt":30}}\n{"type":"result","result":"done"}\n{"type":"system"}');
  assert.deepEqual(stream.finish(), { stdout: '{"type":"result","result":"done"}', quota: { rejected: true, until: 30000 } });
  assert.deepEqual(signals.at(-1), { rejected: true, until: 30000 });
});

test('a run whose real cost is not known counts with its whole limit', () => {
  const at = (agent, out) => {
    const { ok, error, costUsd, costUnknown = false } = outcome(agent, { stdout: '', stderr: '', stopped: null, code: 0, ...out }, { runUsd: 0.5, timeoutMs: 120_000 });
    return [ok, error, costUsd, costUnknown];
  };
  const claude = (record, out) => at('claude', { stdout: JSON.stringify(record), ...out });
  assert.deepEqual(claude({ result: 'done', total_cost_usd: 0.1 }), [true, null, 0.1, false]);
  assert.deepEqual(claude({ result: 'done', total_cost_usd: 0 }), [true, null, 0, false]);
  for (const total_cost_usd of [undefined, -1, '0.1']) assert.deepEqual(claude({ result: 'done', total_cost_usd }), [true, null, 0.5, true]);
  assert.deepEqual(claude({ subtype: 'error_max_budget_usd', total_cost_usd: 0.52 }), [false, 'Stopped at the limit of $0.50 per run without an answer.', 0.52, false]);
  assert.deepEqual(claude({ is_error: true, result: 'Please log in', total_cost_usd: 0 }), [false, 'Please log in', 0, false]);
  assert.deepEqual(claude({ result: 'done', total_cost_usd: 0.1 }, { stopped: 'user' }), [false, 'Stopped by you', 0.5, true]);
  assert.deepEqual(claude({ result: 'done', total_cost_usd: 0.1 }, { stopped: 'timeout' }), [false, 'Stopped after 2 minutes without an answer.', 0.5, true]);
  assert.deepEqual(at('claude', { stderr: 'socket closed', code: 1 }), [false, 'socket closed', 0.5, true]);
  assert.equal(at('claude', { stderr: "error: unknown option '--restricted'", code: 1 })[2], 0, 'it never started');
});

test('the answer of Codex and Copilot, and why there is none', () => {
  const at = (agent, out) => {
    const { ok, result, error, costUsd } = outcome(agent, { stdout: '', stderr: '', stopped: null, code: 0, ...out }, { runUsd: 0.5, timeoutMs: 1 });
    return [ok, result, error, costUsd];
  };
  const events = (...list) => ({ stdout: list.map(e => JSON.stringify(e)).join('\n') });
  const said = text => ({ type: 'item.completed', item: { type: 'agent_message', text } });
  assert.deepEqual(at('codex', events({ type: 'error', message: 'retrying' }, said('first'), said('last'), { type: 'turn.completed' })), [true, 'last', null, 0.5]);
  assert.deepEqual(at('codex', events(said('half'), { type: 'turn.failed', error: { message: 'quota' } })), [false, null, 'quota', 0.5]);
  assert.deepEqual(at('codex', {}), [false, null, 'Codex ended without an answer.', 0.5]);
  assert.deepEqual(at('copilot', { stdout: 'yes\n' }), [true, 'yes', null, 0.5]);
  assert.deepEqual(at('copilot', { stdout: 'half', code: 3 }), [false, null, 'half', 0.5]);
  assert.deepEqual(at('copilot', { stderr: 'spawn ENOENT', code: 1 }), [false, null, 'spawn ENOENT', 0]);
});

test('the CLI gets the prompt on stdin, and a stopped one says who stopped it', async () => {
  const run = (code, timeoutMs = 20_000) => runCli(process.execPath, ['-e', code], { cwd: tmpdir(), prompt: 'Why "this" & that?', timeoutMs });
  const out = await run('process.stdin.pipe(process.stdout); process.exitCode = 3').done;
  assert.deepEqual([out.stdout, out.stopped, out.code], ['Why "this" & that?', null, 3]);
  const hanging = run('setInterval(() => {}, 1000)');
  assert.deepEqual(await Promise.all([hanging.stop(), hanging.stop()]), [true, false], 'stopped only once');
  assert.equal((await hanging.done).stopped, 'user');
  assert.equal((await run('setInterval(() => {}, 1000)', 300).done).stopped, 'timeout');
});
