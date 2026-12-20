import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hookState, liveState, noteHook, parseSession, sessionKeys, sessionState } from '../lib/sessions.mjs';

const HQ = 'C:\\code\\hq\\workspace';
const line = o => JSON.stringify(o);
const transcript = [
  line({ type: 'queue-operation', timestamp: '2026-11-30T08:00:00.000Z' }),
  line({ type: 'user', cwd: HQ, gitBranch: 'main', timestamp: '2026-11-30T08:00:01.000Z', message: { content: '<system-reminder>ignore me</system-reminder>' } }),
  line({ type: 'user', cwd: HQ, gitBranch: 'main', timestamp: '2026-11-30T08:00:02.000Z', message: { content: 'Implement the plan' } }),
  line({ type: 'user', timestamp: '2026-11-30T08:00:03.000Z', message: { content: '<system-reminder>linked sessions</system-reminder>\nNow run the tests' } }),
  line({ type: 'user', timestamp: '2026-11-30T08:00:04.000Z', message: { content: [{ type: 'tool_result', content: 'ok' }] } }),
  line({ type: 'assistant', timestamp: '2026-11-30T08:05:00.000Z', message: { content: [
    { type: 'text', text: 'Bumping hub.' },
    { type: 'tool_use', name: 'Edit', input: { file_path: 'C:\\code\\demo\\_worktrees\\DEMO-4094-billing\\pom.xml' } },
    { type: 'tool_use', name: 'Edit', input: { file_path: `${HQ}\\sprint-57\\DEMO-4061.md` } },
    { type: 'tool_use', name: 'Bash', input: { command: 'git -C "C:\\\\code\\\\demo\\\\_worktrees\\\\DEMO-4123-gui" status' } },
  ] } }),
  line({ type: 'assistant', isSidechain: true, timestamp: '2026-11-30T08:06:00.000Z', message: { content: [{ type: 'text', text: 'subagent' }] } }),
  line({ type: 'custom-title', customTitle: 'DEMO-4094: update hub consumers' }),
  '{"type":"assistant","message":{"content":[{"type":"te', // half-written last line
].join('\n');

test('parseSession: title, prompts, last text, files, time range', () => {
  const s = parseSession(transcript, 'abc');
  assert.equal(s.title, 'DEMO-4094: update hub consumers');
  assert.equal(s.firstPrompt, 'Implement the plan');
  assert.equal(s.lastPrompt, 'Now run the tests'); // reminder stripped, tool results skipped
  assert.equal(s.lastText, 'Bumping hub.'); // sidechain text ignored
  assert.equal(s.startedAt, '2026-11-30T08:00:00.000Z');
  assert.equal(s.lastAt, '2026-11-30T08:06:00.000Z');
  assert.equal(s.files.length, 3);
});

test('sessionKeys: title + work outside HQ link, plan edits in HQ do not', () => {
  const keys = sessionKeys(parseSession(transcript, 'abc'), HQ);
  assert.equal(keys.get('4094'), 'title');
  assert.equal(keys.get('4123'), 'edits'); // JSON-escaped path in a shell command
  assert.ok(!keys.has('4061')); // only edited the plan file in the HQ folder
});

test('sessionKeys: prompt prefix links, a mention inside the prompt does not', () => {
  assert.equal(sessionKeys({ firstPrompt: 'DEMO-4094: work on this ticket', files: [] }, HQ).get('4094'), 'prompt');
  assert.equal(sessionKeys({ firstPrompt: 'Plan DEMO-4094 and DEMO-4109', files: [] }, HQ).size, 0);
});

