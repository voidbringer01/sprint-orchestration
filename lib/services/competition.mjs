// Two manually commissioned writers, with no provider access from the review or test endpoints.
import { randomInt, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { git, normPath } from '../git.mjs';
import { statusWord } from '../checks.mjs';
import { writePrompt } from '../prompts.mjs';
import { checkout, digest, discover } from './task-commands.mjs';
import { launch, terminate } from './tasks.mjs';
import { repairTree } from './headless.mjs';

const refuse = message => { throw Object.assign(new Error(message), { status: 409 }); };
const labels = ['A', 'B'];
const protectedFile = /(?:^|\/)(?:\.git[^/]*|\.npmrc|\.mvn|mvnw.*|pom\.xml|package(?:-lock)?\.json|tests?|__tests__|fixtures?|specs?|[^/]+\.(?:test|spec)\.[^/]+|[^/]+Test\.java)(?:\/|$)/i;
const testSummary = (choice, cwd) => [choice.command.replaceAll(cwd, '<worktree>'), choice.script].filter(Boolean).join('\n');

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
async function testPatches(pair, children) {
  const dir = mkdtempSync(join(dirname(pair.candidates[0].cwd), 'tests-'));
  try {
    const jobs = [];
    for (const [i, candidate] of pair.candidates.entries()) {
      if (candidate.blocked) continue;
      const cwd = await cloneBase(pair, join(dir, labels[i]));
      const patch = join(dir, labels[i] + '.patch');
      writeFileSync(patch, candidate.patch, { flag: 'wx' });
      await git(cwd, ['apply', '--whitespace=nowarn', patch]);
      const choice = discover({ cwd }, pair.overrides).choices.find(x => x.id === 'test');
      if (!choice || testSummary(choice, cwd) !== pair.fixture) refuse('Test command changed.');
      jobs.push({ candidate, choice, cwd });
    }
    await Promise.all(jobs.map(async ({ candidate, choice, cwd }) => {
      candidate.result = await runTest(choice, cwd, children);
    }));
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

export function createCompetition({ dir, root, enabled, headless, ticketRepos, repoList, busy, redact = s => s }) {
  const locks = new Set(), children = new Set();
  function safe(text) {
    if (redact(text) !== text) refuse('Comparison contains a configured credential. Remove it first.');
    return text;
  }
  const file = key => join(dir, key + '.json');
  const load = key => existsSync(file(key)) ? JSON.parse(readFileSync(file(key), 'utf8')) : null;
  function save(pair) {
    mkdirSync(dir, { recursive: true });
    const path = file(pair.key);
    writeFileSync(path + '.tmp', JSON.stringify(pair));
    renameSync(path + '.tmp', path);
  }
  function check() {
    if (!enabled()) refuse('Enable competitive implementation in Settings → Agents.');
  }
  async function baseline(t, sprint, name) {
    check();
    if (!t.md?.trim() || statusWord(t.plan?.status) !== 'in progress')
      refuse('Start work on a ticket with an approved plan first.');
    const repo = (await ticketRepos(t)).find(r => r.name === name);
    if (!repo) refuse('Choose a repository on this ticket.');
    const info = await checkout(repo).catch(() => refuse('Create a linked worktree on the ticket branch first.'));
    if (info.dirty || busy(sprint, info.cwd, t.key)) refuse('Use a clean ticket worktree without an active writer or task.');
    const overrides = repoList().find(r => normPath(r.path) === normPath(repo.path))?.tasks;
    const choice = discover(info, overrides).choices.find(c => c.id === 'test');
    if (!choice) refuse('Configure a supported npm or Maven test task for this repo first.');
    return { key: t.key, repo: name, head: info.head, branch: info.branch, source: info.cwd, overrides,
      fixture: safe(testSummary(choice, info.cwd)), plan: digest([t.md, t.testPlan]) };
  }
  async function validate(t, sprint, pair) {
    const current = await baseline(t, sprint, pair.repo);
    if (digest(current) !== pair.baseId) refuse('Plan, tests or branch changed. Start a new comparison.');
  }
  async function preview(t, sprint, b) {
    const base = await baseline(t, sprint, b.repo);
    const approaches = [b.first, b.second].map(s => typeof s === 'string' ? s.trim() : '');
    if (approaches.some(s => !s || s.length > 1500) || approaches[0] === approaches[1]) refuse('Provide two distinct approaches of up to 1,500 characters each.');
    const common = [t.key + ' · Implement the approved plan in ' + base.repo + ' only.', t.md, t.testPlan,
      'Keep the existing test fixtures, tests and build configuration unchanged. Do not identify yourself or the approach in code.'].filter(Boolean).join('\n\n');
    if (common.length > 22000) refuse('The plan and test plan exceed the comparison prompt limit.');
    const prompts = approaches.map(s => safe(writePrompt(common + '\n\nApproach: ' + s)));
    const terms = headless.batchTerms(t, sprint);
    return { ...base, terms, prompts, token: digest([base, terms, prompts, root(), load(t.key)?.id]) };
  }
  async function start(t, sprint, b) {
    const old = load(t.key);
    if (old && !old.choice) refuse('Finish or discard the current comparison first.');
    const { terms, prompts, token, ...base } = await preview(t, sprint, b);
    if (token !== b.token) refuse('Preview changed. Review both prompts and costs again.');
    const id = randomUUID(), folder = join(root(), '.hq-comparisons', id);
    const candidates = prompts.map((prompt, i) => {
      const tag = randomUUID().slice(0, 12);
      return { branch: 'codex/candidate-' + tag, cwd: join(folder, tag), prompt, approach: i ? b.second : b.first };
    });
    const pair = { ...base, baseId: digest(base), id, terms, candidates, started: Date.now() };
    mkdirSync(folder, { recursive: true });
    try {
      for (const c of candidates) c.cwd = await cloneBase(pair, c.cwd, c.branch);
      await headless.startBatch(t, sprint, pair, () => validate(t, sprint, pair), () => {
        if (old) writeFileSync(join(dir, old.id + '.archive'), JSON.stringify(old), { flag: 'wx' });
        save(pair);
      });
    } catch (e) {
      if (load(t.key)?.id !== id) rmSync(folder, { recursive: true, force: true });
      throw e;
    }
    if (randomInt(2)) candidates.reverse();
    pair.scrambled = true;
    save(pair);
  }
  function receipts(pair) {
    const runs = headless.list(pair.key);
    return pair.candidates.map(c => runs.find(r => r.id === c.id && r.comparison === pair.id));
  }
  function view(t) {
    check();
    const p = load(t.key);
    if (!p) return null;
    const runs = receipts(p);
    const running = runs.some(r => r && !r.finishedAt);
    const ready = p.scrambled && runs.every(r => r?.ok && r.finishedAt);
    const known = r => r?.finishedAt && !r.interrupted && !r.costUnknown && Number.isFinite(r.costUsd);
    const cost = runs.every(known) ? runs.reduce((n, r) => n + r.costUsd, 0) : null;
    return { id: p.id, head: p.head, branch: p.branch, repo: p.repo, fixture: p.fixture, terms: p.terms,
      running, ready, attempted: p.attempted, cost, choice: p.choice, applied: p.applied, reviewSeconds: p.reviewSeconds, note: p.note,
      candidates: p.candidates.map((c, i) => ({ label: labels[i], patch: c.patch, blocked: c.blocked, result: c.result,
        ...(p.choice && { approach: c.approach, cwd: c.cwd, cost: known(runs[i]) ? runs[i].costUsd : null }) })) };
  }
  async function snapshot(pair, c) {
    const head = (await git(c.cwd, ['rev-parse', 'HEAD'])).trim();
    const branch = (await git(c.cwd, ['branch', '--show-current'])).trim();
    if (head !== pair.head || branch !== c.branch) refuse('Candidate branch changed.');
    const { patch, files } = await repairTree(c.cwd, true);
    if (c.patch !== undefined && c.patch !== patch) refuse('Candidate changed after review. Discard and start again.');
    c.patch = safe(patch);
    c.blocked = !patch ? 'No changes' : files.some(f => protectedFile.test(f) || pair.fixture.includes(f)) ? 'Changed tests or build inputs'
      : /^(?:Binary files |(?:new file |old |new )mode (?:120000|160000))/m.test(patch) || patch.includes('\uFFFD') ? 'Unsupported patch' : '';
    const choice = discover({ cwd: c.cwd }, pair.overrides).choices.find(x => x.id === 'test');
    if (!choice || testSummary(choice, c.cwd) !== pair.fixture) c.blocked = 'Test command changed';
  }
  async function apply(t, sprint, p) {
    const c = p.candidates[labels.indexOf(p.choice)];
    if (!c?.result?.passed || p.applied) refuse('Choose a passing candidate first.');
    await snapshot(p, c);
    if (c.blocked) refuse(c.blocked);
    const patch = join(dir, p.id + '.patch');
    writeFileSync(patch, c.patch, { flag: 'wx' });
    try {
      await git(p.source, ['apply', '--check', patch]);
      await validate(t, sprint, p);
      await git(p.source, ['apply', '--whitespace=nowarn', patch]);
      p.applied = true;
      save(p);
    } finally { rmSync(patch, { force: true }); }
  }
  async function act(t, sprint, b) {
    check();
    if (locks.has(t.key)) refuse('Comparison is busy. Wait for the current operation.');
    locks.add(t.key);
    try {
      if (b.action === 'start') await start(t, sprint, b);
      else {
        const p = load(t.key);
        if (!p || p.id !== b.id) refuse('Comparison changed. Reload first.');
        const state = view(t);
        if (b.action === 'stop' && state.running) {
          await Promise.all(receipts(p).filter(r => r && !r.finishedAt).map(r => headless.stop(t.key, r.id)));
        } else if (b.action === 'apply') await apply(t, sprint, p);
        else if (state.running || p.choice) refuse('Comparison is still running or already decided.');
        else if (b.action === 'choose' && b.choice === 'neither') {
          p.choice = 'neither';
        } else {
          if (!state.ready) refuse('Both writers must finish successfully. Inspect Runs or discard this comparison.');
          await validate(t, sprint, p);
          if (b.action === 'review' && !p.reviewed) {
            for (const c of p.candidates) await snapshot(p, c);
            p.reviewed = Date.now();
          } else if (b.action === 'test' && p.reviewed && !p.attempted) {
            for (const c of p.candidates) await snapshot(p, c);
            p.attempted = true;
            save(p);
            await testPatches(p, children);
            for (const c of p.candidates) await snapshot(p, c);
          } else if (b.action === 'choose') {
            const c = p.candidates[labels.indexOf(b.choice)];
            if (!c?.result?.passed || c.blocked) refuse('Choose a passing candidate or neither.');
            await snapshot(p, c);
            if (c.blocked) refuse(c.blocked);
            p.choice = b.choice;
          } else refuse('Action unavailable.');
        }
        if (p.choice && !state.choice) {
          p.note = String(b.note ?? '').trim().slice(0, 1000);
          p.reviewSeconds = p.reviewed ? Math.round((Date.now() - p.reviewed) / 1000) : null;
        }
        save(p);
      }
      return view(t);
    } finally { locks.delete(t.key); }
  }
  return { preview, act, view, shutdown: () => Promise.all(children.values().filter(c => c.pid).map(c => terminate(c.pid))) };
}
