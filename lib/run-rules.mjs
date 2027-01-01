// Rules over the background runs HQ keeps: which kinds write, when to stop asking again, what the next run may cost.
import { isPrKey, ownPage, writes } from '../public/shell/run-kind.js';

export { isPrKey, ownPage, writes };
export const usd = n => `$${n.toFixed(2)}`;

export function repeatedFailure(runs, { kind, repo, branch, commit, url, prompt }) {
  if (!commit || writes(kind)) return false;
  const recent = runs.filter(r => r.kind === kind && r.repo === repo && r.branch === branch)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 3);
  return recent.length === 3 && recent.every(r => r.finishedAt && !r.ok && r.error && r.error === recent[0].error &&
    r.commit === commit && r.url === url && r.prompt?.trim() === prompt.trim());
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
