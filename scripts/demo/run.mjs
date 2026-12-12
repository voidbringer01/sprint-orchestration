import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDemo, writeSessions } from './build.mjs';
import { shoot } from './shoot.mjs';

const APP = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.PORT ?? 4790);
const BASE = `http://127.0.0.1:${PORT}/`;
const screenshots = process.argv.includes('--screenshots');

const paths = buildDemo();
const config = join(paths.ws, '.config');
const server = spawn(process.execPath, ['--import', new URL('mock.mjs', import.meta.url).href, join(APP, 'server.mjs')], {
  cwd: APP, stdio: 'inherit',
  env: {
    ...process.env, PORT: String(PORT), HQ_WORKSPACE: paths.ws, HQ_REPOS_ROOT: paths.repos, HQ_WORKTREES: paths.worktrees, CLAUDE_PROJECTS: paths.claude,
    HQ_SETTINGS: join(config, 'settings.json'), HQ_SECRETS: join(config, 'secrets.bin'), HQ_VAULT: join(config, 'vault.bin'), HQ_NOTES_DATA: join(paths.ws, 'notes'),
    HQ_LEGACY_ENV: 'off', HQ_FETCH_MINUTES: '0',
    // An existing program makes the start-session dialogs show their launch button; the screenshots never press it.
    HQ_CLAUDE: screenshots ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'where.exe') : 'hq-demo-no-claude-cli',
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
  for (const name of ['BITBUCKET_TOKEN', 'JENKINS_TOKEN', 'TRACKER_TOKEN', 'WIKI_TOKEN']) {
    const r = await fetch(`${BASE}api/settings/secret`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hq': '1' }, body: JSON.stringify({ name, value: 'demo' }) });
    if (!r.ok) throw new Error(`could not store the demo ${name}: HTTP ${r.status}`);
  }
  if (screenshots) {
    writeSessions(paths);
    await shoot(BASE, join(APP, 'docs', 'screenshots'), process.argv.slice(2).filter(a => !a.startsWith('--')));
    stop(0);
  }
  console.log(`\nSprint HQ demo: ${BASE}  (data in ${paths.root}; Ctrl+C stops it)`);
} catch (e) {
  console.error(e.message);
  stop(1);
}
