// Codex and Copilot transcripts read into the same session rows as Claude Code's, and linked to what HQ started.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { needsPwsh } from './pwsh.mjs';

const root = mkdtempSync(join(tmpdir(), 'hq-agents-'));
after(() => rmSync(root, { recursive: true, force: true }));
Object.assign(process.env, { CLAUDE_PROJECTS: join(root, 'claude'), CODEX_SESSIONS: join(root, 'codex'), COPILOT_SESSIONS: join(root, 'copilot') });
const { RUN_PREFIX, listSessions, sessionState, usageTotal } = await import('../lib/sessions.mjs');
const { createSessionViews } = await import('../lib/services/sessions.mjs');
const { promptHash } = await import('../lib/agents/index.mjs');
const { mcpFile } = await import('../lib/setup.mjs');

const now = Date.now(), at = s => new Date(now + s * 1000).toISOString();
function put(file, lines) {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, lines.map(l => JSON.stringify(l) + '\n').join(''));
}
const codexFile = id => join(root, 'codex', '2026', '12', '19', `rollout-2026-12-19T10-00-00-${id}.jsonl`);
const codex = (second, type, payload) => ({ timestamp: at(second), type, payload });
const item = (second, type, more) => codex(second, 'event_msg', { type: 'item_completed', item: { type, ...more } });
const total = (second, input, cached, output) => codex(second, 'event_msg', { type: 'token_count', info: { total_token_usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output, total_tokens: input + output } } });
const copilot = (second, type, data) => ({ timestamp: at(second), type, data });
const only = agent => listSessions(0, { agents: [agent] });

test('a Codex transcript: prompt, reply, files, build, state and tokens; a subagent bills to its parent', () => {
  const id = randomUUID(), child = randomUUID();
  put(codexFile(id), [
    codex(-60, 'session_meta', { id, cwd: 'C:\\code\\api', originator: 'codex_cli_rs', source: 'cli', git: { branch: 'feature/DEMO-7' } }),
    codex(-60, 'turn_context', { model: 'gpt-6.3-astra', cwd: 'C:\\code\\api' }),
    codex(-59, 'event_msg', { type: 'task_started' }),
    item(-59, 'UserMessage', { content: [{ type: 'text', text: 'DEMO-7: fix it' }] }),
    codex(-58, 'response_item', { type: 'function_call', name: 'exec', call_id: 'c1' }),
  ]);
  assert.deepEqual([only('codex')[0].turn, only('codex')[0].pendingTool], ['tool', 'exec']);
  put(codexFile(id), [
    codex(-50, 'response_item', { type: 'function_call_output', call_id: 'c1' }),
    item(-50, 'CommandExecution', { command: ['pwsh.exe', '-Command', 'mvn -q verify'], aggregated_output: '[INFO] BUILD SUCCESS' }),
    item(-49, 'FileChange', { changes: { 'C:\\code\\api\\A.java': {} } }),
    item(-48, 'AgentMessage', { content: [{ type: 'text', text: 'Done' }] }),
    total(-48, 1000, 600, 100), total(-47, 1000, 600, 100), total(-46, 3000, 2000, 300),
    codex(-45, 'event_msg', { type: 'task_complete' }),
  ]);
  put(codexFile(child), [codex(-50, 'session_meta', { id: child, parent_thread_id: id, cwd: 'C:\\code\\api', source: { subagent: {} } }), codex(-50, 'turn_context', { model: 'gpt-6.3-astra' }), total(-49, 10, 0, 1)]);

  const [s, ...others] = only('codex');
  assert.deepEqual(others, [], 'the subagent is no session of its own');
  assert.deepEqual([s.agent, s.id, s.gitBranch, s.firstPrompt, s.lastText, s.files, s.lastBuild.ok, s.lastBuild.command, s.entrypoint],
    ['codex', id, 'feature/DEMO-7', 'DEMO-7: fix it', 'Done', ['C:\\code\\api\\A.java'], true, 'mvn -q verify', 'cli']);
  assert.equal(sessionState(s, now), 'waiting');
  assert.deepEqual(s.models, ['gpt-6.3-astra']);
  const u = usageTotal(s.usage);
  assert.deepEqual([u.input, u.cacheRead, u.output, u.total], [1010, 2000, 301, 3311], 'a repeated total counts once, cached input is not fresh input');
  assert.ok(Math.abs(u.usd - (1010 * 8 + 2000 * 0.4 + 301 * 40) / 1e6) < 1e-9);
  assert.match(listSessions(0, { agents: ['codex'], includeText: true })[0].text(), /fix it[\s\S]*Done/);
});

