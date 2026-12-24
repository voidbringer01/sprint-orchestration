import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, writeJson } from '../lib/json-file.mjs';
import { loadSettings, saveSettings } from '../lib/settings.mjs';
import { createWorkflow } from '../lib/services/workflow.mjs';
import { createPipeline } from '../lib/services/pipeline.mjs';
import { createTasks } from '../lib/services/tasks.mjs';
import { workflowCard } from '../public/ws/sprint/workflow.js';

const httpError = (status, message) => Object.assign(new Error(message), { status });
const CUT = '{ "marks": { "review": { "state": "do';
function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'hq-json-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function damaged(dir, name) {
  const file = join(dir, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, CUT);
  return file;
}

test('readJson: a missing file is the default, a damaged one never is; writeJson makes the folder and leaves no .tmp', t => {
  const dir = folder(t), file = join(dir, 'measures', 'DEMO-1.json');
  assert.equal(readJson(file), null);
  assert.deepEqual(readJson(file, {}), {});
  writeJson(file, { a: 1 });
  assert.deepEqual([readJson(file), readdirSync(dirname(file))], [{ a: 1 }, ['DEMO-1.json']]);
  writeFileSync(file, '\uFEFF{ "a": 2 }');
  assert.deepEqual(readJson(file), { a: 2 }, 'saved by a Windows editor');
  for (const text of ['', CUT]) {
    writeFileSync(file, text);
    assert.throws(() => readJson(file, {}), { status: 409, message: 'Check the JSON in measures/DEMO-1.json: fix or delete the file.' });
  }
  assert.throws(() => readJson(dir, {}), e => e.code !== 'ENOENT', 'a file that cannot be read is not a missing one');
});

test('settings: damage while HQ runs keeps the last readable settings and refuses to save; deleting the file resets', t => {
  const file = join(folder(t), '.config', 'settings.json');
  saveSettings({ instance: { projectKey: 'DEMO', onboarded: true }, workspaces: { claude: { dayUsd: 0 } } }, file);
  const good = loadSettings(file);
  for (const text of [readFileSync(file, 'utf8').slice(0, -4), '[]', 'null']) {
    writeFileSync(file, text);
    assert.deepEqual(loadSettings(file), good, 'not the defaults: the spending limit stays 0');
    assert.throws(() => saveSettings({ features: { notes: false } }, file), { status: 409 });
    assert.equal(readFileSync(file, 'utf8'), text);
  }
  rmSync(file);
  assert.deepEqual(loadSettings(file).instance, {});
});

test('HQ does not start on settings it cannot read, and says which file', t => {
  const ws = folder(t), file = damaged(ws, '.config/settings.json');
  const env = { ...process.env, HQ_WORKSPACE: ws, HQ_LEGACY_ENV: 'off', HQ_FETCH_MINUTES: '0', PORT: '0' };
  delete env.HQ_SETTINGS;
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], { env, encoding: 'utf8', timeout: 20_000 });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /Check the JSON in \.config\/settings\.json/);
  assert.equal(readFileSync(file, 'utf8'), CUT);
});

test('workflow: a damaged file is named on the ticket and refuses marks; looking at the ticket does not replace it', t => {
  const dir = join(folder(t), 'workflows'), file = damaged(dir, 'DEMO-1.json'), logged = [];
  const wf = createWorkflow({ dir, httpError, events: { append: async e => logged.push(e) } });
  const facts = { key: 'DEMO-1', status: 'in progress', done: false, hasPlan: true, openQuestions: 0, testPlan: null, repos: [] };
  const view = wf.view(facts);
  assert.ok(view.steps.length);
  assert.match(view.broken, /workflows\/DEMO-1\.json/);
  assert.match(workflowCard({ key: 'DEMO-1', workflow: view }, 'DEMO-1'), /Check the JSON in workflows\/DEMO-1\.json/);
  assert.throws(() => wf.mark(facts, 'review', 'done'), { status: 409 });
  assert.deepEqual([readFileSync(file, 'utf8'), logged], [CUT, []]);
});

test('pipeline: a damaged file starts nothing, cannot be turned on or paused over, and leaves the ticket page readable', async t => {
  const dir = join(folder(t), 'pipelines'), file = damaged(dir, 'DEMO-1.json'), ticket = { key: 'DEMO-1' }, started = [];
  const pipeline = createPipeline({ dir, enabled: () => true, defaults: () => undefined, httpError, changed() {}, events: { append: async () => {} },
    ticketOf: () => ({ t: ticket, sprint: {} }), factsOf: async () => ({ repos: [] }),
    headless: { terms: async () => ({ configured: true, agents: [] }), list: () => [], active: () => [], start: async () => started.push(1) } });
  t.mock.method(console, 'warn', () => {});
  assert.deepEqual(pipeline.view('DEMO-1', { repos: [] }), { state: 'none', steps: [] });
  await pipeline.check();
  await assert.rejects(pipeline.draft(ticket, {}), { status: 409 });
  await assert.rejects(pipeline.turnOn(ticket, {}, {}), { status: 409 });
  assert.throws(() => pipeline.pause(ticket), { status: 409 });
  assert.deepEqual([readFileSync(file, 'utf8'), started], [CUT, []]);
});

test('task history: a damaged file stays as it is', t => {
  const file = damaged(folder(t), 'task-history.json'), warned = t.mock.method(console, 'warn', () => {});
  createTasks({ receiptFile: file, ticketRepos: async () => [], repoList: () => [], notify() {}, redact: s => s });
  assert.match(warned.mock.calls[0].arguments[0], /task-history\.json/);
  assert.equal(readFileSync(file, 'utf8'), CUT);
});
