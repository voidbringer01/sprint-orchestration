// scripts/hq-hook.mjs as Claude Code runs it (the event as JSON on stdin, the workspace folder as its argument), and Turn on.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHooks } from '../lib/services/hooks.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/hq-hook.mjs', import.meta.url));
const EVENT = { session_id: 'abc-1', transcript_path: 'x.jsonl', cwd: 'C:/x', hook_event_name: 'UserPromptSubmit', prompt: 'my secret prompt' };
let dir, server, port, received;

const run = (workspace, input = EVENT) => new Promise((done, fail) => {
  const p = spawn(process.execPath, [SCRIPT, workspace]);
  let out = '';
  p.stdout.on('data', d => { out += d; });
  p.stderr.on('data', d => { out += d; });
  p.on('error', fail).on('close', code => done({ code, out }));
  p.stdin.end(JSON.stringify(input));
});
const config = url => writeFileSync(join(dir, '.config', 'hook.json'), JSON.stringify({ url, secret: 's3cret' }));

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'hq hook '));
  mkdirSync(join(dir, '.config'));
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', d => { body += d; }).on('end', () => { received = { headers: req.headers, body: JSON.parse(body) }; res.end('{}'); });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});
after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });

test('posts the event with the secret and without the prompt; prints nothing, exits 0', async () => {
  config(`http://127.0.0.1:${port}/api/hooks`);
  assert.deepEqual(await run(dir), { code: 0, out: '' });
  assert.deepEqual(received.body, { secret: 's3cret', session_id: 'abc-1', hook_event_name: 'UserPromptSubmit' });
  assert.equal(received.headers['x-hq'], '1');
  assert.match(received.headers['content-type'], /^application\/json/);
});

test('exits 0 quietly when HQ is not running or not set up', async () => {
  const closed = http.createServer();
  await new Promise(r => closed.listen(0, '127.0.0.1', r));
  const free = closed.address().port;
  await new Promise(r => closed.close(r));
  config(`http://127.0.0.1:${free}/api/hooks`);
  assert.deepEqual(await run(dir), { code: 0, out: '' });
  assert.deepEqual(await run(join(dir, 'missing')), { code: 0, out: '' });
  assert.deepEqual(await run(dir, 'not json'), { code: 0, out: '' });
});

test('Turn on refuses a path a hook command cannot quote, and writes nothing', () => {
  const hq = join(dir, 'a$b');
  const hooks = createHooks({ hq, app: dir, port: 1, claudeOn: () => true, httpError: (status, msg) => Object.assign(new Error(msg), { status }) });
  assert.throws(() => hooks.install(), { status: 409 });
  assert.equal(existsSync(hq), false);
});