test('a Copilot transcript: a permission it waits for, the end of a turn, tokens at shutdown; background runs stay out', () => {
  const id = randomUUID(), file = join(root, 'copilot', id, 'events.jsonl');
  put(file, [
    copilot(-60, 'session.start', { context: { cwd: 'C:\\code\\web', branch: 'feature/DEMO-8' } }),
    copilot(-59, 'user.message', { content: 'DEMO-8: add a button', parentAgentTaskId: 't1' }),
    { ...copilot(-58, 'user.message', { content: 'for a subagent', parentAgentTaskId: 't1' }), agentId: 'a1' },
    copilot(-58, 'assistant.message', { content: 'from a subagent', parentToolCallId: 'p', toolRequests: [] }),
    copilot(-57, 'assistant.message', { content: '', toolRequests: [{ toolCallId: 'a' }] }),
    copilot(-57, 'tool.execution_start', { toolCallId: 'a', toolName: 'edit', arguments: { path: 'C:\\code\\web\\b.js' } }),
  ]);
  assert.equal(sessionState(only('copilot')[0], now + 5 * 60_000), 'approval');
  put(file, [
    copilot(-50, 'tool.execution_complete', { toolCallId: 'a', result: { content: 'ok' } }),
    copilot(-49, 'assistant.message', { content: 'Added', toolRequests: [] }),
    copilot(-48, 'session.shutdown', { modelMetrics: { 'claude-sonnet-4.6': { usage: { inputTokens: 1000, cacheReadTokens: 400, outputTokens: 50 } } } }),
  ]);
  put(join(root, 'copilot', RUN_PREFIX + id.slice(9), 'events.jsonl'), [copilot(-40, 'user.message', { content: 'a background run' })]);
  const list = only('copilot'), [s] = list;
  assert.equal(list.length, 1);
  assert.deepEqual([s.agent, s.firstPrompt, s.lastPrompt, s.lastText, s.files, sessionState(s, now)], ['copilot', 'DEMO-8: add a button', 'DEMO-8: add a button', 'Added', ['C:\\code\\web\\b.js'], 'waiting']);
  assert.deepEqual(s.models, ['claude-sonnet-4.6']);
  const u = usageTotal(s.usage);
  assert.deepEqual([u.input, u.cacheRead, u.output], [600, 400, 50]);
  assert.ok(Math.abs(u.usd - (600 * 3 + 400 * 0.3 + 50 * 15) / 1e6) < 1e-9, 'priced as claude-sonnet-4-6');
});

test('what HQ started and its transcript are one row; without a hook the prompt finds the Codex session', () => {
  const cwd = 'C:\\code\\shared', prompt = 'DEMO-9: same prompt\r\ntwice', ids = [randomUUID(), randomUUID()], launches = [randomUUID(), randomUUID()];
  ids.forEach((id, i) => put(codexFile(id), [codex(10 + i * 10, 'session_meta', { id, cwd }), item(10 + i * 10, 'UserMessage', { content: [{ type: 'text', text: prompt.replace('\r', '') }] }), codex(11 + i * 10, 'event_msg', { type: 'task_complete' })]));
  const launch = (i, more) => ({ id: 'codex:' + launches[i], agent: 'codex', native: null, key: 'DEMO-9', title: 'Review', cwd, startedAt: at(9 + i * 10), lastAt: at(9 + i * 10),
    state: 'open', active: true, live: false, files: [], tokens: { total: 0 }, usage: {}, why: 'started in HQ', promptHash: promptHash(prompt), ...more });
  const gone = { ...launch(0, { state: 'closed', active: false }), id: 'copilot:' + randomUUID(), agent: 'copilot', native: randomUUID(), promptHash: undefined };
  const on = { claude: true, codex: true, copilot: true };
  const views = createSessionViews({ hq: root, agentOn: id => on[id], launches: () => [launch(0), gone, launch(1, { state: 'closed', active: false })] });
  const sprint = { start: at(-864e2 * 2).slice(0, 10), tickets: [{ key: 'DEMO-9' }] };
  const rows = views.sessionsByKey(sprint).get('9');
  assert.deepEqual(rows.filter(r => r.agent === 'codex').map(r => [r.id, r.native, r.state, r.lastPrompt?.split('\n')[0]]).sort(),
    [['codex:' + launches[0], ids[0], 'waiting', 'DEMO-9: same prompt'], ['codex:' + launches[1], ids[1], 'closed', 'DEMO-9: same prompt']].sort());
  assert.equal(rows.length, 3, 'a launch without a transcript stays too');
  assert.equal(views.allSessions(sprint).filter(s => s.keys.some(k => k.key === 'DEMO-9')).length, 3);
  on.codex = false;
  assert.ok(!views.allSessions(sprint).some(s => ids.includes(s.native)), 'the transcripts of an agent that is off are not read');
});

