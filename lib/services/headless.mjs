// Background runs: one question about a ticket's repo, answered by an agent CLI that can only read, in the ticket worktree. Finished runs are kept in runs/<id>.json; nothing is changed, posted or committed.
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { sessionFlag } from '../agents/copilot.mjs';
import { RUN_PREFIX } from '../sessions.mjs';
import { RUN_MODELS, agentShort } from '../../public/shell/features.js';
import { parseFindings, parsePrText } from '../parse.mjs';
import { describePrompt, reviewPrompt, suggestPrompt, triagePrompt } from '../prompts.mjs';

const MAX_PROMPT = 40_000;
const usd = n => `$${n.toFixed(2)}`;
const readOr = file => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };

const SETTINGS = 'Settings → Agents → Background runs and budget';
const ARGS = {
  claude: (a, runUsd, model) => ['-p', '--restricted', '--strict-mcp-config', '--tools', 'Read,Grep,Glob', '--permission-mode', 'dontAsk',
    '--no-session-persistence', '--max-budget-usd', String(runUsd), ...(model ? ['--model', model] : []), '--output-format', 'json'],
  // Without the user's config there is no sandbox mode for Windows, and then Codex refuses every command, reading too.
  codex: () => ['exec', '--sandbox', 'read-only', '--ephemeral', '--ignore-user-config', '-c', 'windows.sandbox="unelevated"', '--skip-git-repo-check', '--json', '-'],
  copilot: (a, runUsd, model, flag) => [flag, RUN_PREFIX + randomUUID().slice(9), '--available-tools', 'view', 'grep', 'glob', '--allow-tool', 'view', 'grep', 'glob',
    '--disable-builtin-mcps', '--no-ask-user', '--no-auto-update', '--silent'],
};
const argsOf = (a, runUsd, model, flag) => [...(a.demo ? [a.demo] : []), ...ARGS[a.id](a, runUsd, model, flag)];
const flagOf = async a => a.id === 'copilot' && !a.demo ? sessionFlag(a.cli) : '--resume';

/** Runs the CLI with the prompt on stdin. Anything but an .exe goes through the shell because Node cannot start npm's claude.cmd itself; args are never text from outside. */
function runCli(cli, args, { cwd, prompt, timeoutMs }) {
  const child = /\.exe$/i.test(cli) ? spawn(cli, args, { cwd, windowsHide: true }) : spawn([`"${cli}"`, ...args].join(' '), { cwd, shell: true, windowsHide: true });
  const { promise: done, resolve } = Promise.withResolvers();
  let stdout = '', stderr = '', stopped = null;
  const end = () => { clearTimeout(timer); resolve({ stdout, stderr, stopped, code: child.exitCode }); };
  function kill(reason) {
    if (stopped || child.exitCode != null || !child.pid) return false;
    stopped = reason;
    // child.kill() would end only the shell, or not what the CLI started, and leave the CLI running.
    return new Promise(accept => {
      execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, err => {
        if (err && child.exitCode == null && reason === 'user') {
          stopped = null;
          accept(false);
        } else {
          if (reason === 'timeout') end();
          accept(true);
        }
      });
    });
  }
  const timer = setTimeout(() => kill('timeout'), timeoutMs);
  child.stdout.setEncoding('utf8').on('data', d => { stdout += d; });
  child.stderr.setEncoding('utf8').on('data', d => { stderr += d; });
  child.stdin.on('error', () => {}); // the CLI ended before it read the prompt
  child.on('error', e => { stderr += e.message; end(); });
  child.on('close', end);
  child.stdin.end(prompt);
  return { done, stop: () => kill('user') };
}

const jsonLines = text => text.split('\n').flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } });
/** What Codex and Copilot answered: { result, error }. Neither says what the run cost. */
const ANSWER = {
  codex: ({ stdout }) => {
    const events = jsonLines(stdout);
    const last = type => events.findLast(e => e.type === type);
    const failed = last('turn.failed')?.error ?? (last('turn.completed') ? null : last('error'));
    return { result: events.findLast(e => e.type === 'item.completed' && e.item?.type === 'agent_message')?.item.text, error: failed?.message };
  },
  copilot: ({ stdout, stderr, code }) => ({ result: stdout.trim(), error: code ? stderr.trim() || stdout.trim() || `Copilot ended with code ${code}.` : null }),
};

const unfenced = text => text.trim().replace(/^```\w*\n([\s\S]*)\n```$/, '$1');
/** The parts of an answer that HQ works with: the findings of a review (null when it has none to read), the text of a pull request. */
const READ = {
  review: result => ({ review: parseFindings(result) }),
  describe: result => ({ pr: parsePrText(unfenced(result), ['it']).it }),
};