test('parseSession: turn state, pending tool, last build; sessionState', () => {
  const at = '2026-11-30T09:00:00.000Z', now = Date.parse(at);
  const t = (...os) => os.map(o => line({ timestamp: at, ...o })).join('\n');
  const bash = { type: 'assistant', message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'mvn verify' } }] } };
  const result = out => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'u1', content: out }] } });
  const done = { type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] } };

  const pending = parseSession(t(bash), 'p');
  assert.deepEqual([pending.turn, pending.pendingTool], ['tool', 'Bash']);
  assert.equal(sessionState(pending, now + 30_000), 'working');
  assert.equal(sessionState(pending, now + 5 * 60_000), 'approval');

  const failed = parseSession(t(bash, result([{ type: 'text', text: '[INFO] BUILD SUCCESS\n...\n[INFO] BUILD FAILURE' }]), done), 'f');
  assert.deepEqual(failed.lastBuild, { ok: false, at, command: 'mvn verify' });
  assert.equal(failed.turn, 'ended');
  assert.equal(sessionState(failed, now + 1000), 'waiting');
  assert.equal(sessionState(failed, now + 13 * 3600_000), 'idle');

  const gradle = parseSession(t(bash, result('BUILD SUCCESSFUL in 3s')), 'g');
  assert.deepEqual([gradle.lastBuild.ok, gradle.turn], [true, 'running']);
  assert.equal(sessionState(gradle, now + 5 * 60_000), 'idle'); // silent mid-turn, nothing pending

  const stopped = parseSession(t(bash, { type: 'user', message: { content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } }), 's');
  assert.equal(stopped.turn, 'ended');
});

test('sessionKeys: branch and folder', () => {
  assert.equal(sessionKeys({ gitBranch: 'bugfix/DEMO-4109', cwd: 'C:\\x', files: [] }, HQ).get('4109'), 'branch');
  assert.equal(sessionKeys({ cwd: 'C:\\code\\demo\\_worktrees\\DEMO-4122-payment', files: [] }, HQ).get('4122'), 'folder');
});

test('token usage: per local day, one count per message id (its content blocks repeat the usage)', async () => {
  const { parseSession, sumUsage, usageTotal } = await import('../lib/sessions.mjs');
  const u = (id, ts, out) => JSON.stringify({ type: 'assistant', timestamp: ts, message: { id, content: [], usage: { input_tokens: 1, output_tokens: out, cache_creation_input_tokens: 10, cache_read_input_tokens: 100 } } });
  const text = [u('m1', '2026-12-01T10:00:00', 5), u('m1', '2026-12-01T10:00:01', 5), u('m2', '2026-12-02T10:00:00', 7),
    JSON.stringify({ type: 'assistant', isSidechain: true, timestamp: '2026-12-02T11:00:00', message: { id: 'm3', content: [], usage: { output_tokens: 3 } } })].join('\n');
  const s = parseSession(text, 'x');
  assert.deepEqual(s.usage, {
    '2026-12-01': { input: 1, output: 5, cacheWrite: 10, cacheRead: 100 },
    '2026-12-02': { input: 1, output: 10, cacheWrite: 10, cacheRead: 100 },
  });
  assert.deepEqual(sumUsage([s.usage, s.usage], '2026-12-02'), { '2026-12-02': { input: 2, output: 20, cacheWrite: 20, cacheRead: 200 } });
  assert.deepEqual(usageTotal(s.usage), { input: 2, output: 15, cacheWrite: 20, cacheRead: 200, total: 237, usd: 0 });
});

