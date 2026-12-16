// What changed between two snapshots of the outside world, as events for the event log. Pure.
// snapshot = { n, sprints: [n], trackerName,
//   sessions: { id → { key, title, state, pendingTool, build: { at, ok } | null } },
//   branches: { 'repo branch' → { key, repo, ci, ciUrl, pr: { id, url, state, comments, changes, approvals } | null } } | null,
//   tracker: { key → status } | null,
//   fetch: { finishedAt, total, failed: [repo], auto } | null }
// branches / tracker are null when not looked at (a local-only run, or the service is off): nothing is compared then.
// A branch's ci / pr is undefined while no request for it has succeeded yet; the first answer is its baseline.

const CI_WORD = { SUCCESSFUL: 'passed', FAILED: 'failed', INPROGRESS: 'running', STOPPED: 'stopped' };
const needsYou = state => state === 'waiting' || state === 'approval';

function sessionEvents(before, after, add) {
  for (const [id, s] of Object.entries(after)) {
    const b = before[id];
    if (needsYou(s.state) && b?.state !== s.state)
      add({ kind: `session.${s.state}`, key: s.key, ref: id,
        text: s.state === 'waiting' ? `${s.agent === 'codex' ? 'Codex' : 'Claude'} is waiting for you: ${s.title}` : `Claude may need an approval (${s.pendingTool ?? 'a tool'}): ${s.title}` });
    if (s.build && s.build.at !== b?.build?.at)
      add({ kind: `local.build.${s.build.ok ? 'passed' : 'failed'}`, key: s.key, ref: id, text: `Local build ${s.build.ok ? 'passed' : 'failed'} in ${s.title}` });
  }
}

function branchEvents(before, after, add) {
  for (const [name, r] of Object.entries(after)) {
    const b = before[name];
    if (!b) continue;
    if (r.ci && b.ci !== undefined && r.ci !== b.ci && CI_WORD[r.ci])
      add({ kind: `ci.${CI_WORD[r.ci]}`, key: r.key, repo: r.repo, url: r.ciUrl ?? undefined, text: `CI ${CI_WORD[r.ci]} on ${r.repo}` });
    const p = r.pr, q = b.pr;
    if (!p || q === undefined) continue;
    const what = `${r.repo} PR #${p.id}`, at = { key: r.key, repo: r.repo, url: p.url, ref: String(p.id) };
    if (!q || q.id !== p.id) { add({ kind: 'pr.opened', ...at, text: `${what} opened` }); continue; }
    if (p.comments > q.comments) add({ kind: 'pr.commented', ...at, text: `${what}: ${p.comments - q.comments} new comment${p.comments - q.comments > 1 ? 's' : ''}` });
    if (p.changes > q.changes) add({ kind: 'pr.changes', ...at, text: `${what}: changes requested` });
    if (p.approvals > q.approvals) add({ kind: 'pr.approved', ...at, text: `${what} approved (${p.approvals})` });
    if (p.state !== q.state && (p.state === 'MERGED' || p.state === 'DECLINED'))
      add({ kind: `pr.${p.state.toLowerCase()}`, ...at, text: `${what} ${p.state.toLowerCase()}` });
  }
}

/** Events for what changed from `before` to `after`; none for a first look (`before` null) or across sprints. */
export function diff(before, after) {
  if (!before) return [];
  const out = [];
  const add = ev => out.push(ev);
  for (const n of after.sprints ?? []) if (before.sprints && !before.sprints.includes(n)) add({ kind: 'sprint.ready', text: `Sprint ${n} board is ready` });
  const f = after.fetch;
  if (f?.finishedAt && f.finishedAt !== before.fetch?.finishedAt && (!f.auto || f.failed.length))
    add({ kind: f.failed.length ? 'fetch.failed' : 'fetch.done', text: `Fetched ${f.total - f.failed.length}/${f.total} repos${f.failed.length ? ` (failed: ${f.failed.join(', ')})` : ''}` });
  if (before.n !== after.n) return out;
  sessionEvents(before.sessions ?? {}, after.sessions ?? {}, add);
  if (before.branches && after.branches) branchEvents(before.branches, after.branches, add);
  if (before.tracker && after.tracker) {
    for (const [key, status] of Object.entries(after.tracker))
      if (before.tracker[key] && before.tracker[key] !== status) {
        const ev = { kind: 'ticket.status', key, text: `${after.trackerName ?? 'Tracker'} status: ${before.tracker[key]} → ${status}` };
        if (after.trackerCategory?.[key]) ev.data = { category: after.trackerCategory[key] };
        add(ev);
      }
  }
  return out;
}
