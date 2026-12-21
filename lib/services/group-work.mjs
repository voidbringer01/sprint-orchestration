import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { git } from '../git.mjs';
import { discover } from './task-commands.mjs';
import { launch, terminate } from './tasks.mjs';

export const testSummary = (choice, cwd) => [choice.command.replaceAll(cwd, '<worktree>'), choice.script].filter(Boolean).join('\n');

// A modified link keeps its mode on the index line instead of a new/old mode line.
export const unsupportedPatch = patch => patch.includes('\uFFFD') ||
  /^(?:Binary files |(?:new file mode|deleted file mode|old mode|new mode|index [a-f0-9]+\.\.[a-f0-9]+) (?:120000|160000)$)/m.test(patch);

function runTest(choice, cwd, children) {
  return new Promise(resolve => {
    const child = launch(choice, cwd);
    children.add(child);
    const started = Date.now();
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      if (child.pid) void terminate(child.pid);
    }, 300000);
    child.stdout.resume();
    child.stderr.resume();
    child.on('error', () => { expired = true; });
    child.once('close', code => {
      clearTimeout(timer);
      children.delete(child);
      resolve({ passed: !expired && code === 0, code, ms: Date.now() - started });
    });
  });
}

export async function cloneBase(pair, cwd, branch) {
  await git(dirname(cwd), ['clone', '--no-checkout', '--no-hardlinks', '--single-branch', '--branch', pair.branch, '--', pair.source, cwd]);
  await git(cwd, ['checkout', ...(branch ? ['-b', branch] : ['--detach']), pair.head]);
  await git(cwd, ['remote', 'remove', 'origin']);
  return realpathSync.native(cwd);
}

// Run only the reviewed diff. Ignored files and local Git state in a writer's clone
// must never be able to make the same patch pass here and fail on the ticket.
export async function testPatches(pair, children) {
  const dir = mkdtempSync(join(dirname(pair.candidates[0].cwd), 'tests-'));
  try {
    const jobs = [];
    for (const [i, candidate] of pair.candidates.entries()) {
      if (candidate.blocked) continue;
      const cwd = await cloneBase(pair, join(dir, String(i)));
      const patch = join(dir, String(i) + '.patch');
      writeFileSync(patch, candidate.patch, { flag: 'wx' });
      await git(cwd, ['apply', '--whitespace=nowarn', patch]);
      const choice = discover({ cwd }, pair.overrides).choices.find(x => x.id === 'test');
      if (!choice || testSummary(choice, cwd) !== pair.fixture) throw Object.assign(new Error('Test command changed.'), { status: 409 });
      jobs.push({ candidate, choice, cwd });
    }
    await Promise.all(jobs.map(async ({ candidate, choice, cwd }) => {
      candidate.result = await runTest(choice, cwd, children);
    }));
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
