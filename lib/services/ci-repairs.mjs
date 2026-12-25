// After a `fixbuild` run: whether CI passed the committed repair, and asking CI for that build once, when the user confirms it.
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { git } from '../git.mjs';
import { writeJson } from '../json-file.mjs';

export function createCiRepairs({ dir, list, saved, runsOn, writesOn, ticketRepos, ci, worktreeNow, hasCommit, events, changed, httpError, buildAsked }) {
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
        writeJson(join(dir, run.id + '.json'), run);
        changed('sessions', 0);
        await events.append({ kind: run.verdict === 'green' ? 'claude.run.verified' : 'claude.run.unverified',
          key, repo: run.repo, url: b.url, text: run.repo + ' ' + run.branch + ' build #' + b.number + ' is ' + run.verdict });
        break;
      }
    }
  }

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
    writeJson(join(dir, run.id + '.json'), { ...savedRun, requestedSha: sha });
    await provider.rerun(basename(repo.path), run.branch, repo.state.origin, run.workflow);
    buildAsked(run.job);
    return { requested: sha };
  }

  return { verify, recheck };
}
