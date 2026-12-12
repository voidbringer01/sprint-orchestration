// Headless Claude runs: one question about a ticket's repo, answered in the background by `claude -p` with read-only tools
// in the ticket worktree. Finished runs are kept in runs/<id>.json; nothing is changed, posted or committed.
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { suggestPrompt, triagePrompt } from '../prompts.mjs';

const MAX_PROMPT = 40_000;
const usd = n => `$${n.toFixed(2)}`;
const readOr = file => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };

const cliArgs = runUsd => ['-p', '--restricted', '--strict-mcp-config', '--tools', 'Read,Grep,Glob', '--permission-mode', 'dontAsk',
  '--no-session-persistence', '--max-budget-usd', String(runUsd), '--output-format', 'json'];

/** Runs the CLI with the prompt on stdin. Goes through the shell because Node cannot start npm's claude.cmd itself; args are never text from outside. */
function runCli(cli, args, { cwd, prompt, timeoutMs }) {
  return new Promise(resolve => {
    const child = spawn([`"${cli}"`, ...args].join(' '), { cwd, shell: true, windowsHide: true });
    let stdout = '', stderr = '', timedOut = false;
    const end = () => { clearTimeout(timer); resolve({ stdout, stderr, timedOut }); };
    const timer = setTimeout(() => {
      timedOut = true;
      // child.kill() would end only the shell and leave the CLI running.
      execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, end);
    }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', d => { stdout += d; });
    child.stderr.setEncoding('utf8').on('data', d => { stderr += d; });
    child.stdin.on('error', () => {}); // the CLI ended before it read the prompt
    child.on('error', e => { stderr += e.message; end(); });
    child.on('close', end);
    child.stdin.end(prompt);
  });
}

/** What the CLI said → { ok, result, error, costUsd }. A run that was killed counts with its whole limit: its real cost is not known. */
function outcome({ stdout, stderr, timedOut }, { runUsd, timeoutMs }) {
  const failed = (error, costUsd) => ({ ok: false, result: null, error, costUsd });
  if (timedOut) return failed(`Stopped after ${Math.round(timeoutMs / 60_000)} minutes without an answer.`, runUsd);
  let r = null;
  try { r = JSON.parse(stdout.trim().split('\n').at(-1)); } catch { /* it stopped before it started: see stderr */ }
  if (!r) return failed((stderr.trim() || stdout.trim()).slice(-500) || 'Claude ended without an answer.', 0);
  const costUsd = r.total_cost_usd ?? 0;
  if (r.subtype === 'error_max_budget_usd') return failed(`Stopped at the limit of ${usd(runUsd)} per run without an answer.`, costUsd);
  if (r.is_error || !r.result) return failed(r.result || r.errors?.join(' ') || 'Claude ended without an answer.', costUsd);
  return { ok: true, result: r.result, error: null, costUsd };
}

