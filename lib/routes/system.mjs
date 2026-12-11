import { bitbucketConfigured, bitbucketStats, clearBitbucketCache } from '../bitbucket.mjs';
import { clearJenkinsCache, jenkinsConfigured, jenkinsStats, jenkinsUrl } from '../jenkins.mjs';
import { commitPlans, git, planChanges } from '../git.mjs';
import { projectKey } from '../project.mjs';
import { tracker } from '../tracker/index.mjs';

export default app => {
  const { CACHE_MS, HQ, eventStats, fetchEvery, fetchJob, httpError, listeners, repoList, resetScans, scanAt, scanSize, sprints, startFetch, watchStats } = app;
  return [
    { method: 'GET', path: '/api/sprints', scope: 'none', handler: async () => {
      return sprints();
    } },
    { method: 'GET', path: '/api/sync', scope: 'none', handler: async () => {
      const [plans, last] = await Promise.all([planChanges(HQ).catch(() => []), git(HQ, ['log', '-1', '--format=%h%x09%s%x09%aI']).catch(() => '')]);
      const [hash, subject, date] = last.trim().split('\t');
      return {
        fetch: { ...fetchJob(), every: fetchEvery(), repos: repoList().length },
        scan: { at: scanAt() || null, cacheSeconds: CACHE_MS / 1000, repos: scanSize() ?? 0 },
        bitbucket: { configured: bitbucketConfigured(), ...bitbucketStats },
        jenkins: { configured: jenkinsConfigured(), url: jenkinsUrl(), ...jenkinsStats },
        live: { watchers: watchStats, events: eventStats, pages: listeners.size },
        plans: { changed: plans.map(f => f.file), lastCommit: hash ? { hash, subject, date } : null },
      };
    } },
    { method: 'GET', path: '/api/job', scope: 'none', handler: async () => {
      return { ...fetchJob(), every: fetchEvery(), scanEvery: CACHE_MS / 60_000 };
    } },
    { method: 'GET', path: '/api/hq', scope: 'none', handler: async () => {
      const files = await planChanges(HQ);
      const keys = [...new Set(files.flatMap(f => f.file.match(new RegExp(`${projectKey()}-\\d+`, 'g')) ?? []))];
      const sprintsTouched = [...new Set(files.flatMap(f => f.file.match(/sprint-\d+/g) ?? []))];
      const message = files.length
        ? `Update ${sprintsTouched.join(', ') || 'HQ'} plans${keys.length ? `: ${keys.join(', ')}` : ''}` : '';
      return { files, message };
    } },
    { method: 'POST', path: '/api/refresh', scope: 'none', handler: async () => {
      resetScans();
      clearBitbucketCache();
      clearJenkinsCache();
      tracker()?.clearCache();
      return { ok: true };
    } },
    { method: 'POST', path: '/api/fetch', scope: 'none', handler: async () => {
      if (fetchJob() && !fetchJob().finishedAt) throw httpError(409, 'A fetch is already running.');
      return startFetch(false);
    } },
    { method: 'POST', path: '/api/hq/commit', scope: 'none', handler: async ({ b }) => {
      const message = String(b.message ?? '').trim();
      if (!message) throw httpError(400, 'Commit message is empty.');
      return { hash: await commitPlans(HQ, Array.isArray(b.files) ? b.files.map(String) : [], message) };
    } },
  ];
};
