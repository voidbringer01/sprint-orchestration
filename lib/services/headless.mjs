// Read runs and opt-in Claude writes share the same ticket and daily reservations.
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { retryRead } from './pipeline.mjs';
import { sessionFlag } from '../agents/copilot.mjs';
import { RUN_PREFIX } from '../sessions.mjs';
import { RUN_MODELS, agentShort } from '../../public/shell/features.js';
import { git, normPath } from '../git.mjs';
import { insideRoot } from '../repos.mjs';
import { statusWord } from '../checks.mjs';
import { parseFindings, parsePrText } from '../parse.mjs';
import { parseTalk } from '../standup.mjs';
import { describePrompt, reviewPrompt, suggestPrompt, triagePrompt, writePrompt } from '../prompts.mjs';

const writes = kind => ['implement', 'fixbuild', 'rework'].includes(kind);

// Build a Git tree without touching the user's staging area or writing unreviewed blobs to their object store.
export async function repairTree(cwd, includePatch = false) {
  const objects = (await git(cwd, ['rev-parse', '--path-format=absolute', '--git-path', 'objects'])).trim();
  const temp = mkdtempSync(join(tmpdir(), 'hq-repair-'));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(temp, 'index'), GIT_OBJECT_DIRECTORY: temp, GIT_ALTERNATE_OBJECT_DIRECTORIES: objects };
    await git(cwd, ['read-tree', 'HEAD'], { env });
    await git(cwd, ['add', '-A'], { env });
    if (includePatch) {
      const diff = ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-renames'];
      const files = (await git(cwd, [...diff, '--name-only', '-z', 'HEAD'], { env })).split('\0').filter(Boolean);
      const patch = await git(cwd, [...diff, '--full-index', '--src-prefix=a/', '--dst-prefix=b/', 'HEAD'], { env, maxBuffer: 512 * 1024 });
      return { files, patch };
    }
    return (await git(cwd, ['write-tree'], { env })).trim();
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export function repeatedFailure(runs, { kind, repo, branch, commit, url, prompt }) {
  if (!commit || writes(kind)) return false;
  const recent = runs.filter(r => r.kind === kind && r.repo === repo && r.branch === branch)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 3);
  return recent.length === 3 && recent.every(r => r.finishedAt && !r.ok && r.error && r.error === recent[0].error &&
    r.commit === commit && r.url === url && r.prompt?.trim() === prompt.trim());
}
const MAX_PROMPT = 40_000;
const usd = n => `$${n.toFixed(2)}`;
const readOr = file => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };

const SETTINGS = 'Settings → Agents → Background runs and budget';
const ARGS = {
  claude: (a, runUsd, model, flag, write) => ['-p', '--restricted', '--strict-mcp-config', '--tools', ...(write ? ['Read,Grep,Glob,Edit,Write', '--allowedTools', 'Edit,Write'] : ['Read,Grep,Glob']), '--permission-mode', 'dontAsk',
    '--no-session-persistence', '--max-budget-usd', String(runUsd), ...(model ? ['--model', model] : []), '--output-format', 'stream-json', '--verbose'],
  // Without the user's config there is no sandbox mode for Windows, and then Codex refuses every command, reading too.
  codex: () => ['exec', '--sandbox', 'read-only', '--ephemeral', '--ignore-user-config', '-c', 'windows.sandbox="unelevated"', '--skip-git-repo-check', '--json', '-'],
  copilot: (a, runUsd, model, flag) => [flag, RUN_PREFIX + randomUUID().slice(9), '--available-tools', 'view', 'grep', 'glob', '--allow-tool', 'view', 'grep', 'glob',
    '--disable-builtin-mcps', '--no-ask-user', '--no-auto-update', '--silent'],
};
const argsOf = (a, runUsd, model, flag, write) => [...(a.demo ? [a.demo] : []), ...ARGS[a.id](a, runUsd, model, flag, write)];
const flagOf = async a => a.id === 'copilot' && !a.demo ? sessionFlag(a.cli) : '--resume';

/** Runs the CLI with the prompt on stdin. Anything but an .exe goes through the shell because Node cannot start npm's claude.cmd itself; args are never text from outside. */
export function claudeStream(onQuota) {
  let tail = '', result = '', quota;
  function line(text) {
    let record;
    try { record = JSON.parse(text); } catch { return; }
    if (record?.type === 'result') result = text;
    if (record?.type === 'rate_limit_event') {
      const signal = quotaEvent(text);
      if (signal) {
        quota = signal;
        onQuota?.(signal);
      }
    }
  }
  return {
    accept(chunk) {
      const lines = (tail + chunk).split('\n');
      tail = lines.pop();
      for (const item of lines) line(item);
    },
    finish() {
      if (tail) line(tail);
      return { stdout: result, quota };
    },
  };
}

