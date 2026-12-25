import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findClaude, which } from '../lib/agents/claude.mjs';
import { createTerminal } from '../lib/agents/terminal.mjs';

function setup(t, { on = true, found = ['wt.exe', 'pwsh.exe'], outcome = 'spawn' } = {}) {
  const hq = mkdtempSync(join(tmpdir(), 'hq-terminal-')), hooksFile = join(hq, 'claude-hooks.json'), starts = [];
  mkdirSync(join(hq, '.config'));
  t.after(() => rmSync(hq, { recursive: true, force: true }));
  const open = createTerminal({ hq, port: 4777, featureOn: () => on, hooksFile: () => hooksFile,
    httpError: (status, message) => Object.assign(new Error(message), { status }), find: async cmd => (found.includes(cmd) ? `C:\\bin\\${cmd}` : null),
    start(file, args) {
      starts.push([file, ...args]);
      const child = Object.assign(new EventEmitter(), { unref() {} });
      process.nextTick(() => child.emit(outcome, new Error('blocked')));
      return child;
    } });
  /** What follows the launcher script: the session's own arguments, then the agent's. */
  const argsOf = async (cwd, agent) => {
    await open(cwd, 'DEMO-1', ['-PromptFile', 'p'], agent);
    const all = starts.at(-1);
    return all.slice(all.findIndex(a => a.endsWith('start-agent.ps1')) + 1);
  };
  return { hq, hooksFile, starts, open, argsOf };
}

const CLAUDE = { id: 'claude', cli: 'claude.cmd' }, CODEX = { id: 'codex', cli: 'codex.exe' }, COPILOT = { id: 'copilot', cli: 'copilot.exe', demo: 'fake.mjs' };

test('a session opens in its folder in a new window; the title cannot add a command', async t => {
  const { starts, open } = setup(t);
  await open('C:\\work', `DEMO-1; calc.exe\r\n${'x'.repeat(200)}`, [], CLAUDE);
  const [wt, ...args] = starts[0], title = args[args.indexOf('--title') + 1];
  assert.equal(wt, 'C:\\bin\\wt.exe');
  assert.equal(args[args.indexOf('-d') + 1], 'C:\\work');
  assert.ok(args.includes('C:\\bin\\pwsh.exe'));
  assert.doesNotMatch(title, /[;\r\n]/, 'wt.exe starts a second command after a ;');
  assert.equal(title.length, 120);
});

test('each agent gets its own arguments: hooks once turned on, HQ tools only in the workspace', async t => {
  const { hq, hooksFile, argsOf } = setup(t);
  assert.deepEqual(await argsOf(hq, CLAUDE), ['-PromptFile', 'p', '-Claude', 'claude.cmd']);
  writeFileSync(hooksFile, '{}');
  assert.deepEqual(await argsOf(hq, CLAUDE), ['-PromptFile', 'p', '-Settings', hooksFile, '-Claude', 'claude.cmd']);
  assert.deepEqual((await argsOf(hq, CODEX)).slice(2, 5), ['-Codex', 'codex.exe', '-McpFile']);
  assert.deepEqual(await argsOf('C:\\worktree', CODEX), ['-PromptFile', 'p', '-Codex', 'codex.exe']);
  assert.deepEqual(await argsOf('C:\\worktree', COPILOT), ['-PromptFile', 'p', '-Copilot', 'copilot.exe', '-DemoScript', 'fake.mjs']);
  const off = setup(t, { on: false });
  assert.deepEqual(await off.argsOf(off.hq, CODEX), ['-PromptFile', 'p', '-Codex', 'codex.exe'], 'HQ tools are turned off');
});

test('without Windows Terminal nothing starts, without PowerShell 7 the built-in one does, and a failed start is an error', async t => {
  const none = setup(t, { found: [] });
  await assert.rejects(none.open('C:\\work', 't', [], CLAUDE), e => e.status === 409 && /Windows Terminal/.test(e.message));
  assert.equal(none.starts.length, 0);
  const old = setup(t, { found: ['wt.exe'] });
  await old.open('C:\\work', 't', [], CLAUDE);
  assert.ok(old.starts[0].includes('powershell.exe'));
  await assert.rejects(setup(t, { outcome: 'error' }).open('C:\\work', 't', [], CLAUDE), /blocked/);
});

test('a command is found by name or by path; a missing Claude Code says what to do', async t => {
  assert.equal(await which(process.execPath), process.execPath);
  assert.match(await which('cmd.exe'), /\\cmd\.exe$/i);
  assert.equal(await which('hq-test-no-such-cli'), null);
  const { hq } = setup(t), path = process.env.PATH;
  t.after(() => { process.env.PATH = path; });
  process.env.PATH = `${hq};${path}`;
  writeFileSync(join(hq, 'hq-test-shim'), '#!/bin/sh');
  assert.equal(await which('hq-test-shim'), null, 'Windows cannot run the shell script npm adds');
  writeFileSync(join(hq, 'hq-test-shim.cmd'), '');
  assert.match(await which('hq-test-shim'), /hq-test-shim\.cmd$/i);
  assert.deepEqual(await findClaude(process.execPath), { cli: process.execPath, ready: true, message: 'CLI installed' });
  const missing = await findClaude('hq-test-no-such-cli');
  assert.equal(missing.ready, false);
  assert.match(missing.message, /not found/);
});