export function createHeadless({ dir, claude, which, claudeOn, limits, ticketRepos, ciDetail, ci, reviewThread, diffOf, events, changed, httpError, timeoutMs = 5 * 60_000 }) {
  const running = new Map(); // id -> run
  const day = at => new Date(at).toLocaleDateString('sv-SE');

  const saved = match => {
    let files = [];
    try { files = readdirSync(dir).filter(f => f.endsWith('.json') && match(f)); } catch { /* no run yet */ }
    return files.map(f => readOr(join(dir, f))).filter(Boolean);
  };
  const spentToday = () => saved(f => f.startsWith(day(Date.now()))).reduce((sum, r) => sum + r.costUsd, 0) + running.size * limits().runUsd;

  /** The runs of a ticket, newest first, without their prompts. */
  const list = key => [...running.values(), ...saved(f => f.includes(`_${key}_`))].filter(r => r.key === key)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt)).map(({ prompt, ...r }) => r);

  function needWorktree(r) {
    if (!r?.state.branch) throw httpError(400, 'Unknown repo, or it has no branch for this ticket.');
    if (!r.state.worktree) throw httpError(409, `${r.name} has no worktree for ${r.state.branch}: create it in the Repos tab first.`);
  }

  /** The failed CI build of a ticket repo that has a worktree to read in. */
  async function failedBuild(t, { repo }) {
    const r = (await ticketRepos(t))[Number(repo)];
    needWorktree(r);
    const { last, failure } = await ciDetail(r);
    if (!last || !ci().isFailed(last.state)) throw httpError(409, `The last build of ${r.state.branch} in ${r.name} did not fail.`);
    return { r, about: `Triage of ${r.name} ${ci().name} #${last.number}`, url: last.url, promptWith: diff => triagePrompt(t, r, { last, failure, diff }, ci().name) };
  }

  /** An open review comment of the pull request that the worktree of a ticket repo is for; `repo` is the folder name, as on the PR page. */
  async function openComment(t, { repo, pr: id, comment }) {
    const r = (await ticketRepos(t)).find(x => basename(x.path) === repo);
    needWorktree(r);
    const thread = await reviewThread(repo, id, comment), { pr } = thread;
    if (pr.source !== r.state.branch) throw httpError(409, `${r.name} #${pr.id} is for ${pr.source}, and the worktree of ${t.key} is on ${r.state.branch}.`);
    const outdated = !r.state.unpushed && !!pr.commit && !r.state.localSha.startsWith(pr.commit);
    return { r, about: `Suggested fix for ${r.name} PR #${pr.id}${thread.path ? `, ${thread.path}${thread.line ? `:${thread.line}` : ''}` : ''}`,
      url: pr.url, comment: thread.id, outdated, promptWith: diff => suggestPrompt(t, r, { thread, outdated, diff }) };
  }

  const SUBJECTS = { triage: failedBuild, suggest: openComment };
  async function subjectOf(t, q) {
    if (!Object.hasOwn(SUBJECTS, q.kind ?? '')) throw httpError(400, `kind must be one of: ${Object.keys(SUBJECTS).join(', ')}.`);
    return SUBJECTS[q.kind](t, q);
  }

  /** What the dialog shows before a run starts. */
  async function draft(t, q) {
    if (!claudeOn()) return { configured: false };
    const { r, about, url, outdated, promptWith } = await subjectOf(t, q), { runUsd, dayUsd } = limits();
    const [cli, diff] = await Promise.all([which(claude), diffOf(r)]);
    return { configured: true, cli: !!cli, about, url, folder: r.state.worktree, command: `claude ${cliArgs(runUsd).join(' ')}`,
      prompt: promptWith(diff), runUsd, dayUsd, spentToday: spentToday(), minutes: Math.round(timeoutMs / 60_000),
      dirty: r.state.dirty ?? 0, unpushed: r.state.unpushed ?? 0, outdated };
  }

  /** Starts what the dialog showed and answers at once; the event log and the pages hear when it is done. */
  async function start(t, b) {
    if (!claudeOn()) throw httpError(409, 'Claude sessions are turned off in Settings.');
    const prompt = String(b.prompt ?? '').trim();
    if (!prompt || prompt.length > MAX_PROMPT) throw httpError(400, `Prompt must be 1–${MAX_PROMPT} characters.`);
    const { r, about, url, comment } = await subjectOf(t, b);
    if (b.url !== url) throw httpError(409, `This would now be "${about}": close this and open it again.`);
    const cli = await which(claude);
    if (!cli) throw httpError(409, 'Claude Code CLI not found — install it, then try again.');
    // No await from here until the run is in `running`, so two clicks cannot both pass.
    const { runUsd, dayUsd } = limits(), spent = spentToday();
    if ([...running.values()].some(x => x.url === url && x.comment === comment)) throw httpError(409, `${about} is already running.`);
    if (running.size >= 2) throw httpError(409, 'Two runs are going already — wait for one to finish.');
    if (spent + runUsd > dayUsd) throw httpError(409, `A run may cost ${usd(runUsd)}, and ${usd(spent)} of ${usd(dayUsd)} for today is used. Change it in Settings → Services → Claude sessions.`);
    const now = new Date();
    const run = { id: `${day(now)}_${t.key}_${randomUUID().slice(0, 8)}`, key: t.key, kind: b.kind, repo: r.name, about, url, comment,
      commit: r.state.localSha, prompt, startedAt: now.toISOString(), finishedAt: null };
    running.set(run.id, run);
    changed('sessions', 0);
    runCli(cli, cliArgs(runUsd), { cwd: r.state.worktree, prompt, timeoutMs })
      .then(out => finish(run, outcome(out, { runUsd, timeoutMs })))
      .catch(e => console.warn(`[runs] ${run.id}: ${e.message}`));
    return { ok: true, id: run.id, about };
  }

  async function finish(run, result) {
    Object.assign(run, result, { finishedAt: new Date().toISOString() });
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${run.id}.json`), JSON.stringify(run, null, 2));
    } finally {
      running.delete(run.id);
      changed('sessions', 0);
    }
    await events.append({ kind: run.ok ? 'claude.run.done' : 'claude.run.failed', key: run.key, repo: run.repo, url: run.url,
      text: run.ok ? `${run.about} is ready` : `${run.about} failed: ${run.error.split('\n')[0].slice(0, 200)}` });
  }

  return { draft, start, list };
}