function runCli(cli, args, { cwd, prompt, timeoutMs, onQuota }) {
  const child = /\.exe$/i.test(cli) ? spawn(cli, args, { cwd, windowsHide: true }) : spawn([`"${cli}"`, ...args].join(' '), { cwd, shell: true, windowsHide: true });
  const { promise: done, resolve } = Promise.withResolvers();
  let stdout = '', stderr = '', stopped = null;
  const stream = args.includes('stream-json') ? claudeStream(onQuota) : null;
  const end = () => { clearTimeout(timer); resolve({ stdout, ...stream?.finish(), stderr, stopped, code: child.exitCode }); };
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
  child.stdout.setEncoding('utf8').on('data', d => { if (stream) stream.accept(d); else stdout += d; });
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

/** The text of the line a finding is about, so that Changes finds it again after an edit; null when there is none. The path is what an agent wrote. */
function lineOf(cwd, { file, line }) {
  if (!file || !line) return null;
  try {
    const path = realpathSync.native(join(cwd, file));
    if (!insideRoot(path, realpathSync.native(cwd)) || statSync(path).size > 1 << 20) return null;
    return readFileSync(path, 'utf8').split('\n')[line - 1]?.replace(/\r$/, '').slice(0, 2000) ?? null;
  } catch { return null; }
}

const unfenced = text => text.trim().replace(/^```\w*\n([\s\S]*)\n```$/, '$1');
/** The parts of an answer that HQ works with: the findings of a review (null when it has none to read), the text of a pull request. */
const READ = {
  review: result => ({ review: parseFindings(result) }),
  describe: result => ({ pr: parsePrText(unfenced(result), ['it']).it }),
  standup: result => ({ talk: parseTalk(result) }),
};

/** What the CLI said → { ok, result, error, costUsd }. A run whose real cost is not known counts with its whole limit: killed, crashed, or not Claude Code. */
function outcome(agent, { stdout, stderr, stopped, code }, { runUsd, timeoutMs }) {
  const failed = (error, costUsd, reported = false) => ({ ok: false, result: null, error, costUsd, ...(!reported && { costUnknown: true }) });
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
  const reported = Number.isFinite(r.total_cost_usd) && r.total_cost_usd >= 0;
  const costUsd = reported ? r.total_cost_usd : runUsd;
  if (r.subtype === 'error_max_budget_usd') return failed(`Stopped at the limit of ${usd(runUsd)} per run without an answer.`, costUsd, reported);
  if (r.is_error || !r.result) return failed(r.result || r.errors?.join(' ') || 'Claude ended without an answer.', costUsd, reported);
  return { ok: true, result: r.result, error: null, costUsd, ...(!reported && { costUnknown: true }) };
}

export function quotaEvent(stdout) {
  for (const line of stdout.trim().split('\n').reverse()) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event?.type !== 'rate_limit_event') continue;
    const info = event.rate_limit_info;
    if (info?.status === 'rejected') {
      const reset = info.resetsAt;
      return { rejected: true, until: Number.isSafeInteger(reset) && reset > 0 && reset < 1e11 ? reset * 1000 : null };
    }
    if (['allowed', 'allowed_warning'].includes(info?.status)) return { rejected: false };
  }
}

export function quotaPause(signal, now = Date.now()) {
  if (!signal?.rejected || signal.until && signal.until <= now) return '';
  return signal.until ? 'Provider limit until ' + new Date(signal.until).toISOString() : 'Provider limit. Reset unknown. Retry manually after checking the provider.';
}

export function runway(history, remaining) {
  const groups = new Map();
  for (const r of history) {
    if (!r.ok || r.costUnknown || r.interrupted || r.agent !== 'claude' || !Number.isFinite(r.costUsd) || r.costUsd <= 0) continue;
    if (!groups.has(r.kind)) groups.set(r.kind, []);
    const sample = groups.get(r.kind);
    if (sample.length < 10) sample.push(r.costUsd);
  }
  return Array.from(groups, ([kind, sample]) => {
    const low = Math.min(...sample), high = Math.max(...sample);
    const hits = sample.slice(0, -2).filter((cost, i) => {
      const prior = sample.slice(i + 1);
      return cost >= Math.min(...prior) && cost <= Math.max(...prior);
    }).length;
    return { kind, low, high, count: sample.length, hits, fits: remaining >= high };
  });
}