test('token usage: ≈ $ per message by its model', async () => {
  const { parseSession, usageTotal } = await import('../lib/sessions.mjs');
  const { usdOf } = await import('../lib/prices.mjs');
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`);
  near(usdOf('claude-opus-5-5', { input: 1e6 }), 4);
  near(usdOf('claude-opus-5-5', { output: 1e6, cacheWrite: 1e6, cacheRead: 1e6 }), 20 + 5 + 0.2);
  near(usdOf('claude-opus-5-5', { cacheWrite: 3e6, cacheWrite1h: 2e6 }), 5 + 2 * 8, '1-hour cache writes cost 2 × input');
  near(usdOf('claude-haiku-4-5-20251001', { input: 1e6 }), 1, 'a dated id');
  near(usdOf('us.anthropic.claude-sonnet-5-5', { input: 1e6 }), 2, 'a cloud id');
  near(usdOf('claude-opus-5', { input: 1e6 }), 5, 'Opus 5 is not priced as Opus 5.5');
  near(usdOf('claude-fable-5', { cacheRead: 1e6 }), 1);
  near(usdOf('claude-fable-5-2', { cacheRead: 1e6 }), 0.2);
  near(usdOf('claude-unknown-9', { input: 1e6 }), usdOf('claude-opus-5-5', { input: 1e6 }));
  assert.equal(usdOf(undefined, { input: 1e6 }), 0);
  assert.equal(usdOf('<synthetic>', { input: 1e6 }), 0);

  const line = (id, model, input) => JSON.stringify({ type: 'assistant', timestamp: '2026-12-01T10:00:00', message: { id, model, content: [], usage: { input_tokens: input } } });
  const s = parseSession([line('m1', 'claude-opus-5-5', 1e6), line('m2', 'claude-haiku-4-5', 2e6), line('m4', '<synthetic>', 0), line('m5', 'claude-opus-5-5', 0)].join('\n'), 'x');
  assert.deepEqual(s.models, ['claude-opus-5-5', 'claude-haiku-4-5'], 'each model once, none Claude Code wrote itself');
  near(s.usage['2026-12-01'].usd, 4 + 2);
  near(usageTotal(s.usage).usd, 6);

  const cached = JSON.stringify({ type: 'assistant', timestamp: '2026-12-01T10:00:00', message: { id: 'm3', model: 'claude-opus-5-5', content: [],
    usage: { cache_creation_input_tokens: 3e6, cache_creation: { ephemeral_5m_input_tokens: 1e6, ephemeral_1h_input_tokens: 2e6 } } } });
  const c = parseSession(cached, 'y').usage['2026-12-01'];
  assert.equal(c.cacheWrite, 3e6);
  near(c.usd, 5 + 16);
});

test('noteHook: hook events → live state; other events and bad ids say nothing', () => {
  const at = Date.parse('2026-12-01T10:00:00.000Z');
  const note = (p, id = 'h-1') => noteHook({ session_id: id, ...p }, at);
  assert.equal(note({ hook_event_name: 'SessionStart', source: 'resume' }), null, 'resuming is not Claude waiting for you');
  assert.equal(note({ hook_event_name: 'UserPromptSubmit' }), 'working');
  assert.equal(note({ hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' }), 'approval');
  assert.deepEqual(hookState('h-1'), { state: 'approval', at, event: 'Notification', message: 'Claude needs your permission to use Bash' });
  assert.equal(note({ hook_event_name: 'Notification', message: 'Claude needs your permission to use Edit' }), 'approval');
  assert.equal(note({ hook_event_name: 'Notification', notification_type: 'idle_prompt', message: 'Claude is waiting for your input' }), 'waiting');
  assert.equal(note({ hook_event_name: 'Notification', message: 'Claude is waiting for your input' }), 'waiting');
  assert.equal(note({ hook_event_name: 'Notification', notification_type: 'elicitation_dialog', message: 'MCP server needs input' }), 'approval');
  assert.equal(note({ hook_event_name: 'Notification', notification_type: 'auth_success', message: 'x' }), null);
  assert.equal(note({ hook_event_name: 'Stop' }), 'waiting');
  assert.equal(note({ hook_event_name: 'SessionEnd', reason: 'prompt_input_exit' }), 'idle');
  assert.equal(note({ hook_event_name: 'PreToolUse' }), null);
  assert.equal(note({ hook_event_name: 'Stop' }, '../x'), null);
  assert.equal(note({ hook_event_name: 'Stop' }, 'x'.repeat(65)), null);
  assert.equal(noteHook({ session_id: 'h-1', hook_event_name: 7 }, at), null);
  assert.equal(hookState('h-1').state, 'idle');
  assert.equal(note({ hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'p'.repeat(400) }, 'h-2'), 'approval');
  assert.equal(hookState('h-2').message.length, 300);
});

test('sessionState: a hook newer than the transcript decides; a turn a hook started stays working through a quiet tool call', () => {
  const at = Date.parse('2026-12-01T10:00:00.000Z'), iso = ms => new Date(ms).toISOString(), min = 60_000;
  const tool = { id: 'x', turn: 'tool', lastAt: iso(at) };
  const working = { state: 'working', at: at - 1000 };
  assert.equal(sessionState(tool, at + 30_000, { state: 'approval', at: at + 1000 }), 'approval');
  assert.equal(liveState(tool, at + 30_000, { state: 'approval', at: at + 1000 }), 'approval');
  assert.equal(sessionState(tool, at + 20 * min, working), 'working', 'a long build');
  assert.equal(sessionState(tool, at + 5 * min), 'approval', 'no hooks: silence still means approval');
  assert.equal(sessionState({ ...tool, turn: 'ended' }, at + 1000, working), 'waiting');
  assert.equal(sessionState({ ...tool, turn: 'ended' }, at + 1000, { state: 'working', at: at + 500 }), 'working', 'a prompt just submitted');
  assert.equal(sessionState(tool, at + 13 * 3600_000, { state: 'waiting', at: at + 1000 }), 'idle', 'a hook older than 12 h is ignored');
});

test('sessionState: an answered permission prompt is not shown as certain; nothing hears it being answered', () => {
  const at = Date.parse('2026-12-01T10:00:00.000Z'), iso = ms => new Date(ms).toISOString(), min = 60_000;
  const tool = { id: 'x', turn: 'tool', lastAt: iso(at) };
  const prompt = { state: 'approval', at: at + 5000 };
  assert.equal(sessionState(tool, at + 10 * min, prompt), 'approval');
  assert.equal(liveState(tool, at + 10 * min, prompt), null, 'after 2 min it is the transcript\'s guess again ("approval?")');
});

test('sessionState: silence means approval again when no hook said the turn is running', () => {
  const at = Date.parse('2026-12-01T10:00:00.000Z'), iso = ms => new Date(ms).toISOString(), min = 60_000;
  const parallel = { id: 'x', turn: 'tool', lastAt: iso(at + 10_000) };
  assert.equal(sessionState(parallel, at + 10 * min, { state: 'approval', at }), 'approval', 'a parallel tool result came in after the prompt');
  const resumedByHand = { id: 'x', turn: 'tool', lastAt: iso(at + 5 * min) };
  assert.equal(sessionState(resumedByHand, at + 15 * min, { state: 'idle', at }), 'approval', 'resumed without hooks after SessionEnd');
});

test('sessionState: a session that died without SessionEnd stops being working', () => {
  const at = Date.parse('2026-12-01T10:00:00.000Z'), iso = ms => new Date(ms).toISOString(), min = 60_000;
  const running = { id: 'x', turn: 'running', lastAt: iso(at) };
  assert.equal(sessionState(running, at + 4 * min, { state: 'working', at: at + 1000 }), 'working', 'still thinking');
  assert.equal(sessionState(running, at + 6 * 60 * min, { state: 'working', at: at + 1000 }), 'idle');
  const tool = { id: 'x', turn: 'tool', lastAt: iso(at + 5000) };
  assert.equal(sessionState(tool, at + 6 * 60 * min, { state: 'working', at }), 'approval');
});

test('parseSession: the minutes with a line, and those where you typed a prompt, whatever the order of the lines', () => {
  const t = (type, hhmmss, content) => line({ type, timestamp: `2026-12-11T${hhmmss}.000Z`, message: { content } });
  const s = parseSession([t('user', '09:00:05', 'DEMO-1: start'), t('assistant', '09:03:30', [{ type: 'text', text: 'ok' }]),
    t('assistant', '09:02:10', [{ type: 'text', text: 'a late line' }]), t('user', '09:03:59', [{ type: 'tool_result', content: 'ok' }]),
    t('user', '09:04:00', '<system-reminder>not typed</system-reminder>'),
    line({ type: 'user', isCompactSummary: true, timestamp: '2026-12-11T09:05:00.000Z', message: { content: 'This session is being continued from a previous conversation.' } })].join('\n'), 'm');
  const at = hhmm => Date.parse(`2026-12-11T${hhmm}:00Z`) / 60_000;
  assert.deepEqual([...s.minutes].sort(), [at('09:00'), at('09:02'), at('09:03'), at('09:04'), at('09:05')]);
  assert.deepEqual([...s.prompts], [at('09:00')], 'nobody typed the summary of a compacted conversation');
});
