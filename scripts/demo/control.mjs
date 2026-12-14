// The demo's control port, for checking a feature against the fakes: what they were asked to write, their state,
// faults, a reset, Claude Code hook events and what the fake Claude does. Loaded with node --import by run.mjs; it listens only when HQ_MOCK_PORT is set.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writes, unanswered, reset, state, addFault, faults, finishBuild } from './mock.mjs';
import { writeSessions } from './build.mjs';

const HQ = `http://127.0.0.1:${process.env.PORT}`;
const HOOK = fileURLToPath(new URL('../hq-hook.mjs', import.meta.url));
const env = process.env;
const root = () => dirname(env.HQ_WORKSPACE);
const readJson = file => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
const sessionIds = () => readJson(join(env.HQ_WORKSPACE, '.config', 'demo-sessions.json')) ?? {};
const OUTCOMES = { headless: ['ok', 'budget', 'login', 'old', 'crash', 'hang'], interactive: ['ok', 'approval'] };

function setClaude(b) {
  for (const [mode, how] of Object.entries(b)) if (!OUTCOMES[mode]?.includes(how)) throw new Error(`Set headless to one of ${OUTCOMES.headless.join(', ')}, or interactive to one of ${OUTCOMES.interactive.join(', ')}.`);
  writeFileSync(join(root(), 'claude.json'), JSON.stringify({ ...readJson(join(root(), 'claude.json')), ...b }));
  return claudeNow();
}
const jsonLines = file => { try { return readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const claudeNow = () => ({ outcome: readJson(join(root(), 'claude.json')) ?? {}, calls: jsonLines(join(root(), 'calls.jsonl')).slice(-50) });

async function hook({ session, event, notification_type, message } = {}) {
  const known = id => readdirSync(env.CLAUDE_PROJECTS).some(folder => existsSync(join(env.CLAUDE_PROJECTS, folder, `${id}.jsonl`)));
  const id = /^[0-9a-f-]{36}$/i.test(session ?? '') ? (known(session) ? session : null) : Object.hasOwn(sessionIds(), session ?? '') ? sessionIds()[session] : null;
  if (!id) throw new Error(`No demo session ${session}: use ${Object.keys(sessionIds()).join(', ')} or a session id.`);
  if (typeof event !== 'string') throw new Error('event is a Claude Code hook event, e.g. UserPromptSubmit, Notification, Stop, SessionEnd.');
  await new Promise((done, fail) => {
    const child = spawn(process.execPath, [HOOK, env.HQ_WORKSPACE], { stdio: ['pipe', 'ignore', 'inherit'] });
    child.on('error', fail).on('close', done);
    child.stdin.end(JSON.stringify({ session_id: id, hook_event_name: event, notification_type, message }));
  });
  const { sessions = [] } = await (await fetch(`${HQ}/api/sessions`)).json();
  const s = sessions.find(x => x.id === id);
  return { id, state: s?.state ?? null, live: s?.live ?? false };
}

async function resetAll() {
  reset();
  rmSync(join(root(), 'claude.json'), { force: true });
  writeSessions({ ws: env.HQ_WORKSPACE, repos: env.HQ_REPOS_ROOT, worktrees: env.HQ_WORKTREES, claude: env.CLAUDE_PROJECTS });
  const r = await fetch(`${HQ}/api/refresh`, { method: 'POST', headers: { 'x-hq': '1', 'content-type': 'application/json' }, body: '{}' });
  if (!r.ok) throw new Error(`The fakes and sessions are reset, but HQ's refresh answered ${r.status}: ${await r.text()}`);
  return { ok: true, last: writes.length };
}

const ROUTES = {
  'GET /__mock/writes': q => ({ last: writes.length, writes: writes.filter(w => w.seq > Number(q.get('since') ?? 0)) }),
  'GET /__mock/state': () => state(),
  'GET /__mock/unanswered': () => ({ unanswered }),
  'POST /__mock/reset': resetAll,
  'POST /__mock/fault': (q, b) => { addFault(b); return { faults }; },
  'DELETE /__mock/fault': () => { faults.length = 0; return { faults }; },
  'POST /__mock/hook': (q, b) => hook(b),
  'POST /__mock/build': (q, b) => finishBuild(b),
  'GET /__mock/claude': claudeNow,
  'POST /__mock/claude': (q, b) => setClaude(b),
};

const send = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body, null, 2));

export const control = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1'), route = ROUTES[`${req.method} ${url.pathname}`];
  // A page whose name was rebound to 127.0.0.1 sends its own host: HQ refuses those too.
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '')) return send(res, 403, { error: 'Only http://127.0.0.1 is served.' });
  if (!route) return send(res, 404, { error: `No ${req.method} ${url.pathname}. Routes: ${Object.keys(ROUTES).join(', ')}` });
  // A page in the browser cannot send this header to another origin without asking first, as with HQ's own API.
  if (req.method !== 'GET' && req.headers['x-hq'] !== '1') return send(res, 403, { error: 'Send the header x-hq: 1.' });
  try {
    let text = '';
    for await (const chunk of req) text += chunk;
    send(res, 200, await route(url.searchParams, text ? JSON.parse(text) : {}));
  } catch (e) { send(res, 400, { error: e.message }); }
});
if (env.HQ_MOCK_PORT) control.on('error', e => console.error(`[mock] control port ${env.HQ_MOCK_PORT}: ${e.message}`)).listen(Number(env.HQ_MOCK_PORT), '127.0.0.1');