export function createHeadless({ usage, recoveryStatus = () => 'Unknown', dir, runsOn, conflict, implementPreset, writesOn = () => false, agentOptions, requireAgent, limits, ticketRepos, ciDetail, ci, reviewThread, diffOf, worktreeNow, hasCommit, events, changed, httpError, usageOf = () => null, timeoutMs = 5 * 60_000, redact = s => s, buildAsked = () => {} }) {
  function duration(kind) {
    if (!writes(kind)) return timeoutMs;
    const { writeMinutes } = limits();
    return (writeMinutes > 0 && writeMinutes * 60_000 <= 2 ** 31 - 1 ? writeMinutes : 20) * 60_000;
  }
  const running = new Map(); // id -> run
  const processes = new Map();
  const unsaved = []; // finished runs whose file could not be written
  const day = at => new Date(at).toLocaleDateString('sv-SE');

  const saved = match => {
    let files = [];
    try { files = readdirSync(dir).filter(f => f.endsWith('.json') && match(f)); } catch { /* no run yet */ }
    return [...unsaved.filter(r => match(r.id)), ...files.map(f => readOr(join(dir, f))).filter(r => r?.startedAt && !running.has(r.id) && !unsaved.some(u => u.id === r.id))];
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
    // A standup or sprint review belongs to no ticket: only the limits per run and per day count.
    const { key } = t, whole = kind === 'standup', usage = whole ? null : usageOf(t, sprint), budgetUsd = usage?.budgetUsd ?? 0;
    const { models, ...l } = limits(key), model = models?.[writes(kind) ? 'implement' : kind] ?? '';
    const [runUsd, dayUsd, runTicketUsd] = [l.stepUsd?.[kind] ?? (writes(kind) ? l.writeRunUsd : l.runUsd), l.dayUsd, l.runTicketUsd ?? 100].map(limit);
    const { active, spentToday } = daily();
    // Runs saved before the ticket limit existed have no runUsd and do not count toward it.
    const spentTicket = whole ? 0 : budgetUsd ? usage.usd + total(active.filter(r => r.key === key))
      : total([...active, ...saved(f => f.includes(`_${key}_`))].filter(r => r.key === key && r.runUsd != null));
    const ticketLimit = whole ? dayUsd : budgetUsd || runTicketUsd;
    const exceeds = (spent, limit) => Number((spent + runUsd).toPrecision(14)) > limit;
    let blocked = '';
    if (l.stepUsd?.[kind] === 0 && (writes(kind) ? l.writeRunUsd : l.runUsd) > 0)
      blocked = 'This step is disabled. Check More → Budgets on the ticket and the step limit in Settings → Agents.';
    else if (writes(kind) && runUsd <= 0) blocked = `Set a positive write run limit in ${SETTINGS}.`;
    else if (![runUsd, dayUsd, runTicketUsd].every(n => n > 0)) blocked = `Background runs are turned off: a limit is 0 or invalid in ${SETTINGS}.`;
    const overBudget = !blocked && (exceeds(spentTicket, ticketLimit) || exceeds(spentToday, dayUsd));
    const confirmation = overBudget ? JSON.stringify([key, kind, runUsd, ticketLimit, spentTicket, dayUsd, spentToday]) : null;
    if (overBudget && exceeds(spentTicket, ticketLimit)) blocked = `A run may cost ${usd(runUsd)}, and ${usd(spentTicket)} of ${usd(ticketLimit)} for ${key} is used${budgetUsd ? ' by its sessions and runs' : ''}. Change it in ${SETTINGS}.`;
    else if (overBudget) blocked = `A run may cost ${usd(runUsd)}, and ${usd(spentToday)} of ${usd(dayUsd)} for today is used. Change it in ${SETTINGS}.`;
    return { claudeModel: model, runUsd, dayUsd, ticketLimit, spentToday, spentTicket, usage, blocked, confirmation };
  }

  /** The model setting names Claude models; the other agents run with the model their own CLI is set to. */
  function modelOf(id, claudeModel) {
    if (id !== 'claude') return { model: '', blocked: '' };
    return { model: claudeModel, blocked: RUN_MODELS.some(([m]) => m === claudeModel) ? '' : `Choose a valid model in ${SETTINGS}.` };
  }

  /** The runs of a ticket, newest first, without their prompts. */
  function newest(runs) {
    const enabled = writesOn();
    const attempted = new Set(runs.map(r => r.repairOf).filter(Boolean));
    return runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt)).map(({ prompt, ...r }) => {
      if (enabled && r.ok && r.branch && !attempted.has(r.id) && (r.kind === 'triage' || (r.kind === 'suggest' && r.pr))) r.canWrite = true;
      return r;
    });
  }
  const list = key => newest([...running.values(), ...saved(f => f.includes(`_${key}_`))].filter(r => r.key === key));

  function dashboard() {
    const { active, finished, reserved, spentToday } = daily();
    return { runs: [...newest(active), ...newest(finished)], reserved, spentToday, dayUsd: limit(limits().dayUsd) };
  }

  /** What the finished runs since a day (YYYY-MM-DD) cost, one row per run. */
  function interrupted(key, r) {
    const last = list(key).find(x => writes(x.kind) && x.repo === r.name && x.branch === r.state.branch);
    return last?.interrupted ? last.id : null;
  }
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
    const { job, last, failure } = await ciDetail(r);
    if (!last || !ci().isFailed(last.state)) throw httpError(409, `The last build of ${r.state.branch} in ${r.name} did not fail.`);
    const outdated = r.state.behind > 0;
    return { r, job, failedSha: last.sha, build: last.number, workflow: last.workflow, failure, about: `Triage of ${r.name} ${ci().name} #${last.number}`, url: last.url, outdated, promptWith: diff => triagePrompt(t, r, { last, failure, outdated, diff }, ci().name) };
  }

  /** An open review comment of the pull request that the worktree of a ticket repo is for; `repo` is the folder name, as on the PR page. */
  async function openComment(t, { repo, pr: id, comment }) {
    const r = await inWorktree((await ticketRepos(t)).find(x => basename(x.path) === repo));
    const thread = await reviewThread(repo, id, comment), { pr } = thread;
    if (pr.source !== r.state.branch) throw httpError(409, `${r.name} #${pr.id} is for ${pr.source}, and the worktree of ${t.key} is on ${r.state.branch}.`);
    const outdated = !!pr.commit && !await hasCommit(r.state.worktree, pr.commit);
    return { r, pr: pr.id, thread, about: `Suggested fix for ${r.name} PR #${pr.id}${thread.path ? `, ${thread.path}${thread.line ? `:${thread.line}` : ''}` : ''}`,
      url: pr.url, comment: thread.id, outdated, promptWith: diff => suggestPrompt(t, r, { thread, outdated, diff }) };
  }

  async function implement(t, { repo }) {
    if (!t.plan || !statusWord(t.plan.status) || statusWord(t.plan.status) === 'planned') throw httpError(409, 'Approve the plan first by setting the ticket in progress.');
    const r = await inWorktree((await ticketRepos(t))[Number(repo)]);
    return { r, about: 'Implement the plan in ' + r.name, url: null, promptWith: async () => writePrompt(await implementPreset(t, r)) };
  }

  async function followUp(t, { kind, from }) {
    const fix = kind === 'fixbuild';
    const history = list(t.key);
    const previous = history.find(x => x.id === from && x.ok && x.kind === (fix ? 'triage' : 'suggest'));
    if (!previous) throw httpError(409, 'Open a successful answer on this ticket first.');
    if (history.some(x => x.repairOf === from)) throw httpError(409, 'Already attempted. Check the result and start a fresh investigation before another repair.');
    const subject = fix ? await failedBuild(t, { repo: (await ticketRepos(t)).findIndex(r => r.name === previous.repo) })
      : await openComment(t, { repo: previous.folder, pr: previous.pr, comment: previous.comment });
    if (fix && (subject.job !== previous.job || subject.workflow !== previous.workflow || subject.build !== previous.build ||
        !subject.job || !subject.failedSha || subject.failedSha !== previous.failedSha || subject.failedSha !== previous.commit))
      throw httpError(409, 'The failed CI job or revision changed or is unknown. Refresh CI and investigate again.');
    if (subject.url !== previous.url || subject.r.name !== previous.repo || subject.r.state.branch !== previous.branch ||
        (!fix && (subject.comment !== previous.comment || subject.outdated))) throw httpError(409, 'The build or pull request changed. Get a new answer first.');
    const reply = fix ? undefined : previous.result.split(/^Reply:/im)[1]?.split(/^Not checked:/im)[0].trim();
    const about = subject.about.replace(fix ? 'Triage of' : 'Suggested fix for', fix ? 'Fix' : 'Rework');
    const evidence = fix ? JSON.stringify(subject.failure) : subject.thread.text;
    return { ...subject, about, reply, expectedCommit: previous.commit, promptWith: () => writePrompt(about, evidence, previous.result) };
  }

  /** The branch of a ticket repo as its worktree has it: `about` names the commit, so a later one is another subject. */
  const onBranch = (what, promptOf, reads) => async (t, { repo }) => {
    const r = await inWorktree((await ticketRepos(t))[Number(repo)]);
    if (!reads(r.state)) throw httpError(409, `${r.state.branch} in ${r.name} has no ${r.state.stage === 'merged' ? 'unmerged ' : ''}changes against ${r.state.baseRef ?? 'its base'}.`);
    const outdated = r.state.behind > 0;
    return { r, about: `${what} ${r.name} at ${r.state.localSha.slice(0, 7)}`, url: null, outdated, promptWith: diff => promptOf(t, r, { outdated, diff }) };
  };
  const hasCommits = s => ['commits', 'pushed'].includes(s.stage);

  async function ownSubject(t) {
    if (!t.subject) throw httpError(400, 'Start this from the Standup or Sprint review page.');
    return t.subject;
  }

  const SUBJECTS = { standup: ownSubject, triage: failedBuild, suggest: openComment, implement, fixbuild: followUp, rework: followUp,
    review: onBranch('Review of', reviewPrompt, s => hasCommits(s) || s.dirty > 0),
    describe: onBranch('PR description for', describePrompt, hasCommits) };
  async function subjectOf(t, q) {
    if (!Object.hasOwn(SUBJECTS, q.kind ?? '')) throw httpError(400, `kind must be one of: ${Object.keys(SUBJECTS).join(', ')}.`);
    const subject = await SUBJECTS[q.kind](t, q);
    if (writes(q.kind)) {
      const { state } = subject.r;
      if (q.kind !== 'implement') Object.assign(state, await worktreeNow(state));
      if (q.kind !== 'implement' && (!subject.expectedCommit || subject.expectedCommit !== state.localSha || subject.outdated))
        throw httpError(409, 'The revision changed. Investigate the current worktree before repairing it.');
      if (state.dirty !== 0) throw httpError(409, 'Commit or set aside uncommitted changes first.');
      if (state.checkedBranch !== state.branch) throw httpError(409, 'The worktree branch changed. Rescan first.');
    }
    return subject;
  }

  /** The agents, commands and limits a run of this kind has now, whatever it is about. */
  function providerPause(id) {
    if (id !== 'claude') return {};
    const history = [...running.values(), ...saved(() => true)].filter(r => r.agent === id);
    const observed = r => r.quotaAt ?? r.finishedAt ?? r.startedAt;
    const last = history.filter(r => r.quota)
      .sort((a, b) => observed(b).localeCompare(observed(a)) || Number(b.quota.rejected) - Number(a.quota.rejected))[0];
    const quota = quotaPause(last?.quota);
    if (!quota || history.some(r => r.ok && r.quotaRetry === last.id && last.id)) return {};
    if (last.quota.until || !last.id || running.has(last.id) || [...running.values()].some(r => r.quotaRetry === last.id)) return { quota };
    return { quota, quotaRetry: last.id };
  }
  async function terms(t, kind, sprint) {
    const write = writes(kind);
    const { agents, preferred } = runsOn() ? await agentOptions(t.key) : { agents: [] };
    if (!agents.some(a => a.enabled && (!write || a.id === 'claude'))) return { configured: false };
    const { claudeModel, ...allowance } = budget(t, kind, sprint);
    const choices = await Promise.all(agents.filter(a => a.enabled && (!write || a.id === 'claude')).map(async a => {
      const { model, blocked } = modelOf(a.id, claudeModel);
      const { quota = '', quotaRetry } = providerPause(a.id);
      return { quota, quotaRetry, id: a.id, name: a.name, enabled: true, ready: a.ready, message: a.message, model, manualBlock: blocked || (quotaRetry ? '' : quota), blocked: allowance.blocked || blocked || (quotaRetry ? '' : quota), stopsAtLimit: a.id === 'claude',
        command: a.ready ? `${a.id} ${argsOf({ ...a, demo: null }, allowance.runUsd, model, await flagOf(a), write).join(' ')}` : '' };
    }));
    return { configured: true, agents: choices, preferred: write ? 'claude' : preferred, ...allowance, minutes: Math.round(duration(kind) / 60_000) };
  }

  /** What the dialog shows before a run starts. */
  async function reconcile(t, r, id) {
    const last = list(t.key).find(run => run.id === id);
    const status = await retryRead(() => recoveryStatus(t)).catch(() => 'Unavailable · check manually');
    return [last?.before || 'Unknown starting revision', r.state.localSha, t.plan?.status || 'No plan status', status].join(' → ');
  }

  async function draft(t, q, sprint) {
    const can = await terms(t, q.kind, sprint);
    if (!can.configured) return can;
    const { r, about, url, outdated, promptWith } = await subjectOf(t, q);
    const prompt = await promptWith(writes(q.kind) || q.kind === 'standup' ? null : await diffOf(r));
    const pause = !r.state.dirty && !writes(q.kind) && repeatedFailure(saved(f => f.includes('_' + t.key + '_')),
      { kind: q.kind, repo: r.name, branch: r.state.branch, commit: r.state.localSha, url, prompt });
    const ranges = runway(newest(saved(() => true)), Math.min(can.ticketLimit - can.spentTicket, can.dayUsd - can.spentToday));
    const prior = writes(q.kind) && interrupted(t.key, r);
    const recovery = prior && await reconcile(t, r, prior);
    return { ...can, ranges, interrupted: prior, recovery, about, url, folder: r.state.worktree, branch: r.state.branch, before: r.state.localSha, prompt, pause, dirty: r.state.dirty ?? 0, unpushed: r.state.unpushed ?? 0, outdated: outdated || (writes(q.kind) && r.state.behind > 0) };
  }

  /** Starts what the dialog showed and answers at once; the event log and the pages hear when it is done. `automatic`: the ticket's pipeline starts it. */
  async function start(t, b, sprint, { automatic = false, stillApproved } = {}) {
    if (!runsOn()) throw httpError(409, 'Background runs are turned off in Settings.');
    const prompt = String(b.prompt ?? '').trim();
    if (!prompt || prompt.length > MAX_PROMPT) throw httpError(400, `Prompt must be 1–${MAX_PROMPT} characters.`);
    const write = writes(b.kind);
    if (write && automatic && !stillApproved?.()) throw httpError(409, 'Automatic writes require ticket approval.');
    if (automatic && write && (statusWord(t.plan?.status) === 'blocked' || (b.kind === 'implement' && statusWord(t.plan?.status) !== 'in progress')))
      throw httpError(409, 'Unblock the ticket and set the implementation plan in progress before automatic edits.');
    if (write && b.agent !== 'claude') throw httpError(409, 'Only Claude Code can change files.');
    const { r, about, url, comment, build, workflow, job: ciJob, failedSha, pr, reply, facts } = await subjectOf(t, b);
    const priorRun = write && interrupted(t.key, r);
    if (priorRun && b.confirmInterrupted === priorRun && b.recovery !== await reconcile(t, r, priorRun))
      throw httpError(409, 'Recovery state changed. Recheck the ticket before retrying.');
    const { worktree, branch, localSha } = r.state;
    if (write && (b.folder !== worktree || b.before !== localSha || b.branch !== branch)) throw httpError(409, 'The worktree changed. Reopen the run dialog.');
    if ((b.url ?? null) !== url || (b.about != null && b.about !== about)) throw httpError(409, `This would now be "${about}": close this and open it again.`);
    const a = await requireAgent(b.agent);
    const flag = await flagOf(a);
    if (write) {
      const current = await worktreeNow(r.state);
      if (automatic && (!stillApproved() || current.behind > 0 || !current.localSha)) throw httpError(409, 'Write approval changed or the branch is behind origin.');
      if (current.localSha !== localSha || current.dirty !== 0 || current.checkedBranch !== branch)
        throw httpError(409, 'The worktree changed during confirmation. Reopen the run dialog.');
    }
    // No await from here until the run is in `running`, so two clicks cannot both pass.
    const { runUsd, claudeModel, blocked, confirmation } = budget(t, b.kind, sprint), { model, blocked: wrongModel } = modelOf(a.id, claudeModel);
    const { quota, quotaRetry } = providerPause(a.id);
    if (quota && (automatic || !quotaRetry || b.confirmQuota !== quotaRetry)) throw httpError(409, quota);
    if (b.confirmQuota && !quotaRetry) throw httpError(409, 'Provider status changed. Reopen the run dialog.');
    if (blocked && (automatic || !confirmation || b.confirmBudget !== confirmation)) throw httpError(409, blocked);
    if (wrongModel) throw httpError(409, wrongModel);
    if ((write && conflict(sprint, worktree, t.key)) || [...running.values()].some(x => normPath(x.cwd) === normPath(worktree) && (write || writes(x.kind))))
      throw httpError(409, 'A session or run is using this worktree.');
    if ([...running.values()].some(x => x.key === t.key && x.about === about && x.url === url && x.comment === comment)) throw httpError(409, `${about} is already running.`);
    if (running.size >= 2) throw httpError(409, 'Two runs are going already — wait for one to finish.');
    if ((b.model != null && b.model !== model) || (b.runUsd != null && b.runUsd !== runUsd)) throw httpError(409, 'Run settings changed. Close this dialog and open it again.');
    const now = new Date();
    if (write && b.kind !== 'implement' && list(t.key).some(x => x.repairOf === b.from))
      throw httpError(409, 'Already attempted. Check the first repair.');
    const run = { id: `${day(now)}_${t.key}_${randomUUID().slice(0, 8)}`, key: t.key, agent: a.id, kind: b.kind, repo: r.name, about, url, comment,
      cwd: worktree, branch, folder: basename(r.path), build, workflow, job: ciJob, failedSha, pr, reply, facts, before: write ? localSha : undefined,
      commit: localSha, ...(automatic && { automatic }), prompt, runUsd, model, startedAt: now.toISOString(), finishedAt: null };
    if (confirmation) run.budgetOverride = true;
    if (quotaRetry) run.quotaRetry = quotaRetry;
    if (write && b.kind !== 'implement') run.repairOf = b.from;
    if (write) {
      const prior = interrupted(t.key, r);
      if (prior && b.confirmInterrupted !== prior) throw httpError(409, 'Check the interrupted writer and ticket before trying again.');
      reserve(run);
    }
    return dispatch(run, a, flag);
  }

  function reserve(run) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, run.id + '.json'), JSON.stringify({ ...run, finishedAt: run.startedAt,
      ok: false, costUsd: run.runUsd, interrupted: true, error: 'Final receipt missing. Verify the previous process stopped and inspect the branch and ticket.' }), { flag: 'wx' });
  }

  function dispatch(run, a, flag) {
    const { runUsd, model, cwd, prompt, about } = run;
    const ms = duration(run.kind);
    const job = runCli(a.cli, argsOf(a, runUsd, model, flag, writes(run.kind)), { cwd, prompt, timeoutMs: ms,
      onQuota(signal) {
        run.quota = signal;
        run.quotaAt = new Date().toISOString();
      } });
    const end = usage?.(run.kind === 'standup' ? 'standup' : 'agent', !!run.quotaRetry);
    processes.set(run.id, job);
    running.set(run.id, run);
    changed('sessions', 0);
    job.done
      .then(out => {
        if (a.id === 'claude') run.quota = out.quota;
        const result = outcome(a.id, out, { runUsd, timeoutMs: ms });
        if (run.delegation) {
          const report = typeof result.result === 'string' ? redact(result.result.trim()) : '';
          if (out.code !== 0 || !report || result.costUsd > runUsd) result.ok = false;
          result.result = result.ok ? report : null;
          if (!result.ok) result.error = 'Delegated job failed, stopped or exceeded its budget. Inspect the job before retrying.';
        }
        if (run.comparison) {
          if (out.code !== 0) result.ok = false;
          result.result = result.ok ? 'Review both candidates in the ticket Repos tab.' : null;
          if (!result.ok) result.error = 'Candidate did not finish successfully.';
        }
        return finish(run, result);
      })
      .catch(e => console.warn(`[runs] ${run.id}: ${e.message}`))
      .then(async () => end?.((await job.done).stopped === 'user' ? 'cancelled' : run.ok ? 'completed' : 'failed'));
    return { ok: true, id: run.id, about };
  }

  function batchTerms(t, sprint, kind = 'implement', count = 2) {
    const b = budget(t, kind, sprint);
    const { model, blocked } = modelOf('claude', b.claudeModel);
    const total = count * b.runUsd;
    if (!runsOn() || (writes(kind) && !writesOn())) throw httpError(409, 'Enable Claude background runs and the required budget in Settings → Agents.');
    if (b.blocked || blocked) throw httpError(409, b.blocked || blocked);
    if (Number((b.spentTicket + total).toPrecision(14)) > b.ticketLimit || Number((b.spentToday + total).toPrecision(14)) > b.dayUsd)
      throw httpError(409, count === 2 ? 'Both run limits together exceed the remaining ticket or daily budget.' : 'Insufficient ticket or daily budget for these workers.');
    if (running.size + Math.min(count, 2) > 2) throw httpError(409, 'Wait for free background slots.');
    const pause = providerPause('claude');
    if (pause.quota) throw httpError(409, pause.quota);
    return { model, runUsd: b.runUsd, total, minutes: duration(kind) / 60000 };
  }

  async function startBatch(t, sprint, pair, validate, persist) {
    const { kind = 'implement', candidates, delegation, count = candidates.length } = pair;
    if (!['research', 'implement'].includes(kind) || !candidates.length || candidates.length > 2 || count < candidates.length)
      throw httpError(409, 'Invalid job batch.');
    const agent = await requireAgent('claude');
    await validate();
    const terms = batchTerms(t, sprint, kind, count);
    if (JSON.stringify(terms) !== JSON.stringify(pair.terms)) throw httpError(409, 'Run settings changed. Preview again.');
    const now = new Date();
    // Cloning can cross midnight. Budget receipts must use the actual dispatch day.
    for (const c of pair.candidates) c.id = day(now) + '_' + t.key + '_' + basename(c.cwd);
    const runs = pair.candidates.map(c => ({
      id: c.id, key: t.key, agent: 'claude', kind, ...(delegation ? { delegation } : { comparison: pair.id }),
      repo: pair.repo, branch: c.branch, cwd: c.cwd, folder: basename(c.cwd), before: pair.head, commit: pair.head,
      about: (delegation ? 'Delegated ' + kind + ' · ' + c.role : 'Competitive implementation') + ' · ' + pair.repo, url: null, prompt: c.prompt,
      model: terms.model, runUsd: terms.runUsd, startedAt: now.toISOString(), finishedAt: null,
    }));
    // Reserve this wave before dispatch. No await between checking the shared budget and starting jobs.
    persist();
    for (const run of runs) reserve(run);
    for (const run of runs) dispatch(run, agent);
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
    if (writes(run.kind)) {
      try {
        const status = await git(run.cwd, ['status', '--porcelain', '-z', '--untracked-files=all', '--no-renames']);
        if (run.kind === 'fixbuild' && status) run.repairTree = await repairTree(run.cwd);
        run.changed = status.split('\0').filter(Boolean).map(line => line.slice(3));
      } catch (e) {
        result.ok = false;
        result.error = [result.error, 'Cannot list changes: ' + e.message].filter(Boolean).join('\n');
      }
    }
    const answer = result.ok && READ[run.kind]?.(result.result);
    if (run.kind === 'standup' && answer && !answer.talk) Object.assign(result, { ok: false, error: 'The agent did not answer in the format HQ reads. Try again or choose another model.' });
    for (const f of answer?.review?.findings ?? []) f.code = lineOf(run.cwd, f);
    Object.assign(run, result, answer, { finishedAt: new Date().toISOString() });
    let note = '';
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, run.id + '.tmp'), JSON.stringify(run, null, 2));
      renameSync(join(dir, run.id + '.tmp'), join(dir, run.id + '.json'));
    } catch (e) {
      unsaved.push(run);
      note = ` (not saved, so it is gone when HQ stops: ${e.message})`;
    }
    running.delete(run.id);
    processes.delete(run.id);
    changed('sessions', 0);
    const own = run.kind === 'standup';
    await events.append({ kind: own ? `${run.key}.${run.ok ? 'ready' : 'failed'}` : run.ok ? 'agent.run.done' : 'agent.run.failed', key: own ? undefined : run.key, repo: run.repo, url: run.url, ...(run.kind === 'rework' && { runId: run.id }),
      text: (run.ok ? `${run.about} is ready` : `${run.about} failed: ${run.error.split('\n')[0].slice(0, 200)}`) + note });
  }

  // Ask for history only when a later build exists. Never infer the built commit from today's branch tip.
  async function verify(key, repos, remotes, only) {
    for (const run of saved(f => f.includes('_' + key + '_'))) {
      if ((only && run.id !== only) || run.key !== key || run.kind !== 'fixbuild' || !run.ok || run.verdict) continue;
      const i = repos.findIndex(r => r.name === run.repo && r.state.branch === run.branch);
      const job = remotes[i]?.jenkins;
      if (!job?.job || (!only && run.workflow == null && !(job.last?.number > run.build))) continue;
      if (!run.repairTree || !run.job || run.job !== job.job || run.failedSha !== run.before) continue;
      const repo = repos[i];
      if (!repo.state.worktree || !existsSync(repo.state.worktree)) continue;
      const state = await worktreeNow(repo.state);
      if (state.checkedBranch !== run.branch || state.dirty || state.localSha === run.before ||
          (run.requestedSha && state.localSha !== run.requestedSha) ||
          (await git(repo.state.worktree, ['rev-parse', state.localSha + '^{tree}'])).trim() !== run.repairTree) continue;
      const history = await ci().jobBuilds(job.job, { fresh: !!only });
      for (const b of history.toSorted((a, b) => a.number - b.number)) {
        if (b.workflow !== run.workflow || b.sha !== state.localSha || !(Date.parse(b.at) >= Date.parse(run.finishedAt))) continue;
        if (b.number <= run.build || (b.state !== 'SUCCESS' && !ci().isFailed(b.state))) continue;
        if (!/^[a-f0-9]{40}$/i.test(b.sha) || b.sha === run.before) continue;
        const after = await git(repos[i].path, ['merge-base', '--is-ancestor', run.before, b.sha]).then(() => true, e => e.code === 1 ? false : null);
        if (after === null) break; // wait for a fetch
        if (!after) continue;
        if (b.workflow != null && b.state === 'SUCCESS' && b.conclusion !== 'success') continue;
        const current = await worktreeNow(repo.state);
        const latest = list(key).find(x => x.id === run.id);
        if (current.checkedBranch !== run.branch || current.dirty || current.localSha !== b.sha ||
            !latest || latest.verdict || latest.requestedSha !== run.requestedSha) break;
        run.verifiedSha = b.sha;
        run.verdict = b.state === 'SUCCESS' ? 'green' : 'red';
        run.verifiedBuild = b.number;
        writeFileSync(join(dir, run.id + '.json'), JSON.stringify(run, null, 2));
        changed('sessions', 0);
        await events.append({ kind: run.verdict === 'green' ? 'claude.run.verified' : 'claude.run.unverified',
          key, repo: run.repo, url: b.url, text: run.repo + ' ' + run.branch + ' build #' + b.number + ' is ' + run.verdict });
        break;
      }
    }
  }

  const writers = () => running.values().filter(r => writes(r.kind)).map(r => ({ ...r, title: r.about, state: 'working' })).toArray();
  async function recheck(t, id, confirmSha) {
    const run = list(t.key).find(x => x.id === id);
    if (!runsOn() || !writesOn() || !run?.repairTree || !run.ok || !run.job) throw httpError(409, 'No eligible CI repair.');
    const repo = (await ticketRepos(t)).find(r => r.name === run.repo && r.state.branch === run.branch);
    if (!repo?.state.worktree || !existsSync(repo.state.worktree) || ci().branchJob(basename(repo.path), run.branch, repo.state.origin) !== run.job)
      throw httpError(409, 'Branch or CI job changed.');
    await verify(t.key, [repo], [{ jenkins: { job: run.job } }], id);
    const receipt = list(t.key).find(x => x.id === id);
    if (receipt.verdict) return { verdict: receipt.verdict, build: receipt.verifiedBuild, sha: receipt.verifiedSha };
    if (receipt.requestedSha) return { requested: receipt.requestedSha };
    const state = await worktreeNow(repo.state), provider = ci();
    if (state.dirty || state.checkedBranch !== run.branch || state.localSha === run.before ||
        !/^[a-f0-9]{40}$/.test(state.localSha) || !provider.rerun) return {};
    const cwd = repo.state.worktree, sha = state.localSha;
    if ((await git(cwd, ['rev-parse', sha + '^{tree}'])).trim() !== run.repairTree ||
        (await git(cwd, ['rev-parse', '--verify', 'refs/remotes/origin/' + run.branch]).catch(() => '')).trim() !== sha ||
        !await hasCommit(cwd, run.before)) return {};
    const builds = await provider.jobBuilds(run.job, { fresh: true });
    if (!builds.some(b => b.url === run.url && b.sha === run.before && b.workflow === run.workflow && provider.isFailed(b.state)) ||
        builds.some(b => b.workflow === run.workflow && (b.sha === sha || (b.number > run.build && !b.sha)))) return {};
    if (!confirmSha) return { candidate: sha };
    const current = await worktreeNow(repo.state);
    if (confirmSha !== sha || provider !== ci() || current.dirty || current.checkedBranch !== run.branch || current.localSha !== sha ||
        !runsOn() || !writesOn()) throw httpError(409, 'The CI target changed.');
    const savedRun = saved(f => f === run.id + '.json').find(x => x.id === id);
    if (!savedRun || savedRun.verdict || savedRun.requestedSha) throw httpError(409, 'Already checked or requested.');
    // Reserve before the external write. A lost response must never trigger another build.
    writeFileSync(join(dir, run.id + '.json'), JSON.stringify({ ...savedRun, requestedSha: sha }, null, 2));
    await provider.rerun(basename(repo.path), run.branch, repo.state.origin, run.workflow);
    buildAsked(run.job);
    return { requested: sha };
  }

  return { batchTerms, startBatch, recheck, draft, terms, active: () => [...running.values()], start, stop, list, costs, dashboard, verify, writers };
}
