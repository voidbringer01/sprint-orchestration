// The demo's fake Claude CLI in interactive mode: transcripts HQ can read and hooks in the order Claude Code sends them.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parseSession } from '../lib/sessions.mjs';

const FAKE = fileURLToPath(new URL('../scripts/demo/fake-claude.mjs', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'hq fake claude ')), projects = join(root, 'projects'), cwd = join(root, 'worktree');
after(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(cwd);
writeFileSync(join(root, 'record.mjs'), "import { appendFileSync, readFileSync } from 'node:fs';\nappendFileSync(process.argv[2], readFileSync(0, 'utf8') + '\\n');\n");
const heard = join(root, 'hooks.jsonl'), settings = join(root, 'hooks.json');
const command = `"${process.execPath}" "${join(root, 'record.mjs')}" "${heard}"`;
writeFileSync(settings, JSON.stringify({ hooks: Object.fromEntries(['UserPromptSubmit', 'Notification', 'Stop', 'SessionEnd']
  .map(event => [event, [{ hooks: [{ type: 'command', command, timeout: 5 }] }]])) }));
const env = { ...process.env, HQ_FAKE_CLAUDE_DIR: root, CLAUDE_PROJECTS: projects };

/** Runs the fake in the console the way start-claude.ps1 does; `type` answers each time it waits for the user. */
function session(args, type) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [FAKE, '--settings', settings, ...args], { cwd, env, stdio: ['pipe', 'pipe', 'inherit'] });
    let out = '', asked = 0;
    child.stdout.setEncoding('utf8').on('data', d => {
      out += d;
      const waits = out.match(/Press Enter to allow it\.|Type a message/g)?.length ?? 0;
      for (; asked < waits; asked++) asked < type.length ? child.stdin.write(`${type[asked]}\n`) : child.stdin.end();
    });
    child.on('error', fail).on('close', code => done({ code, out }));
  });
}
const hooks = () => readFileSync(heard, 'utf8').trim().split('\n').map(l => JSON.parse(l));

test('a new session writes a transcript HQ reads and sends each hook after its line, an approval waits for Enter', async () => {
  const { code, out } = await session(['Fix the export [demo:approval]'], ['', 'And the docs']);
  assert.equal(code, 0);
  assert.match(out, /Fake Claude wants to run: mvn -q verify/);
  const [folder] = readdirSync(projects), [file] = readdirSync(join(projects, folder));
  const id = file.replace(/\.jsonl$/, '');
  assert.match(id, /^[0-9a-f-]{36}$/, 'a session id HQ can resume');
  assert.deepEqual(hooks().map(h => [h.hook_event_name, h.notification_type ?? null, h.session_id]), [
    ['UserPromptSubmit', null, id], ['Notification', 'permission_prompt', id], ['Stop', null, id],
    ['UserPromptSubmit', null, id], ['Stop', null, id], ['SessionEnd', null, id]]);
  const s = parseSession(readFileSync(join(projects, folder, file), 'utf8'), id);
  assert.deepEqual([s.cwd, s.firstPrompt, s.lastPrompt, s.turn], [cwd, 'Fix the export [demo:approval]', 'And the docs', 'ended']);
  assert.ok(Object.values(s.usage).some(u => u.usd > 0), 'priced by its model');

  rmSync(heard);
  assert.equal((await session(['--resume', id], ['Go on'])).code, 0);
  assert.deepEqual(readdirSync(join(projects, folder)), [file], 'resume writes to the same transcript');
  assert.equal(parseSession(readFileSync(join(projects, folder, file), 'utf8'), id).lastPrompt, 'Go on');
  assert.deepEqual(hooks().map(h => h.hook_event_name), ['UserPromptSubmit', 'Stop', 'SessionEnd']);
  const calls = readFileSync(join(root, 'calls.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual(calls.map(c => [c.mode, c.session, c.resumed]), [['interactive', id, false], ['interactive', id, true]]);
});

test('the fake runs only with its demo folder set', async () => {
  const { HQ_FAKE_CLAUDE_DIR, ...outside } = env;
  await assert.rejects(promisify(execFile)(process.execPath, [FAKE, '-p'], { env: outside }), e => e.code === 1 && /only through the demo/.test(e.stderr));
});
