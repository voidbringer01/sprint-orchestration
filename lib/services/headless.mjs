// Read runs and opt-in Claude writes share the same ticket and daily reservations.
import { randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { retryRead } from './pipeline.mjs';
import { argsOf, flagOf, outcome, runCli } from '../agents/run-cli.mjs';
import { RUN_MODELS } from '../../public/shell/features.js';
import { git, normPath, repairTree } from '../git.mjs';
import { insideRoot } from '../repos.mjs';
import { writeJson } from '../json-file.mjs';
import { statusWord } from '../checks.mjs';
import { jsonIn, parseFindings, parsePrText } from '../parse.mjs';
import { withRequirements } from '../requirements.mjs';
import { parseSecurity } from '../security.mjs';
import { parseTalk } from '../standup.mjs';
import { parseAnswer } from '../repo-guide.mjs';
import { isPrKey, ownPage, quotaPause, repeatedFailure, runway, usd, writes } from '../run-rules.mjs';
import { createCiRepairs } from './ci-repairs.mjs';
import { createRunSubjects } from './run-subjects.mjs';

const MAX_PROMPT = 40_000;
const readOr = file => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };

const SETTINGS = 'Settings → Agents → Background runs and budget';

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
  review(result, run) {
    const review = parseFindings(result), asked = run.facts?.requirements;
    return { review: review && asked ? withRequirements(review, jsonIn(result), asked) : review };
  },
  security: result => ({ review: parseSecurity(result) }),
  describe: result => ({ pr: parsePrText(unfenced(result), ['it']).it }),
  standup: result => ({ talk: parseTalk(result) }),
  guide(result, run) {
    const guide = parseAnswer(unfenced(result));
    return { guide: guide?.right && !run.facts.before ? null : guide };
  },
};

export function createHeadless({ usage, recoveryStatus = () => 'Unknown', dir, runsOn, conflict, implementPreset, writesOn = () => false, agentOptions, requireAgent, limits, ticketRepos, ciDetail, ci, reviewThread, diffOf, worktreeNow, hasCommit, events, changed, httpError, requirementsOf, securityOn, usageOf = () => null, timeoutMs = 5 * 60_000, redact = s => s, buildAsked = () => {} }) {
  function duration(kind) {
    // A guide needs a look at the whole repo, the other read runs at one change.
    if (!writes(kind)) return kind === 'guide' ? 3 * timeoutMs : timeoutMs;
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
    // A standup, a sprint review, a guide or an investigation belongs to no ticket: only the limits per run and per day count.
    const { key } = t, whole = ownPage(kind), usage = whole ? null : usageOf(t, sprint), budgetUsd = usage?.budgetUsd ?? 0;
    const { models, ...l } = limits(key), model = models?.[writes(kind) ? 'implement' : kind] ?? '';
    const [runUsd, dayUsd, runTicketUsd] = [l.stepUsd?.[kind] ?? (writes(kind) ? l.writeRunUsd : l.runUsd), l.dayUsd, l.runTicketUsd ?? 100].map(limit);
    const { active, finished, spentToday } = daily();
    const investigated = kind === 'investigate' ? total([...active, ...finished].filter(r => r.kind === kind)) : 0;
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
    else if (kind === 'investigate' && exceeds(investigated, limit(l.investigateDayUsd)))
      blocked = `An investigation may cost ${usd(runUsd)}, and ${usd(investigated)} of ${usd(limit(l.investigateDayUsd))} for investigations today is used. Change it in ${SETTINGS}.`;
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

  const { subjectOf } = createRunSubjects({ list, implementPreset, ticketRepos, ciDetail, ci, reviewThread, worktreeNow, hasCommit, requirementsOf, securityOn, httpError });
  const { verify, recheck } = createCiRepairs({ dir, list, saved, runsOn, writesOn, ticketRepos, ci, worktreeNow, hasCommit, events, changed, httpError, buildAsked });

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
    const { r, about, url, outdated, facts, promptWith } = await subjectOf(t, q);
    const prompt = await promptWith(writes(q.kind) || t.subject ? null : await diffOf(r));
    const pause = !r.state.dirty && !writes(q.kind) && repeatedFailure(saved(f => f.includes('_' + t.key + '_')),
      { kind: q.kind, repo: r.name, branch: r.state.branch, commit: r.state.localSha, url, prompt });
    const ranges = runway(newest(saved(() => true)), Math.min(can.ticketLimit - can.spentTicket, can.dayUsd - can.spentToday));
    const prior = writes(q.kind) && interrupted(t.key, r);
    const recovery = prior && await reconcile(t, r, prior);
    return { ...can, ranges, interrupted: prior, recovery, about, url, asked: facts?.requirements?.items, folder: r.state.worktree, branch: r.state.branch, before: r.state.localSha, prompt, pause, dirty: r.state.dirty ?? 0, unpushed: r.state.unpushed ?? 0, outdated: outdated || (writes(q.kind) && r.state.behind > 0) };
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
    if (JSON.stringify(b.asked) !== JSON.stringify(facts?.requirements?.items)) throw httpError(409, 'The acceptance criteria changed: close this and open it again.');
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
    const answer = result.ok && READ[run.kind]?.(result.result, run);
    if (ownPage(run.kind) && answer && !answer.talk && !answer.guide) Object.assign(result, { ok: false, error: 'The agent did not answer in the format HQ reads. Try again or choose another model.' });
    for (const f of answer?.review?.findings ?? []) f.code = lineOf(run.cwd, f);
    Object.assign(run, result, answer, { finishedAt: new Date().toISOString() });
    let note = '';
    try {
      writeJson(join(dir, run.id + '.json'), run);
    } catch (e) {
      unsaved.push(run);
      note = ` (not saved, so it is gone when HQ stops: ${e.message})`;
    }
    running.delete(run.id);
    processes.delete(run.id);
    changed('sessions', 0);
    const ofPr = isPrKey(run.key), own = ownPage(run.kind) || ofPr, page = ofPr || ['guide', 'investigate'].includes(run.kind) ? run.kind : run.key;
    await events.append({ kind: own ? `${page}.${run.ok ? 'ready' : 'failed'}` : run.ok ? 'agent.run.done' : 'agent.run.failed', key: own ? undefined : run.key, repo: run.repo, url: run.url, ...(run.kind === 'rework' && { runId: run.id }), ...(run.kind === 'investigate' && { error: run.key.replace('error-', '') }), ...(ofPr && { page: `${encodeURIComponent(run.repo)}/${run.pr}/changes` }),
      text: (run.ok ? `${run.about} is ready` : `${run.about} failed: ${run.error.split('\n')[0].slice(0, 200)}`) + note });
  }

  const writers = () => running.values().filter(r => writes(r.kind)).map(r => ({ ...r, title: r.about, state: 'working' })).toArray();

  return { batchTerms, startBatch, recheck, draft, terms, active: () => [...running.values()], start, stop, list, costs, dashboard, verify, writers };
}
