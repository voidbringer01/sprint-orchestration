import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { hookConfig, recordEvent } from '../lib/agents/events.mjs';
import { createAgents } from '../lib/agents/index.mjs';
import { probeCopilot } from '../lib/agents/copilot.mjs';
import { probeCodex } from '../lib/agents/codex.mjs';
import { parseSession, sessionState } from '../lib/sessions.mjs';
import { createSessionViews, needsYou } from '../lib/services/sessions.mjs';
import { resumeLabel, canResume } from '../public/ws/sprint/core.js';
import { needsPwsh } from './pwsh.mjs';

function setup(t, overrides = {}) {
  const hq = mkdtempSync(join(tmpdir(), 'hq agents '));
  t.after(() => rmSync(hq, { recursive: true, force: true }));
  const calls = [];

  const init = () => {
    const agents = createAgents({ hq, enabled: () => true, defaultAgent: () => 'claude',
      httpError: (status, message) => Object.assign(new Error(message), { status }),
      copilot: async () => ({ ready: true }), codex: async () => ({ ready: true }), probeClaude: async () => ({ ready: true }),
      terminal: async (cwd, title, args, a) => calls.push({ cwd, title, args, a }), ...overrides });

    agents.init();

    return agents;
  };

  const agents = init();
  const start = b => agents.start({ prompt: 'No key\n"quoted" 100%', agent: 'codex', ...b }, 'DEMO-123', hq, 'Review', () => agents.list(0));
  const path = (i, suffix) => calls[i].args[1].replace(/\.status$/, suffix);
  const status = (i, state) => writeFileSync(path(i, '.status'), JSON.stringify({ state, pid: process.pid }));

  return { hq, init, agents, start, calls, path, status };
}

test('configured hook command runs in PowerShell and records a real-format resume event', { skip: needsPwsh }, t => {
  const { hq } = setup(t);
  const file = join(hq, randomUUID() + '.event');
  const { hooks } = hookConfig(resolve('scripts/codex-hook.mjs'));
  const id = randomUUID();
  const input = JSON.stringify({ hook_event_name: 'SessionStart', source: 'resume', session_id: id });
  execFileSync('pwsh.exe', ['-NoProfile', '-Command', hooks.SessionStart[0].hooks[0].command],
    { cwd: hq, env: { ...process.env, HQ_CODEX_EVENT: file }, input, timeout: 15000 });
  const event = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(event.id, id);
  assert.equal(event.state, 'open');
});

test('unrelated tickets can share HQ, while a shared worktree always needs confirmation', t => {
  const { agents, hq } = setup(t);
  const s = { cwd: hq, keys: [{ key: 'DEMO-456' }], state: 'working' };
  assert.equal(agents.conflict([s], hq, 'DEMO-123'), undefined);
  assert.equal(agents.conflict([s], hq, 'DEMO-456'), s);
  s.cwd = join(hq, 'worktree');
  assert.equal(agents.conflict([s], s.cwd, 'DEMO-123'), s);
});

test('PowerShell keeps Claude hook settings, plan mode, session ID and exact resume', { skip: needsPwsh }, t => {
  const { hq } = setup(t);
  const cli = join(hq, 'claude.ps1'), prompt = join(hq, 'draft.prompt'), id = randomUUID();
  writeFileSync(cli, 'ConvertTo-Json -InputObject $args -Compress');
  writeFileSync(prompt, 'DEMO-123: verify this ticket');

  const run = args => JSON.parse(execFileSync('pwsh.exe', ['-NoProfile', '-File', 'scripts/start-agent.ps1',
    '-Claude', cli, '-Settings', 'hooks.json', ...args], { timeout: 15000 }).toString());

  assert.deepEqual(run(['-SessionId', id, '-PromptFile', prompt, '-PermissionMode', 'plan']),
    ['--settings', 'hooks.json', '--session-id', id, '--permission-mode', 'plan', 'DEMO-123: verify this ticket']);
  assert.deepEqual(run(['-Resume', id]), ['--settings', 'hooks.json', '--resume', id]);
  writeFileSync(prompt, 'Keep the edits & check the export');
  assert.deepEqual(run(['-Resume', id, '-PromptFile', prompt]), ['--settings', 'hooks.json', '--resume', id, '--', 'Keep the edits & check the export']);
});

