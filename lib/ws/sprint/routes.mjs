import { keyNum } from '../../project.mjs';

const STATUS_TONE = { done: 'green', pr: 'blue', 'in progress': 'olive', blocked: 'red', planned: '' };
const tone = status => STATUS_TONE[String(status ?? '').toLowerCase().split(/\s+—|\s+-\s/)[0].trim()] ?? '';

export async function handle() { return false; }

// Bitbucket can be slow; Today's 2 s budget must not wait for it.
const reviewRequests = ctx => Promise.race([
  ctx.api('/api/prs').then(d => (d?.prs ?? []).filter(p => p.reviewer && !p.review), () => []),
  new Promise(r => setTimeout(() => r([]), 1200).unref?.()),
]);

export async function summary(ctx) {
  const [sprints, attention, palette, job, prs] = await Promise.all([
    ctx.api('/api/sprints'), ctx.api('/api/attention'), ctx.api('/api/palette'), ctx.api('/api/job'), reviewRequests(ctx),
  ]);
  const sessions = new Map((Array.isArray(attention) ? attention : []).map(s => [s.id, s]));
  const waiting = [];
  for (const s of sessions.values()) {
    const href = `#/sprint/t/${keyNum(s.key)}/sessions`;
    if (s.state === 'waiting' || s.state === 'approval')
      waiting.push({ kind: s.state, label: s.state === 'waiting' ? 'Claude · waiting' : 'Claude · approval?', title: `${s.key}: ${s.title}`,
        meta: s.state === 'approval' ? `${s.pendingTool ?? 'A tool'} quiet for 2+ min` : 'Finished its turn', href, action: 'Open session', since: s.lastAt });
    if (s.lastBuild && s.lastBuild.ok === false)
      waiting.push({ kind: 'failed', label: 'Build failed', title: `${s.key}: ${s.title}`, meta: 'Last local build failed', href, action: 'Fix', since: s.lastBuild.at });
  }
  const open = palette.questions?.length ?? 0;
  if (open) waiting.push({ kind: 'question', label: 'Questions', title: `${open} open question${open > 1 ? 's' : ''} in the sprint plans`, meta: 'Grouped by who to ask',
    href: '#/sprint/questions', action: 'Answer' });
  for (const p of prs) waiting.push({ kind: 'review', label: 'Review requested', title: `${p.repo} #${p.id}: ${p.title}`, meta: `by ${p.author?.name ?? '?'}`,
    href: '#/sprint/prs', action: 'Review', since: p.updated });
  const isDone = t => /^done\b/i.test(t.status ?? '');
  const tickets = [...(palette.tickets ?? [])].sort((x, y) => isDone(x) - isDone(y));
  const byStatus = {};
  for (const t of tickets) { const k = String(t.status ?? 'planned').toLowerCase().split(/\s+—/)[0].trim(); byStatus[k] = (byStatus[k] ?? 0) + 1; }
  const jobs = job?.startedAt && Date.now() - job.startedAt < 3600_000
    ? [{ id: 'fetch', label: 'git fetch --all', state: job.finishedAt ? (job.failed?.length ? 'failed' : 'done') : 'running', detail: `${job.done}/${job.total} repos`, href: '#/sprint/sync' }]
    : [];
  return {
    waiting,
    counts: { tickets: tickets.length, openQuestions: open, ...byStatus },
    jobs,
    card: {
      title: `Sprint ${sprints[0] ?? ''}`.trim(),
      text: Object.entries(byStatus).map(([k, v]) => `${v} ${k}`).join(' · '),
      link: { label: 'Board', href: '#/sprint' },
      items: tickets.slice(0, 6).map(t => ({ key: t.key, label: t.title, state: String(t.status ?? 'planned').split(/\s+—/)[0].trim(), tone: tone(t.status), href: `#/sprint/t/${keyNum(t.key)}` })),
    },
  };
}
