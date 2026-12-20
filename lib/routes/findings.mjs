import { addLocalWork } from '../services/issue-import.mjs';
import { fullKey } from '../project.mjs';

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
        const saved = findings.fromRun(keyOf(b.key), b.run, b.picked);
        return { saved: saved.length, repeats: saved.filter(s => s.repeat).length };
      } },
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