test('CLI discovery skips unrelated shims and requires OpenAI version and login', async () => {
  const exe = resolve('codex.exe'), wrong = resolve('other.exe');

  const result = await probeCodex('', async (cli, args) => {
    if (cli === 'where.exe') return { stdout: [resolve('codex.cmd'), wrong, exe].join('\r\n') };

    if (cli === wrong) { assert.equal(args[0], '--version');

 return { stdout: '0.2.3' }; }

    assert.equal(cli, exe);

    return args[0] === '--version' ? { stdout: 'codex-cli 0.178.0' } : { stderr: 'Logged in using ChatGPT' };
  });

  assert.equal(result.ready, true);
  assert.equal(result.cli, exe);
  assert.match(result.message, /ChatGPT/);
  const loggedOut = await probeCodex(exe, async (_, args) => args[0] === '--version' ? { stdout: 'codex-cli 1.0' } : Promise.reject({ stderr: 'Not logged in', code: 1 }));
  assert.equal(loggedOut.login, true);
  assert.equal(loggedOut.ready, undefined);
});

test('worktree path claims show an active owner and expire independently of the session', async t => {
  const { agents, start, hq } = setup(t);
  await start({ claim: 'src/query.js' });
  const [owner] = agents.list(0);
  const busy = agents.conflict([], owner.cwd ?? hq, owner.key);
  assert.equal(busy.claim.paths, 'src/query.js');
  assert.equal(busy.agent, 'codex');
  t.mock.method(Date, 'now', () => Date.parse(busy.claim.until) + 1);
  assert.equal(agents.conflict([], owner.cwd, owner.key), undefined);
});

test('request retries, shared folder confirmation, explicit links and agent identity across restarts', async t => {
  const { agents, start, calls, path, status, init, hq } = setup(t);
  const requestId = randomUUID();
  await Promise.all([start({ requestId }), start({ requestId })]);
  assert.equal(calls.length, 1);
  assert.equal(readFileSync(path(0, '.prompt'), 'utf8'), 'No key\n"quoted" 100%');
  assert.equal(calls[0].args.includes('-SessionId'), false);
  await assert.rejects(start({ agent: 'claude' }), /confirm sharing/);
  const id = 'codex:' + requestId;
  const claude = await start({ agent: 'claude', confirmConflict: id });
  assert.ok(calls[1].args.includes('-SessionId'));
  status(0, 'open');
  assert.equal((await agents.options('DEMO-123')).preferred, 'codex');
  assert.equal((await agents.options('DEMO-456')).preferred, 'claude');
  const hook = data => recordEvent(path(0, '.event'), calls[0].args[3], { session_id: claude.id, ...data });
  hook({ hook_event_name: 'SessionStart', source: 'startup' });
  hook({ hook_event_name: 'UserPromptSubmit' });
  assert.equal(agents.activity(0)[0].prompts.length, 1);
  hook({ hook_event_name: 'Stop' });
  hook({ hook_event_name: 'UserPromptSubmit', agent_id: 'child' });
  hook({ hook_event_name: 'SessionStart', source: 'fork', session_id: randomUUID() });
  const restored = init();
  const views = createSessionViews({ hq, agentOn: () => true, launches: restored.list });
  const sprint = { tickets: [{ key: 'DEMO-123' }] };
  const rows = views.sessionsByKey(sprint).get('123');
  assert.equal(rows.length, 2);
  const codex = views.allSessions(sprint).find(s => s.id === id);
  assert.equal(codex.state, 'waiting');
  assert.equal(codex.native, claude.id);
  assert.equal(canResume(codex), false);
  await assert.rejects(restored.resume(codex), /already open/);
  status(0, 'closed');
  const closed = restored.list(0).find(s => s.id === id);
  assert.equal(resumeLabel(closed), 'Resume');
  await restored.resume(closed);
  assert.equal(calls[2].a.id, 'codex');
  assert.deepEqual(calls[2].args.slice(-2), ['-Resume', claude.id]);
});

test('unverified Codex sessions open history, disabled agents preserve history and refuse launches', async t => {
  let enabled = true;
  const { start, agents, calls, status } = setup(t, { enabled: id => enabled && id === 'codex' });
  assert.equal((await agents.options()).preferred, 'codex');
  await start();
  status(0, 'closed');
  const s = agents.list(0)[0];
  assert.equal(resumeLabel(s), 'Open Codex history');
  await agents.resume(s);
  assert.deepEqual(calls[1].args, ['-History']);
  enabled = false;
  assert.equal(agents.list(0).length, 1);
  await assert.rejects(agents.resume(s), /Turned off/);
  await assert.rejects(start(), /Turned off/);
});

