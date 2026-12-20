import { basename } from 'node:path';
import { deployment, followJob } from '../services/deployments.mjs';
import { fullKey } from '../project.mjs';
import { contractChanges } from '../contracts.mjs';
import { keysIn } from '../keys.mjs';
import { git, normPath, repoDiff, ticketBranches } from '../git.mjs';

export default app => {
  const { ciDetail, cleanupItems, dirty, httpError, num, resetScans, runCiJob, scanAt, scans, ticketRepos, worktreeFor } = app;
  return [
    { method: 'GET', path: '/api/deployments', scope: 'ticket', handler: async ({ t }) => {
      const rows = await Promise.all((await ticketRepos(t)).map(r => deployment(app.ci(), r)));
      const releases = await app.events.read({ key: t.key, kinds: ['release.passed', 'release.failed'] });
      for (const r of rows.filter(Boolean)) {
        r.smoke = releases.find(e => e.repo === r.name && e.data?.kind === 'smoke' &&
          e.data.environment === r.environment && e.data.deploy === r.number)?.data.state;
      }
      return { rows: rows.filter(Boolean) };
    } },
    { method: 'GET', path: '/api/evidence', scope: 'ticket', handler: async ({ t }) => ({ evidence: await app.evidence.view(t) }) },
    { method: 'POST', path: '/api/evidence', scope: 'ticket', audit: () => 'Linked a local test result to an acceptance criterion',
      handler: ({ t, b }) => app.evidence.save(t, b) },
    { method: 'GET', path: '/api/tasks', scope: 'ticket', handler: ({ t }) => app.tasks.list(t) },
    { method: 'GET', path: '/api/tasks/output', scope: 'ticket',
      handler: ({ t, q }) => app.tasks.output(t, q.get('id'), Number(q.get('cursor'))) },
    { method: 'POST', path: '/api/tasks/run', scope: 'ticket',
      audit: ({ result }) => 'Requested local ' + result.task + ' for ' + result.repo,
      handler: ({ t, b }) => app.tasks.run(t, b) },
    { method: 'POST', path: '/api/tasks/stop', scope: 'ticket',
      audit: ({ result }) => 'Requested stop of local ' + result.task + ' for ' + result.repo,
      handler: ({ t, b }) => app.tasks.cancel(t, b) },
    { method: 'GET', path: '/api/repos', scope: 'sprint', handler: async ({ sprint }) => {
      const { known, map } = await scans(sprint.tickets.flatMap(t => t.plan?.repos ?? []));
      const sprintKeys = sprint.tickets.map(t => num(t.key));
      const planned = new Map(); // normPath -> [ticket keys]
      for (const t of sprint.tickets) for (const r of t.plan?.repos ?? []) if (r.path) {
        const k = normPath(r.path);
        planned.set(k, [...(planned.get(k) ?? []), t.key]);
      }
      const seen = new Set();
      const rows = [];
      for (const r of known) {
        const s = await map.get(normPath(r.path)).scan;
        if (s.commonDir && seen.has(s.commonDir)) continue; // 2nd clone that is a worktree of an earlier row
        if (s.commonDir) seen.add(s.commonDir);
        const tickets = new Set(planned.get(normPath(r.path)) ?? []);
        for (const k of sprintKeys) if (ticketBranches(s, k).length) tickets.add(fullKey(k));
        const [main, ...wts] = s.worktreeList ?? [];
        rows.push({
          name: r.label, path: r.path, listed: !r.discovered, error: s.error ?? null, baseRef: s.baseRef ?? null,
          head: main ? (main.branch ?? 'detached') : null,
          mainDirty: main ? await dirty(main.path) : null,
          tickets: [...tickets],
          worktrees: await Promise.all(wts.map(async w => {
            const key = keysIn(`${w.branch ?? ''} ${w.path}`)[0] ?? null;
            // Detached worktrees are agent scratch copies; skipping their status saves seconds.
            return { ...w, key, inSprint: !!key && sprintKeys.includes(key), dirty: w.prunable || w.detached ? null : await dirty(w.path) };
          })),
        });
      }
      return { rows, scannedAt: scanAt(), conflicts: await app.lastConflicts() };
    } },
    { method: 'GET', path: '/api/repos/conflicts', scope: 'sprint', handler: ({ sprint }) => app.branchConflicts(sprint.tickets) },
    { method: 'GET', path: '/api/diff', scope: 'ticket', handler: async ({ q, t }) => {
      const r = (await ticketRepos(t))[Number(q.get('repo'))];
      if (!r) return { error: 'unknown repo index' };
      const { origin, ...state } = r.state;
      const diff = await repoDiff(r.scan, r.state);
      if (q.get('contracts') === '1') diff.contracts = await contractChanges(r.scan, diff.head).catch(() => null);
      return { repo: r.name, state, ...diff };
    } },
    { method: 'GET', path: '/api/cleanup', scope: 'ticket', handler: async ({ sprint, t }) => {
      const items = await cleanupItems(t, sprint);
      for (const item of items) if (item.worktree && app.tasks.busy(item.worktree)) {
        item.ok = false;
        item.reason = 'Stop the running local task before cleanup.';
      }
      return { items };
    } },
    { method: 'GET', path: '/api/jenkins', scope: 'ticket', handler: async ({ q, t }) => {
      const r = (await ticketRepos(t))[Number(q.get('repo'))];
      if (!r) return { error: 'unknown repo index' };
      return ciDetail(r);
    } },
    { method: 'GET', path: '/api/worktree', scope: 'ticket', handler: async ({ q, t }) => {
      const { r, plan } = await worktreeFor(t, q.get('repo'));
      return { repo: r.name, path: plan.path, command: `git -C "${r.path}" ${plan.args.map(a => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}` };
    } },
    { method: 'POST', path: '/api/jenkins/run', scope: 'ticket', audit: ({ b, result }) => `Started the ${b.kind} job of ${result.repo} on ${result.branch}`, handler: async ({ b, t }) => {
      const kind = String(b.kind ?? '');
      if (!['artifact', 'deploy', 'smoke'].includes(kind)) throw httpError(400, 'kind must be artifact, deploy or smoke.');
      const r = (await ticketRepos(t))[Number(b.repo)];
      if (!r) throw httpError(400, 'Unknown repo.');
      const ci = app.ci(), jobs = ci.repoJobsOf(basename(r.path), r.state.baseRef?.replace(/^origin\//, ''), r.state.origin);
      if (kind === 'smoke') {
        if (!jobs?.smoke || !jobs.environment || !jobs.deploy || !b.deploy) throw httpError(409, 'Configure smoke and check deployments first.');
        const latest = (await ci.jobBuilds(jobs.deploy))[0];
        if (latest?.state !== 'SUCCESS' || latest.number !== b.deploy || jobs.smoke !== b.job || jobs.environment !== b.environment)
          throw httpError(409, 'Deployment or job changed. Check deployments again.');
      }
      const result = await runCiJob(r, kind);
      if (jobs?.environment && kind !== 'artifact') {
        followJob(ci, app.events, { key: t.key, repo: r.name, kind, job: jobs[kind], queued: result.queued,
          environment: jobs.environment, deploy: b.deploy }).catch(e => console.warn('[release]', e.message));
      }
      return result;
    } },
    { method: 'POST', path: '/api/cleanup', scope: 'ticket', audit: ({ result }) => `Cleaned up worktrees: ${result.results.map(r => `${r.repo} ${r.ok ? 'done' : 'failed'}`).join(', ') || 'none'}`, handler: async ({ b, sprint, t }) => {
      const want = new Set((Array.isArray(b.repos) ? b.repos : []).map(Number));
      const results = [];
      for (const it of (await cleanupItems(t, sprint)).filter(i => want.has(i.idx))) {
        if (!it.ok) { results.push({ repo: it.repo, ok: false, error: it.reason }); continue; }
        try {
          await app.tasks.cleanup(it.path, async () => {
            for (const step of it.steps) await git(it.path, step);
          });
          results.push({ repo: it.repo, ok: true, keptBranch: it.keepBranch });
        } catch (e) { results.push({ repo: it.repo, ok: false, error: e.message.split('\n')[0] }); }
      }
      resetScans();
      return { results };
    } },
    { method: 'POST', path: '/api/worktree', scope: 'ticket', audit: ({ result }) => `Created worktree ${result.path}`, handler: async ({ b, t }) => {
      const { r, plan } = await worktreeFor(t, b.repo);
      await git(r.path, plan.args);
      resetScans();
      return { ok: true, path: plan.path };
    } },
  ];
};
