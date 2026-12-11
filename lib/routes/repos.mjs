import { basename } from 'node:path';
import { fullKey, projectKey } from '../project.mjs';
import { git, normPath, repoDiff, ticketBranches } from '../git.mjs';

export default app => {
  const { cleanupItems, dirty, httpError, num, remoteOf, resetScans, scanAt, scans, services, ticketRepos, worktreeFor } = app;
  return [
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
            const key = new RegExp(`${projectKey()}-(\\d+)`, 'i').exec(`${w.branch ?? ''} ${w.path}`)?.[1] ?? null;
            // Detached worktrees are agent scratch copies (Codex, Claude); skipping their status saves seconds.
            return { ...w, key, inSprint: !!key && sprintKeys.includes(key), dirty: w.prunable || w.detached ? null : await dirty(w.path) };
          })),
        });
      }
      return { rows, scannedAt: scanAt() };
    } },
    { method: 'GET', path: '/api/diff', scope: 'ticket', handler: async ({ q, t }) => {
      const r = (await ticketRepos(t))[Number(q.get('repo'))];
      if (!r) return { error: 'unknown repo index' };
      return { repo: r.name, state: r.state, ...(await repoDiff(r.scan, r.state)) };
    } },
    { method: 'GET', path: '/api/cleanup', scope: 'ticket', handler: async ({ sprint, t }) => {
      return { items: await cleanupItems(t, sprint) };
    } },
    { method: 'GET', path: '/api/jenkins', scope: 'ticket', handler: async ({ q, t }) => {
      const repos = await ticketRepos(t);
      const r = repos[Number(q.get('repo'))];
      if (!r) return { error: 'unknown repo index' };
      const last = (await remoteOf(r.state, true, basename(r.path)))?.jenkins?.last ?? null;
      const ci = services.jenkins();
      return { last, failure: last?.url && ci.isFailed(last.state) ? await ci.buildFailure(last.url) : null };
    } },
    { method: 'GET', path: '/api/worktree', scope: 'ticket', handler: async ({ q, t }) => {
      const { r, plan } = await worktreeFor(t, q.get('repo'));
      return { repo: r.name, path: plan.path, command: `git -C "${r.path}" ${plan.args.map(a => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}` };
    } },
    { method: 'POST', path: '/api/jenkins/run', scope: 'ticket', handler: async ({ b, t }) => {
      const kind = String(b.kind ?? '');
      if (!['artifact', 'deploy'].includes(kind)) throw httpError(400, 'kind must be artifact or deploy.');
      const r = (await ticketRepos(t))[Number(b.repo)];
      if (!r) throw httpError(400, 'Unknown repo.');
      const base = r.state.baseRef?.replace(/^origin\//, '');
      if (!base) throw httpError(409, `${r.name} has no origin base branch — fetch first.`);
      return { ...await services.jenkins().runJob(basename(r.path), kind, base), repo: r.name, branch: base };
    } },
    { method: 'POST', path: '/api/cleanup', scope: 'ticket', handler: async ({ b, sprint, t }) => {
      const want = new Set((Array.isArray(b.repos) ? b.repos : []).map(Number));
      const results = [];
      for (const it of (await cleanupItems(t, sprint)).filter(i => want.has(i.idx))) {
        if (!it.ok) { results.push({ repo: it.repo, ok: false, error: it.reason }); continue; }
        try {
          for (const step of it.steps) await git(it.path, step);
          results.push({ repo: it.repo, ok: true, keptBranch: it.keepBranch });
        } catch (e) { results.push({ repo: it.repo, ok: false, error: e.message.split('\n')[0] }); }
      }
      resetScans();
      return { results };
    } },
    { method: 'POST', path: '/api/worktree', scope: 'ticket', handler: async ({ b, t }) => {
      const { r, plan } = await worktreeFor(t, b.repo);
      await git(r.path, plan.args);
      resetScans();
      return { ok: true, path: plan.path };
    } },
  ];
};