test('a non-zero exit counts as failed only right after launch; a later one is a normal close', async t => {
  const { start, agents, path } = setup(t);
  const quick = await start(), later = await start({ confirmConflict: 'codex:' + quick.id });
  const exit = (i, ms) => writeFileSync(path(i, '.status'), JSON.stringify({ state: 'closed', code: 1, at: new Date(Date.now() + ms).toISOString() }));
  exit(0, 0);
  exit(1, 60_000);
  const state = id => agents.list(0).find(s => s.id === 'codex:' + id).state;
  assert.equal(state(quick.id), 'failed');
  assert.equal(state(later.id), 'closed');
});

test('a session whose terminal HQ cannot see resumes only after confirmation', async t => {
  const { start, agents, calls, path } = setup(t);
  await start();
  writeFileSync(path(0, '.status'), JSON.stringify({ state: 'open', pid: 2 ** 31 - 2 }));
  const s = agents.list(0)[0];
  assert.equal(s.state, 'unknown');
  await assert.rejects(agents.resume(s), /cannot tell/);
  assert.equal(calls.length, 1);
  await agents.resume(s, true);
  assert.deepEqual(calls[1].args, ['-History']);
});

test('failed terminal launch removes temporary prompt and does not change preferred agent', async t => {
  const { start, agents, hq } = setup(t, { terminal: async () => { throw new Error('missing Terminal'); } });
  await assert.rejects(start(), /missing Terminal/);
  assert.equal((await agents.options('DEMO-123')).preferred, 'claude');
  assert.equal(readdirSync(join(hq, '.config', 'sessions')).some(f => f.endsWith('.prompt')), false);
});

test('PowerShell launches fake Codex with exact text and records exit', { skip: needsPwsh }, t => {
  const { hq } = setup(t);
  const prompt = join(hq, 'draft.prompt'), status = join(hq, 'draft.status');
  writeFileSync(prompt, 'DEMO-123: "test" 100% ; $HOME\nsecond line');

  const out = execFileSync('pwsh.exe', ['-NoProfile', '-File', 'scripts/start-agent.ps1', '-Codex', process.execPath,
    '-DemoScript', resolve('scripts/demo/fake-codex.mjs'), '-StatusFile', status, '-PromptFile', prompt],
  { env: { ...process.env, HQ_DEMO_AGENTS: '1', CODEX_SESSIONS: join(hq, 'codex') }, input: '/exit\n', timeout: 12000 }).toString();

  assert.match(out, /"test" 100% ; \$HOME\r?\nsecond line/);
  assert.equal(JSON.parse(readFileSync(status)).state, 'closed');
});

test('Copilot uses shared launch records, retries and worktree conflicts and resumes the conversation ID HQ picked', async t => {
  const { start, agents, calls, init, status } = setup(t, { copilot: async () => ({ ready: true, cli: 'copilot.exe' }) });
  const requestId = randomUUID();
  await Promise.all([1, 2].map(() => start({ agent: 'copilot', requestId })));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].a.cli, 'copilot.exe');
  assert.deepEqual(calls[0].args.slice(-2), ['-SessionId', requestId]);
  status(0, 'open');
  const [row] = agents.list(0);
  assert.equal(row.id, 'copilot:' + requestId);
  assert.equal(row.active, true);
  await assert.rejects(start({ agent: 'claude' }), /Copilot CLI may still/);
  status(0, 'closed');
  const restored = init();
  assert.equal((await restored.options('DEMO-123')).preferred, 'copilot');
  const [closed] = restored.list(0);
  assert.equal(canResume(closed), true);
  await restored.resume(closed);
  assert.deepEqual(calls[1].args.slice(-2), ['-Resume', requestId]);
  const old = { ...closed, native: undefined };
  assert.equal(canResume(old), false, 'launched before HQ picked the ID');
  await assert.rejects(restored.resume(old), /no verified conversation/);
});

