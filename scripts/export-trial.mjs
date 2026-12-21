// Opt-in, fixed synthetic strategies only. Never execute repository or agent-supplied code.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';

const strategies = [
  'export function emit(rows, write) {\n  for (const row of rows) write(row + "\\n");\n}\n',
  'export function emit(rows, write) {\n  const lines = Array.from(rows, row => row + "\\n");\n  for (const line of lines) write(line);\n}\n',
];
const fixture = `import { emit } from './export.mjs';
import assert from 'node:assert/strict';
for (const count of [0, 1, 1000, 50000]) {
  let read = 0, written = 0, peak = 0;
  function* rows() {
    for (let i = 0; i < count; i++) {
      peak = Math.max(peak, ++read - written);
      yield i + ',ž';
    }
  }
  emit(rows(), line => assert.equal(line, written++ + ',ž\\n'));
  assert.equal(written, count);
  if (count === 50000) console.log(peak);
}`;

export function exportTrial() {
  const root = mkdtempSync(join(tmpdir(), 'hq-export-trial-'));
  // A caller inside a Git hook may have exported its own repository and index.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_CONFIG_GLOBAL = join(root, 'empty.gitconfig');
  const git = (...args) => execFileSync('git', args, { env, cwd: root, encoding: 'utf8', windowsHide: true, timeout: 15000 }).trim();
  try {
    git('init', '-q');
    writeFileSync(join(root, 'check.mjs'), fixture);
    git('add', 'check.mjs');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Acceptance fixture');
    const base = git('rev-parse', 'HEAD');
    const order = randomInt(2) ? strategies : strategies.toReversed();
    return order.map((source, i) => {
      const label = i ? 'B' : 'A', cwd = join(root, label);
      git('worktree', 'add', '-q', '-b', 'candidate-' + label, cwd, base);
      writeFileSync(join(cwd, 'export.mjs'), source);
      const peak = Number(execFileSync(process.execPath, ['check.mjs'], { cwd, encoding: 'utf8', windowsHide: true, timeout: 15000 }));
      assert.ok(Number.isInteger(peak) && peak > 0);
      return { label, base, source, peak };
    });
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

export function scoreTrial(choice, seconds, spend) {
  if (!['A', 'B', 'neither'].includes(choice) || !Number.isFinite(seconds) || seconds <= 0) throw new Error('Choose A, B or neither and record a positive review time.');
  return { choice, seconds, acceptedPerHour: choice === 'neither' ? 0 : 3600 / seconds, spend: spend ?? 'unknown' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const results = exportTrial();
  console.log('Both candidates passed the same four ordered CSV fixtures. No provider was used. Budget $0.');
  const start = performance.now();
  for (const row of results) console.log(row.label, row.source);
  if (process.argv.includes('--review')) {
    const input = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const choice = await input.question('Select A, B or neither for memory-bounded exports. ');
      console.log(scoreTrial(choice.trim(), (performance.now() - start) / 1000, 0));
    } finally { input.close(); }
  } else console.log('No human decision recorded. Use --review for a timed review.');
  for (const row of results) console.log(row.label, 'peak rows read before output caught up', row.peak);
}
