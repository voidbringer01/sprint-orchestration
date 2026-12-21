// A signed research group owns one fixed set of three non-overlapping paths.
// A worker can edit its own clone. Only an in-scope, reviewed patch can leave it.
import { join } from 'node:path';
import { rmSync, writeFileSync } from 'node:fs';
import { git, normPath } from '../git.mjs';
import { writePrompt } from '../prompts.mjs';
import { digest, discover } from './task-commands.mjs';
import { repairTree } from './headless.mjs';
import { testPatches, testSummary, unsupportedPatch } from './group-work.mjs';
import { terminate } from './tasks.mjs';

const refuse = message => { throw Object.assign(new Error(message), { status: 409 }); };
const owns = (root, path) => path === root || path.startsWith(root + '/');
const build = /(?:^|\/)(?:\.git[^/]*|\.npmrc|\.mvn|mvnw.*|pom\.xml|package(?:-lock)?\.json|npm-shrinkwrap\.json)(?:\/|$)/i;
const valid = path => path.length <= 240 && path.split('/').every(part =>
  /^[a-zA-Z0-9_@-][a-zA-Z0-9_@. -]*$/.test(part) && !/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part));

export function createWorkers({ dir, enabled, headless, repoList, validate, text, launch, save, status, check }) {
  const children = new Set();
  function guard(p) {
    check();
    if (!enabled('workers')) refuse('Enable coordinated workers in Settings → Agents.');
    if (!p.contract || !p.signed) refuse('Approve the research contract first.');
  }
  function fixture(p, cwd) {
    const overrides = repoList().find(r => normPath(r.path) === normPath(p.repoPath))?.tasks;
    const task = discover({ cwd }, overrides).choices.find(c => c.id === 'test');
    if (!task) refuse('Configure a supported npm or Maven test task first.');
    return { overrides, fixture: text(testSummary(task, cwd), 12000) };
  }
  async function verify(t, sprint, p) {
    guard(p);
    await validate(t, sprint, p);
    if (digest(fixture(p, p.source)) !== p.testId) refuse('Test configuration changed. Archive and start over.');
    guard(p);
  }
  async function preview(t, sprint, p, b) {
    guard(p);
    if (p.workers) refuse('Workers already assigned. Archive before retrying.');
    await validate(t, sprint, p);
    const task = fixture(p, p.source);
    if (!Array.isArray(b.jobs) || b.jobs.length !== 3) refuse('Assign three workers.');
    const jobs = b.jobs.map(j => {
      const role = text(j?.role, 60), input = text(j.input), output = text(j.output, 240);
      if (!valid(output) || build.test(output)) refuse('Choose a relative file or folder without hidden, build or traversal paths.');
      const prompt = writePrompt(text([t.key + ' · ' + role, t.md, t.testPlan, 'Approved contract: ' + p.contract,
        'Your assignment: ' + input, 'Only edit this file or its descendants: ' + output,
        'No delegation. Do not edit build inputs or the test command. Leave the other assignments to their owners.'].filter(Boolean).join('\n\n'), 23900));
      return { role, input, output, prompt };
    });
    for (const [i, j] of jobs.entries()) {
      const path = normPath(j.output);
      if (jobs.slice(0, i).some(k => owns(path, normPath(k.output)) || owns(normPath(k.output), path) || k.role.toLowerCase() === j.role.toLowerCase()))
        refuse('Use distinct roles and non-overlapping paths.');
    }
    const terms = headless.batchTerms(t, sprint, 'implement', 3);
    const base = { repo: p.repo, branch: p.branch, head: p.head, ...task };
    return { base, jobs, terms, token: digest([p.version, base, jobs, terms]) };
  }
  async function snapshot(p, jobs) {
    const patches = [];
    for (const j of jobs) {
      if ((await git(j.cwd, ['rev-parse', 'HEAD'])).trim() !== p.head ||
          (await git(j.cwd, ['branch', '--show-current'])).trim() !== j.branch) refuse('Worker branch changed.');
      const { files, patch } = await repairTree(j.cwd, true);
      if (!files.length) refuse(j.role + ' produced no patch.');
      if (files.some(f => !valid(f) || !owns(j.output, f) || build.test(f) || p.fixture.includes(f)))
        refuse(j.role + ' changed an unowned path or test command. Inspect the clone and archive this group.');
      if (unsupportedPatch(patch))
        refuse('Unsupported binary, link or submodule patch.');
      if (fixture(p, j.cwd).fixture !== p.fixture) refuse('Worker changed the test configuration.');
      text(patch, 512 * 1024);
      if (j.patch != null && j.patch !== patch) refuse('Worker patch changed. Archive and start again.');
      j.patch = patch;
      patches.push(patch);
    }
    return patches.join('');
  }
  async function act(t, sprint, p, b) {
    guard(p);
    if (b.action === 'workers') {
      const { base, jobs, terms, token } = await preview(t, sprint, p, b);
      if (token !== b.token) refuse('Worker preview changed. Review assignments and costs again.');
      Object.assign(p, { workers: jobs, workerTerms: terms, testId: digest({ overrides: base.overrides, fixture: base.fixture }),
        fixture: base.fixture, overrides: base.overrides, workStarted: Date.now() });
      return launch(t, sprint, p, jobs.slice(0, 2), 'implement', terms, 3, verify);
    }
    if (!p.workers || p.applied) refuse('No pending worker group.');
    const states = status(p, p.workers);
    if (!states.slice(0, 2).every(j => j.state === 'ready')) refuse('Both initial workers must finish successfully. Failed assignments stay reserved.');
    await verify(t, sprint, p);
    if (b.action === 'third' && states[2].state === 'pending') {
      await snapshot(p, p.workers.slice(0, 2));
      const terms = headless.batchTerms(t, sprint, 'implement', 1);
      if (terms.model !== p.workerTerms.model || terms.runUsd !== p.workerTerms.runUsd || terms.minutes !== p.workerTerms.minutes)
        refuse('Restore the approved model and limits or archive the group.');
      return launch(t, sprint, p, [p.workers[2]], 'implement', terms, 1, async () => {
        await snapshot(p, p.workers.slice(0, 2));
        await verify(t, sprint, p);
      });
    }
    if (!states.every(j => j.state === 'ready')) refuse('All three workers must succeed before reconciliation.');
    const patch = await snapshot(p, p.workers);
    if (b.action === 'review' && !p.reviewed) {
      p.reviewed = Date.now();
    } else if (b.action === 'test' && p.reviewed && !p.attempted) {
      await verify(t, sprint, p);
      p.attempted = true;
      save(p);
      const combined = { cwd: p.workers[0].cwd, patch };
      await testPatches({ ...p, candidates: [combined] }, children);
      p.result = combined.result;
    } else if (b.action === 'apply' && p.result?.passed) {
      const path = join(dir, p.id + '.patch');
      writeFileSync(path, patch, { flag: 'wx' });
      try {
        await git(p.source, ['apply', '--check', path]);
        await verify(t, sprint, p);
        await git(p.source, ['apply', '--whitespace=nowarn', path]);
        p.applied = Date.now();
      } finally { rmSync(path, { force: true }); }
    } else refuse('Review, test and confirm the combined patch in order.');
    save(p);
  }
  return { preview, act, shutdown: () => Promise.all(children.values().filter(c => c.pid).map(c => terminate(c.pid))) };
}