test('the launcher starts planning read-only and hands HQ\'s tools to Codex and Copilot', { skip: needsPwsh }, () => {
  mkdirSync(join(root, '.config'), { recursive: true });
  const mcp = mcpFile(root, 4777), id = randomUUID(), prompt = join(root, 'p.prompt');
  const fake = (name, help) => { const file = join(root, `${name}.ps1`); writeFileSync(file, `if ($args -contains '--help') { '${help}' } else { ConvertTo-Json -InputObject $args -Compress }`); return file; };
  const run = (...args) => { writeFileSync(prompt, 'Plan it'); return JSON.parse(execFileSync('pwsh.exe', ['-NoProfile', '-File', 'scripts/start-agent.ps1', '-PromptFile', prompt, '-PermissionMode', 'plan', '-McpFile', mcp, ...args], { timeout: 15000 }).toString()); };
  const server = JSON.parse(readFileSync(mcp, 'utf8')).mcpServers['sprint-hq'];
  assert.deepEqual(run('-Codex', fake('codex', 'Usage')), ['--sandbox', 'read-only', '--ask-for-approval', 'on-request', '-c', `mcp_servers.sprint-hq.command='${server.command}'`,
    '-c', `mcp_servers.sprint-hq.args=['${server.args[0]}']`, '-c', "mcp_servers.sprint-hq.env.HQ_PORT='4777'", '--', 'Plan it'].filter(a => a !== '--'));
  assert.deepEqual(run('-Copilot', fake('copilot-new', ' --plan  --session-id <id> '), '-SessionId', id), ['--additional-mcp-config', '@' + mcp, '--plan', '--session-id', id, '-i', 'Plan it']);
  assert.deepEqual(run('-Copilot', fake('copilot-old', '--resume'), '-SessionId', id), ['--additional-mcp-config', '@' + mcp, '--resume', id, '-i', 'Plan it']);
});

test('one scan of the transcripts serves the calls of a page, until a session changes or a second passes', t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const on = { claude: false, codex: true, copilot: false }, started = [];
  const views = createSessionViews({ hq: root, agentOn: id => on[id], launches: () => [...started] });
  const sprint = { start: at(0).slice(0, 10), tickets: [{ key: 'DEMO-31' }] };
  const add = () => { const id = randomUUID(); put(codexFile(id), [codex(10, 'session_meta', { id, cwd: 'C:\\code\\web' }), item(10, 'UserMessage', { content: [{ type: 'text', text: 'DEMO-31: go' }] })]); };
  const count = s => views.sessionsByKey(s).get('31')?.length ?? 0;
  add();
  assert.equal(count(sprint), 1);
  add();
  assert.equal(count(sprint), 1, 'the same scan');
  started.push({ id: 'codex:new', agent: 'codex', native: null, key: 'DEMO-31', title: 'Go', cwd: 'C:\\code\\web', startedAt: at(20), lastAt: at(20), state: 'open', active: true, why: 'started in HQ' });
  assert.equal(count(sprint), 2, 'what HQ started shows at once');
  started.length = 0;
  assert.equal(count(sprint), 1, 'and leaves nothing behind in the scan');
  views.forget();
  assert.equal(count(sprint), 2);
  add();
  now = 1000;
  assert.equal(count(sprint), 3);
  const undated = { start: null, tickets: sprint.tickets };
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  assert.equal(count(undated), 3);
  add();
  t.mock.timers.tick(5);
  assert.equal(count(undated), 3, 'a sprint without a start date keeps it too');
});
