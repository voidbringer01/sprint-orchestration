import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDemo, demoPaths, liveRoot, serverEnv, storeSecrets, writeSessions } from './build.mjs';
import { shoot, SHOTS } from './shoot.mjs';

const APP = fileURLToPath(new URL('../../', import.meta.url));
const verify = process.argv.includes('--verify');
const PORT = Number(process.argv.find(a => a.startsWith('--port='))?.slice(7) ?? process.env.PORT ?? (verify ? 4876 : 4790));
const BASE = `http://127.0.0.1:${PORT}/`, MOCK_PORT = PORT + 1;
const screenshots = verify || process.argv.includes('--screenshots'), kanban = process.argv.includes('--kanban');

// A taken port would get the demo tokens posted into whatever HQ already runs there, and its demo folder wiped.
const portFree = port => new Promise(ok => { const s = createServer().once('error', () => ok(false)).listen(port, '127.0.0.1', () => s.close(() => ok(true))); });
const needPort = async () => {
  for (const port of [PORT, MOCK_PORT]) if (!await portFree(port)) { console.error(`Port ${port} is in use: stop that server or set PORT (the demo takes PORT and PORT+1).`); process.exit(1); }
};
await needPort();
// Screenshots keep C:\code, the paths the fixture plans show; a live demo gets a folder per port, so two runs never wipe each other.
const root = verify && mkdtempSync(join(tmpdir(), 'hq-verify-'));
const paths = buildDemo(verify ? demoPaths(root) : screenshots ? demoPaths() : demoPaths(process.env.HQ_DEMO_ROOT ?? liveRoot(PORT)), { kanban: kanban && !screenshots, quota: screenshots || process.argv.includes('--quota') });
await needPort();
const server = spawn(process.execPath, ['--import', new URL('control.mjs', import.meta.url).href, join(APP, 'server.mjs')], {
  cwd: APP, stdio: 'inherit',
  env: { ...serverEnv(paths, PORT), HQ_MOCK_PORT: String(MOCK_PORT) },
});
const stop = code => { server.kill(); process.exit(code); };
server.on('exit', code => process.exit(code ?? 1));

try {
  for (let i = 0; ; i++) {
    if (await fetch(`${BASE}api/sprints`).then(r => r.ok, () => false)) break;
    if (i === 100) throw new Error('the demo server did not start');
    await new Promise(r => setTimeout(r, 200));
  }
  await storeSecrets(BASE);
  await fetch(`${BASE}api/prod-errors/look`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hq': '1' }, body: '{}' });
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
    const only = process.argv.slice(2).filter(a => !a.startsWith('--'));
    const out = verify ? join(root, 'screenshots') : join(APP, 'docs', 'screenshots');
    if (verify) console.log('Verification artifacts:', out);
    await shoot(BASE, out, only, verify);
    if (verify) console.log('Passed', new Set(only).size || SHOTS.length, 'screens.');
    stop(0);
  }
  console.log(`\nSprint HQ demo: ${BASE}  (data in ${paths.root}; Ctrl+C stops it)\nControl port: http://127.0.0.1:${MOCK_PORT}/__mock/writes, /state, /unanswered, /reset, /fault, /hook`);
} catch (e) {
  console.error(e.message);
  stop(1);
}
