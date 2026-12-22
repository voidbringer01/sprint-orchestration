import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDemo, demoPaths, liveRoot, writeSessions } from './build.mjs';
import { shoot } from './shoot.mjs';

const APP = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.argv.find(a => a.startsWith('--port='))?.slice(7) ?? process.env.PORT ?? 4790);
const BASE = `http://127.0.0.1:${PORT}/`, MOCK_PORT = PORT + 1;
const screenshots = process.argv.includes('--screenshots'), kanban = process.argv.includes('--kanban');

// A taken port would get the demo tokens posted into whatever HQ already runs there, and its demo folder wiped.
const portFree = port => new Promise(ok => { const s = createServer().once('error', () => ok(false)).listen(port, '127.0.0.1', () => s.close(() => ok(true))); });
const needPort = async () => {
  for (const port of [PORT, MOCK_PORT]) if (!await portFree(port)) { console.error(`Port ${port} is in use: stop that server or set PORT (the demo takes PORT and PORT+1).`); process.exit(1); }
};
await needPort();
// Screenshots keep C:\code, the paths the fixture plans show; a live demo gets a folder per port, so two runs never wipe each other.
const paths = buildDemo(screenshots ? demoPaths() : demoPaths(process.env.HQ_DEMO_ROOT ?? liveRoot(PORT)), { kanban: kanban && !screenshots, quota: screenshots || process.argv.includes('--quota') });
const config = join(paths.ws, '.config');
await needPort();
const server = spawn(process.execPath, ['--import', new URL('control.mjs', import.meta.url).href, join(APP, 'server.mjs')], {
  cwd: APP, stdio: 'inherit',
  env: {
    ...process.env, PORT: String(PORT), HQ_WORKSPACE: paths.ws, HQ_REPOS_ROOT: paths.repos, HQ_WORKTREES: paths.worktrees, CLAUDE_PROJECTS: paths.claude,
    HQ_SETTINGS: join(config, 'settings.json'), HQ_SECRETS: join(config, 'secrets.bin'), HQ_VAULT: join(config, 'vault.bin'), HQ_NOTES_DATA: join(paths.ws, 'notes'),
    HQ_LEGACY_ENV: 'off', HQ_FETCH_MINUTES: '0', HQ_MOCK_PORT: String(MOCK_PORT),
    HQ_DEMO_AGENTS: '1', CODEX_SESSIONS: paths.codex, COPILOT_SESSIONS: paths.copilot, HQ_CLAUDE: join(paths.root, 'fake-claude.cmd'), HQ_RUN_TIMEOUT_MS: '60000',
  },
});
const stop = code => { server.kill(); process.exit(code); };
server.on('exit', code => process.exit(code ?? 1));

try {
  for (let i = 0; ; i++) {
    if (await fetch(`${BASE}api/sprints`).then(r => r.ok, () => false)) break;
    if (i === 100) throw new Error('the demo server did not start');
    await new Promise(r => setTimeout(r, 200));
  }
  for (const name of ['BITBUCKET_TOKEN', 'JENKINS_TOKEN', 'TRACKER_TOKEN', 'WIKI_TOKEN', 'SENTRY_TOKEN']) {
    const r = await fetch(`${BASE}api/settings/secret`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hq': '1' }, body: JSON.stringify({ name, value: 'demo' }) });
    if (!r.ok) throw new Error(`could not store the demo ${name}: HTTP ${r.status}`);
  }
  const cal = await fetch(`${BASE}api/settings/secret`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hq': '1' }, body: JSON.stringify({ name: 'CALENDAR_URL', value: 'https://calendar.example.com/private-demo/basic.ics' }) });
  if (!cal.ok) throw new Error(`could not store the demo CALENDAR_URL: HTTP ${cal.status}`);
  const key = 'DEMO-4033';
  const response = await fetch(BASE + 'api/evidence?key=' + key);
  if (!response.ok) throw new Error(await response.text());
  const { evidence } = await response.json();
  const receipt = evidence.receipts.find(r => r.id === 'demo-export-0' && r.freshness === 'current');
  if (!receipt && screenshots) throw new Error('No current export receipt. Check the demo worktree and npm installation.');
  if (receipt) {
    const linked = await fetch(BASE + 'api/evidence', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hq': '1' },
      body: JSON.stringify({ key, revision: evidence.revision, run: receipt.id, criterion: evidence.criteria[0],
        test: receipt.cases[0].name, source: 'export.test.cjs:3' }) });
    if (!linked.ok) throw new Error(await linked.text());
  }
  if (screenshots) {
    writeSessions(paths);
    await shoot(BASE, join(APP, 'docs', 'screenshots'), process.argv.slice(2).filter(a => !a.startsWith('--')));
    stop(0);
  }
  console.log(`\nSprint HQ demo: ${BASE}  (data in ${paths.root}; Ctrl+C stops it)\nControl port: http://127.0.0.1:${MOCK_PORT}/__mock/writes, /state, /unanswered, /reset, /fault, /hook`);
} catch (e) {
  console.error(e.message);
  stop(1);
}
