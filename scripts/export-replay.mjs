// Operator-selected, trusted CommonJS bundles. Nothing in a ticket can invoke Docker.
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { replay } from '../public/ws/sprint/replay.js';

const image = 'node@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f';
const digest = source => createHash('sha256').update(source).digest('hex');
export const scenario = { endpoint: '/orders/export', filter: 'paid', pageSize: 2,
  orders: [{ id: 1, status: 'paid' }, { id: 2, status: 'open' }, { id: 3, status: 'paid' }, { id: 4, status: 'paid' }] };

function isolated(source, input) {
  const name = 'hq-replay-' + randomUUID();
  const args = ['run', '--rm', '--pull=never', '--name', name, '--network=none', '--read-only', '--cap-drop=ALL',
    '--security-opt=no-new-privileges', '--user=1000:1000', '--pids-limit=32', '--memory=128m', '--cpus=1',
    '--log-driver=none', '-i', image, 'node', '-'];
  const program = source + '\n;Promise.resolve(module.exports(' + JSON.stringify(input) +
    ')).then(result => process.stdout.write(JSON.stringify(result)));';
  try {
    return JSON.parse(execFileSync('docker', args, { input: program, encoding: 'utf8', timeout: 30000, maxBuffer: 262144,
      windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }));
  } catch (e) {
    if (['ETIMEDOUT', 'ENOBUFS'].includes(e.code)) {
      try { execFileSync('docker', ['rm', '-f', name], { windowsHide: true, timeout: 10000, stdio: 'ignore' }); } catch { /* already removed */ }
    }
    throw new Error('Isolated run failed. Check Docker, the pinned image and the adapter output.');
  }
}

export function compareBuilds(services, clients, run = isolated) {
  if (services.length !== 2 || clients.length !== 2 || services[0] === services[1]) throw new Error('Supply two distinct service bundles and two supported client bundles.');
  const responses = services.map(source => run(source, structuredClone(scenario)));
  const captures = responses.map((response, i) => ({
    build: digest(services[i]), scenario: 'paid-orders-all-pages', ids: response.ids,
  }));
  const difference = replay(...captures);
  const clientsByService = clients.map(source => ({
    client: digest(source), checks: responses.map(response => {
      const accepted = run(source, structuredClone(response));
      if (typeof accepted !== 'boolean') throw new Error('Client adapters must return a boolean.');
      return accepted ? 'pass' : 'fail';
    }),
  }));
  return { captures, difference, clientsByService };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const paths = process.argv.slice(2);
  if (paths.length !== 4) throw new Error('Expected old API, new API, old client and new client bundle paths.');
  const bundles = paths.map(path => readFileSync(path, 'utf8'));
  console.log(JSON.stringify(compareBuilds(bundles.slice(0, 2), bundles.slice(2)), null, 2));
}
