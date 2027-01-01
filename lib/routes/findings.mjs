import { addLocalWork } from '../services/issue-import.mjs';
import { withThread } from '../findings.mjs';
import { fullKey } from '../project.mjs';
import { isPrKey } from '../run-rules.mjs';

const titleOf = f => f.titles[0].slice(0, 80);

export default app => {
  const { HQ, findings, httpError } = app;
  const keyOf = value => {
    if (!String(value ?? '').trim()) return null;
    const key = fullKey(String(value).trim().toUpperCase());
    if (!/^[A-Z][A-Z0-9_]*-L?\d+$/.test(key)) throw httpError(400, 'Enter a ticket key, or leave it empty.');
    return key;
  };
  return [
    { method: 'GET', path: '/api/findings', scope: 'none', handler: () => (findings.on() ? { findings: findings.list() } : { configured: false }) },
    { method: 'POST', path: '/api/findings', scope: 'none', audit: ({ result }) => `Saved a finding: ${titleOf(result.finding)}`,
      handler: ({ b }) => findings.report(b, { by: 'you', key: keyOf(b.key) }) },
    { method: 'POST', path: '/api/findings/run', scope: 'none', audit: ({ result }) => `Saved ${result.saved} review findings for later`,
      handler: ({ b }) => {
        const saved = findings.fromRun(isPrKey(b.key) ? b.key : keyOf(b.key), b.run, b.picked);
        return { saved: saved.length, repeats: saved.filter(s => s.repeat).length };
      } },
    { method: 'GET', path: '/api/findings/threads', scope: 'sprint', handler: async ({ q, sprint }) => {
      if (!findings.on()) return { configured: false };
      const { name, threads } = await app.openThreads(sprint, q.get('repo'), q.get('id')), list = findings.list();
      return { name, threads: threads.map(t => ({ ...t, finding: withThread(list, t.id)?.titles[0] ?? null })), titles: list.filter(f => f.state === 'open').map(f => f.titles[0]) };
    } },
    { method: 'POST', path: '/api/findings/threads', scope: 'sprint', audit: ({ b, result }) => `Saved ${result.saved} review threads of ${b.repo} #${b.id} for later`,
      handler: ({ b, sprint }) => findings.fromThreads(b.title, b.threads, () => app.openThreads(sprint, b.repo, b.id)) },
    { method: 'GET', path: '/api/findings/resolved', scope: 'sprint', handler: async ({ q, sprint }) => {
      if (!findings.remindersOn()) return { configured: false };
      const { name, to, threads } = await app.openThreads(sprint, q.get('repo'), q.get('id'), { resolved: true }), list = findings.list();
      return { name, to, threads: threads.map(t => ({ ...t, finding: withThread(list, t.id)?.titles[0] ?? null })) };
    } },
    { method: 'POST', path: '/api/findings/remind', scope: 'sprint', audit: ({ b, result }) => `Kept a review reminder from ${b.repo} #${b.id} for ${result.finding.remind.paths.join(', ')}`,
      handler: ({ b, sprint }) => findings.remember(b, async () => {
        const d = await app.openThreads(sprint, b.repo, b.id, { resolved: true });
        return { ...d, repo: b.repo, ...await app.treeAt(b.repo, d.to) };
      }) },
    { method: 'POST', path: '/api/findings/dismiss', scope: 'none', audit: ({ result }) => `Dismissed a finding: ${titleOf(result.finding)}`,
      handler: ({ b }) => ({ finding: findings.dismiss(b.id, b.reason) }) },
    { method: 'POST', path: '/api/findings/reopen', scope: 'none', audit: ({ result }) => `Reopened a finding: ${titleOf(result.finding)}`,
      handler: ({ b }) => ({ finding: findings.reopen(b.id) }) },
    { method: 'POST', path: '/api/findings/merge', scope: 'none', audit: ({ result }) => `Merged a finding into: ${titleOf(result.finding)}`,
      handler: ({ b }) => ({ finding: findings.merge(b.id, b.into) }) },
    { method: 'POST', path: '/api/findings/draft', scope: 'sprint', audit: ({ result }) => `Created local work ${result.key} from a finding`,
      handler: ({ b, n }) => findings.promote(b.id, n, link => addLocalWork(HQ, n, b, app.repoList(), link)) },
  ];
};