/** What the CLI said → { ok, result, error, costUsd }. A run whose real cost is not known counts with its whole limit: killed, crashed, or not Claude Code. */
function outcome(agent, { stdout, stderr, stopped, code }, { runUsd, timeoutMs }) {
  const failed = (error, costUsd) => ({ ok: false, result: null, error, costUsd });
  if (stopped === 'user') return failed('Stopped by you', runUsd);
  if (stopped === 'timeout') return failed(`Stopped after ${Math.round(timeoutMs / 60_000)} minutes without an answer.`, runUsd);
  const neverStarted = /^(error: (unknown |unexpected )?(option|argument) |spawn )/.test(stderr.trim());
  if (ANSWER[agent]) {
    const { result, error } = ANSWER[agent]({ stdout, stderr, code });
    if (result && !error) return { ok: true, result, error: null, costUsd: runUsd };
    return failed((error || stderr.trim()).slice(-500) || `${agentShort(agent)} ended without an answer.`, neverStarted ? 0 : runUsd);
  }
  let r = null;
  try { r = JSON.parse(stdout.trim().split('\n').at(-1)); } catch { /* it stopped before it started: see stderr */ }
  if (!r) return failed((stderr.trim() || stdout.trim()).slice(-500) || 'Claude ended without an answer.', neverStarted ? 0 : runUsd);
  const costUsd = r.total_cost_usd ?? 0;
  if (r.subtype === 'error_max_budget_usd') return failed(`Stopped at the limit of ${usd(runUsd)} per run without an answer.`, costUsd);
  if (r.is_error || !r.result) return failed(r.result || r.errors?.join(' ') || 'Claude ended without an answer.', costUsd);
  return { ok: true, result: r.result, error: null, costUsd };
}