test('PowerShell passes the Copilot prompt as one interactive argument and records exit', { skip: needsPwsh }, t => {
  const { hq } = setup(t);
  const prompt = join(hq, 'copilot.prompt'), status = join(hq, 'copilot.status'), cli = join(hq, 'fake.ps1');
  const text = 'DEMO-1: "quoted" 100% ; $HOME\nsecond line';
  writeFileSync(prompt, text);
  writeFileSync(cli, 'ConvertTo-Json -Compress -InputObject $args\nexit 0');
  const out = execFileSync('pwsh.exe', ['-NoProfile', '-File', 'scripts/start-agent.ps1', '-Copilot', cli,
    '-StatusFile', status, '-PromptFile', prompt], { timeout: 12000 });
  assert.deepEqual(JSON.parse(out), ['-i', text]);
  assert.equal(JSON.parse(readFileSync(status)).state, 'closed');
  assert.equal(readdirSync(hq).includes('copilot.prompt'), false);
});

test('Copilot accepts the native GitHub executable and rejects batch shims and unrelated CLIs', async () => {
  const cli = resolve('copilot.exe');
  const fake = async () => ({ stdout: 'GitHub Copilot CLI 0.0.421.\nUpdate available' });
  assert.equal((await probeCopilot(cli, fake)).ready, true);
  assert.equal((await probeCopilot(resolve('copilot.cmd'), fake)).ready, false);
  assert.equal((await probeCopilot(cli, async () => ({ stdout: 'unrelated' }))).ready, false);
});

test('Claude stops, reviewed guidance resumes that conversation and only the new prompt crosses to Codex', async t => {
  const { agents, hq, start, calls, status, path } = setup(t);
  const id = randomUUID(), s = { agent: 'claude', id, key: 'DEMO-123', cwd: hq, state: 'closed' };
  const guidance = 'Continue with my local edits';
  const moved = () => { throw new Error('Worktree changed during agent probe'); };
  await assert.rejects(agents.resume(s, false, guidance, moved), /during agent probe/);
  await assert.rejects(agents.start({ agent: 'codex', prompt: guidance }, s.key, hq, 'Handoff', () => [], moved), /during agent probe/);
  assert.equal(calls.length, 0);
  await assert.rejects(agents.resume({ ...s, state: 'working' }, false, guidance), /terminal/);
  await agents.resume(s, false, guidance);
  assert.deepEqual(calls[0].args.slice(-4, -1), ['-Resume', id, '-PromptFile']);
  assert.equal(readFileSync(path(0, '.prompt'), 'utf8'), guidance);
  assert.equal(calls[0].args.includes(guidance), false);
  await assert.rejects(agents.resume(s, false, guidance), /Session changed/);
  const prompt = 'Review export tests only';
  await assert.rejects(start({ prompt }), /using this folder/);
  status(0, 'closed');
  await start({ prompt });
  assert.equal(readFileSync(path(1, '.prompt'), 'utf8'), prompt);
  status(1, 'closed');
});

test('silent Codex MCP and automatically allowed calls need no attention', () => {
  const now = Date.now();
  for (const name of ['mcp__test__slow', 'exec_command']) {
    const line = type => JSON.stringify({ timestamp: new Date(now).toISOString(), type: 'response_item',
      payload: { type, name, call_id: 'call' } });
    const call = line('function_call');
    for (const text of [call, call + '\n' + line('function_call_output')]) {
      const session = parseSession(text + '\n', randomUUID(), 'codex');
      assert.equal(session.pendingTool, text === call ? name : null);
      for (const seconds of [30, 120, 300]) {
        const state = sessionState(session, now + seconds * 1000);
        assert.equal(needsYou({ state }), false);
        if (text === call) assert.equal(state, 'working');
      }
    }
  }
});

test('Codex requests attention only for a sustained permission request', async t => {
  const { agents, start, path, status } = setup(t);
  await start();
  status(0, 'open');
  const session_id = randomUUID();
  const hook = (hook_event_name, tool_name = 'Bash') => recordEvent(path(0, '.event'), null,
    { session_id, hook_event_name, tool_name, source: 'startup' });
  const row = () => agents.list(0)[0];
  hook('SessionStart');
  hook('UserPromptSubmit');
  hook('PermissionRequest');
  assert.equal(needsYou(row()), false);
  hook('PostToolUse');
  const later = Date.now() + 300000;
  t.mock.method(Date, 'now', () => later);
  assert.equal(needsYou(row()), false);
  hook('PermissionRequest');
  hook('PostToolUse', 'mcp__test__other');
  assert.equal(row().state, 'approval');
  assert.equal(needsYou(row()), true);
  assert.equal(row().live, true);
  hook('PostToolUse');
  assert.equal(needsYou(row()), false);
  hook('PermissionRequest');
  hook('Interrupt');
  assert.equal(needsYou(row()), false);
});
