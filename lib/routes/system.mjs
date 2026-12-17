import { commitPlans, git, planChanges } from '../git.mjs';
import { fullKey } from '../project.mjs';
import { keysIn } from '../keys.mjs';

export default app => {
  const { CACHE_MS, HQ, eventStats, events, fetchEvery, fetchJob, httpError, listeners, observer, polls, repoList, resetScans, scanAt, scanSize, integrations, sprints, startFetch, watchStats } = app;
  return [
    { method: 'GET', path: '/api/search', scope: 'none', handler: ({ q }) => {
      const query = (q.get('q') ?? '').trim();
      if (!query) return { results: [] };
      if (query.length > 160 || /[\r\n\0]/.test(query)) return { error: 'Search for up to 160 characters on one line.' };
      return app.search(query, Number(q.get('sprint')), q.get('workspace') === 'product');
    } },
    { method: 'GET', path: '/api/sprints', scope: 'none', handler: async () => {
      return sprints();
    } },
    { method: 'GET', path: '/api/sync', scope: 'none', handler: async () => {
      const [plans, last] = await Promise.all([planChanges(HQ).catch(() => []), git(HQ, ['log', '-1', '--format=%h%x09%s%x09%aI']).catch(() => '')]);
      const [hash, subject, date] = last.trim().split('\t');
      return {
        fetch: { ...fetchJob(), every: fetchEvery(), repos: repoList().length },
        scan: { at: scanAt() || null, cacheSeconds: CACHE_MS / 1000, repos: scanSize() ?? 0 },
        ...integrations.status(),
        polls: polls(),
        live: { watchers: watchStats, events: eventStats, pages: listeners.size },
        observer: { remoteAt: observer.remoteAt() || null, lastEvent: (await events.read({ limit: 1 }))[0] ?? null },
        plans: { changed: plans.map(f => f.file), lastCommit: hash ? { hash, subject, date } : null },
      };
    } },
    { method: 'GET', path: '/api/polls', scope: 'none', handler: async () => {
      return polls();
    } },
    { method: 'GET', path: '/api/events/recent', scope: 'none', handler: async ({ q }) => {
      const since = q.get('since') ?? '';
      if (since && Number.isNaN(Date.parse(since))) return { error: 'since is not a date.' };
      return { events: await events.read({ since: since && new Date(since).toISOString(), key: q.get('key') ? fullKey(q.get('key')) : null,
        kinds: q.get('kinds')?.split(',').filter(Boolean) ?? null, limit: Math.min(Number(q.get('limit')) || 50, 500) }) };
    } },
    { method: 'GET', path: '/api/job', scope: 'none', handler: async () => {
      return { ...fetchJob(), every: fetchEvery(), scanEvery: CACHE_MS / 60_000 };
    } },
    { method: 'GET', path: '/api/hq', scope: 'none', handler: async () => {
      const files = await planChanges(HQ);
      const keys = [...new Set(files.flatMap(f => keysIn(f.file)))].map(fullKey);
      const sprintsTouched = [...new Set(files.flatMap(f => f.file.match(/sprint-\d+|^board(?=\/)/g) ?? []))];
      const message = files.length
        ? `Update ${sprintsTouched.join(', ') || 'HQ'} plans${keys.length ? `: ${keys.join(', ')}` : ''}` : '';
      return { files, message };
    } },
    { method: 'POST', path: '/api/refresh', scope: 'none', handler: async () => {
      resetScans();
      integrations.clearCaches();
      return { ok: true };
    } },
    { method: 'POST', path: '/api/fetch', scope: 'none', handler: async () => {
      if (fetchJob() && !fetchJob().finishedAt) throw httpError(409, 'A fetch is already running.');
      return startFetch(false);
    } },
    { method: 'POST', path: '/api/hq/commit', scope: 'none', audit: ({ b, result }) => `Committed plans ${result.hash}: ${String(b.message).trim().split('\n')[0]}`, handler: async ({ b }) => {
      const message = String(b.message ?? '').trim();
      if (!message) throw httpError(400, 'Commit message is empty.');
      return { hash: await commitPlans(HQ, Array.isArray(b.files) ? b.files.map(String) : [], message) };
    } },
  ];
};