export function createHeadless({ dir, runsOn, agentOptions, requireAgent, limits, ticketRepos, ciDetail, ci, reviewThread, diffOf, worktreeNow, hasCommit, events, changed, httpError, usageOf = () => null, timeoutMs = 5 * 60_000 }) {
  const running = new Map(); // id -> run
  const processes = new Map();
  const unsaved = []; // finished runs whose file could not be written
  const day = at => new Date(at).toLocaleDateString('sv-SE');

  const saved = match => {
    let files = [];
    try { files = readdirSync(dir).filter(f => f.endsWith('.json') && match(f)); } catch { /* no run yet */ }
    return [...unsaved.filter(r => match(r.id)), ...files.map(f => readOr(join(dir, f))).filter(r => r?.startedAt)];
  };
  const total = runs => runs.reduce((sum, r) => sum + (r.costUsd ?? r.runUsd ?? 0), 0);
  const limit = n => Number.isFinite(n) ? n : 0;
  function daily() {
    const today = day(Date.now()), active = [...running.values()];
    const finished = saved(f => f.startsWith(today));
    const reserved = total(active.filter(r => day(r.startedAt) === today));
    return { active, finished, reserved, spentToday: reserved + total(finished) };
  }

  /** With a budget for the ticket, its sessions and runs count against that; without one, its runs have their own limit. */
  function budget(t, kind, sprint) {
    const { key } = t, usage = usageOf(t, sprint), budgetUsd = usage?.budgetUsd ?? 0;
    const { models, ...l } = limits(), model = models?.[kind] ?? '';
    const [runUsd, dayUsd, runTicketUsd] = [l.runUsd, l.dayUsd, l.runTicketUsd ?? 2].map(limit);
    const { active, spentToday } = daily();
    // Runs saved before the ticket limit existed have no runUsd and do not count toward it.
    const spentTicket = budgetUsd ? usage.usd + total(active.filter(r => r.key === key))
      : total([...active, ...saved(f => f.includes(`_${key}_`))].filter(r => r.key === key && r.runUsd != null));
    const ticketLimit = budgetUsd || runTicketUsd;
    const exceeds = (spent, limit) => Number((spent + runUsd).toPrecision(14)) > limit;
    let blocked = '';
    if (![runUsd, dayUsd, runTicketUsd].every(n => n > 0)) blocked = `Background runs are turned off: a limit is 0 or invalid in ${SETTINGS}.`;
    else if (exceeds(spentTicket, ticketLimit)) blocked = `A run may cost ${usd(runUsd)}, and ${usd(spentTicket)} of ${usd(ticketLimit)} for ${key} is used${budgetUsd ? ' by its sessions and runs' : ''}. Change it in ${SETTINGS}.`;
    else if (exceeds(spentToday, dayUsd)) blocked = `A run may cost ${usd(runUsd)}, and ${usd(spentToday)} of ${usd(dayUsd)} for today is used. Change it in ${SETTINGS}.`;
    return { claudeModel: model, runUsd, dayUsd, ticketLimit, spentToday, spentTicket, usage, blocked };
  }

  /** The model setting names Claude models; the other agents run with the model their own CLI is set to. */
  function modelOf(id, claudeModel) {
    if (id !== 'claude') return { model: '', blocked: '' };
    return { model: claudeModel, blocked: RUN_MODELS.some(([m]) => m === claudeModel) ? '' : `Choose a valid model in ${SETTINGS}.` };
  }

  /** The runs of a ticket, newest first, without their prompts. */
  const newest = runs => runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt)).map(({ prompt, ...r }) => r);
  const list = key => newest([...running.values(), ...saved(f => f.includes(`_${key}_`))].filter(r => r.key === key));

  function dashboard() {
    const { active, finished, reserved, spentToday } = daily();
    return { runs: [...newest(active), ...newest(finished)], reserved, spentToday, dayUsd: limit(limits().dayUsd) };
  }

  /** What the finished runs since a day (YYYY-MM-DD) cost, one row per run. */
  const costs = since => saved(f => f.slice(0, 10) >= since).filter(r => r.costUsd > 0).map(r => ({ key: r.key, day: day(r.startedAt), usd: r.costUsd }));

  /** The repo with the state its worktree has now, or why a run cannot read there. */
  async function inWorktree(r) {
    if (!r?.state.branch) throw httpError(400, 'Unknown repo, or it has no branch for this ticket.');
    if (!r.state.worktree) throw httpError(409, `${r.name} has no worktree for ${r.state.branch}: create it in the Repos tab first.`);
    if (!existsSync(r.state.worktree)) throw httpError(409, `The worktree folder of ${r.name} is gone: ${r.state.worktree}. \`git worktree prune\` in the repo cleans that up; then create it again.`);
    return { ...r, state: { ...r.state, ...await worktreeNow(r.state) } };
  }

  /** The failed CI build of a ticket repo that has a worktree to read in. */
  async function failedBuild(t, { repo }) {
    const r = await inWorktree((await ticketRepos(t))[Number(repo)]);
    const { last, failure } = await ciDetail(r);
    if (!last || !ci().isFailed(last.state)) throw httpError(409, `The last build of ${r.state.branch} in ${r.name} did not fail.`);
    const outdated = r.state.behind > 0;
    return { r, about: `Triage of ${r.name} ${ci().name} #${last.number}`, url: last.url, outdated, promptWith: diff => triagePrompt(t, r, { last, failure, outdated, diff }, ci().name) };
  }

  /** An open review comment of the pull request that the worktree of a ticket repo is for; `repo` is the folder name, as on the PR page. */
  async function openComment(t, { repo, pr: id, comment }) {
    const r = await inWorktree((await ticketRepos(t)).find(x => basename(x.path) === repo));
    const thread = await reviewThread(repo, id, comment), { pr } = thread;
    if (pr.source !== r.state.branch) throw httpError(409, `${r.name} #${pr.id} is for ${pr.source}, and the worktree of ${t.key} is on ${r.state.branch}.`);
    const outdated = !!pr.commit && !await hasCommit(r.state.worktree, pr.commit);
    return { r, about: `Suggested fix for ${r.name} PR #${pr.id}${thread.path ? `, ${thread.path}${thread.line ? `:${thread.line}` : ''}` : ''}`,
      url: pr.url, comment: thread.id, outdated, promptWith: diff => suggestPrompt(t, r, { thread, outdated, diff }) };
  }

  /** The branch of a ticket repo as its worktree has it: `about` names the commit, so a later one is another subject. */
  const onBranch = (what, promptOf, reads) => async (t, { repo }) => {
    const r = await inWorktree((await ticketRepos(t))[Number(repo)]);
    if (!reads(r.state)) throw httpError(409, `${r.state.branch} in ${r.name} has no ${r.state.stage === 'merged' ? 'unmerged ' : ''}changes against ${r.state.baseRef ?? 'its base'}.`);
    const outdated = r.state.behind > 0;
    return { r, about: `${what} ${r.name} at ${r.state.localSha.slice(0, 7)}`, url: null, outdated, promptWith: diff => promptOf(t, r, { outdated, diff }) };
  };
  const hasCommits = s => ['commits', 'pushed'].includes(s.stage);

  const SUBJECTS = { triage: failedBuild, suggest: openComment,
    review: onBranch('Review of', reviewPrompt, s => hasCommits(s) || s.dirty > 0),
    describe: onBranch('PR description for', describePrompt, hasCommits) };
  async function subjectOf(t, q) {
    if (!Object.hasOwn(SUBJECTS, q.kind ?? '')) throw httpError(400, `kind must be one of: ${Object.keys(SUBJECTS).join(', ')}.`);
    return SUBJECTS[q.kind](t, q);
  }

  /** The agents, commands and limits a run of this kind has now, whatever it is about. */
  async function terms(t, kind, sprint) {
    const { agents, preferred } = runsOn() ? await agentOptions(t.key) : { agents: [] };
    if (!agents.some(a => a.enabled)) return { configured: false };
    const { claudeModel, ...allowance } = budget(t, kind, sprint);
    const choices = await Promise.all(agents.filter(a => a.enabled).map(async a => {
      const { model, blocked } = modelOf(a.id, claudeModel);
      return { id: a.id, name: a.name, enabled: true, ready: a.ready, message: a.message, model, blocked: allowance.blocked || blocked, stopsAtLimit: a.id === 'claude',
        command: a.ready ? `${a.id} ${argsOf({ ...a, demo: null }, allowance.runUsd, model, await flagOf(a)).join(' ')}` : '' };
    }));
    return { configured: true, agents: choices, preferred, ...allowance, minutes: Math.round(timeoutMs / 60_000) };
  }

  /** What the dialog shows before a run starts. */
  async function draft(t, q, sprint) {
    const can = await terms(t, q.kind, sprint);
    if (!can.configured) return can;
    const { r, about, url, outdated, promptWith } = await subjectOf(t, q);
    return { ...can, about, url, folder: r.state.worktree, prompt: promptWith(await diffOf(r)), dirty: r.state.dirty ?? 0, unpushed: r.state.unpushed ?? 0, outdated };
  }

  /** Starts what the dialog showed and answers at once; the event log and the pages hear when it is done. `automatic`: the ticket's pipeline starts it. */
  async function start(t, b, sprint, { automatic = false } = {}) {
    if (!runsOn()) throw httpError(409, 'Background runs are turned off in Settings.');
    const prompt = String(b.prompt ?? '').trim();
    if (!prompt || prompt.length > MAX_PROMPT) throw httpError(400, `Prompt must be 1–${MAX_PROMPT} characters.`);
    const { r, about, url, comment } = await subjectOf(t, b);
    if ((b.url ?? null) !== url || (b.about != null && b.about !== about)) throw httpError(409, `This would now be "${about}": close this and open it again.`);
    const a = await requireAgent(b.agent);
    const flag = await flagOf(a);
    // No await from here until the run is in `running`, so two clicks cannot both pass.
    const { runUsd, claudeModel, blocked } = budget(t, b.kind, sprint), { model, blocked: wrongModel } = modelOf(a.id, claudeModel);
    if (blocked || wrongModel) throw httpError(409, blocked || wrongModel);
    if ([...running.values()].some(x => x.key === t.key && x.about === about && x.url === url && x.comment === comment)) throw httpError(409, `${about} is already running.`);
    if (running.size >= 2) throw httpError(409, 'Two runs are going already — wait for one to finish.');
    if ((b.model != null && b.model !== model) || (b.runUsd != null && b.runUsd !== runUsd)) throw httpError(409, 'Run settings changed. Close this dialog and open it again.');
    const now = new Date();
    const run = { id: `${day(now)}_${t.key}_${randomUUID().slice(0, 8)}`, key: t.key, agent: a.id, kind: b.kind, repo: r.name, about, url, comment,
      commit: r.state.localSha, ...(automatic && { automatic }), prompt, runUsd, model, startedAt: now.toISOString(), finishedAt: null };
    const job = runCli(a.cli, argsOf(a, runUsd, model, flag), { cwd: r.state.worktree, prompt, timeoutMs });
    processes.set(run.id, job);
    running.set(run.id, run);
    changed('sessions', 0);
    job.done
      .then(out => finish(run, outcome(a.id, out, { runUsd, timeoutMs })))
      .catch(e => console.warn(`[runs] ${run.id}: ${e.message}`));
    return { ok: true, id: run.id, about };
  }

  async function stop(key, id) {
    if (!id || typeof id !== 'string') throw httpError(400, 'A run id is required.');
    const run = running.get(id), job = processes.get(id);
    if (!run || run.key !== key) throw httpError(409, 'That run is no longer running on this ticket.');
    if (!await job.stop()) throw httpError(409, 'Could not stop this run. Check its status and try again if it is still running.');
    await job.done;
    return { ok: true, about: run.about };
  }

  async function finish(run, result) {
    Object.assign(run, result, result.ok && READ[run.kind]?.(result.result), { finishedAt: new Date().toISOString() });
    let note = '';
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${run.id}.json`), JSON.stringify(run, null, 2));
    } catch (e) {
      unsaved.push(run);
      note = ` (not saved, so it is gone when HQ stops: ${e.message})`;
    }
    running.delete(run.id);
    processes.delete(run.id);
    changed('sessions', 0);
    await events.append({ kind: run.ok ? 'agent.run.done' : 'agent.run.failed', key: run.key, repo: run.repo, url: run.url,
      text: (run.ok ? `${run.about} is ready` : `${run.about} failed: ${run.error.split('\n')[0].slice(0, 200)}`) + note });
  }

  return { draft, terms, start, stop, list, costs, dashboard, active: () => [...running.values()] };
}
