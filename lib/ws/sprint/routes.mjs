import { agentShort } from '../../../public/shell/features.js';
import { isKanban, keyNum } from '../../project.mjs';

const STATUS_TONE = { done: 'green', pr: 'blue', 'in progress': 'olive', blocked: 'red', planned: '' };
const tone = status => STATUS_TONE[String(status ?? '').toLowerCase().split(/\s+—|\s+-\s/)[0].trim()] ?? '';

export async function handle() { return false; }

// Bitbucket can be slow; Today's 2 s budget must not wait for it.
const openPrs = ctx => Promise.race([
  ctx.api('/api/prs').then(d => d?.prs ?? [], () => []),
  new Promise(r => setTimeout(() => r([]), 1200).unref?.()),
]);
const trackerMentions = ctx => Promise.race([
  ctx.api('/api/tracker/mentions', { since: new Date(Date.now() - 7 * 864e5).toISOString() }).then(d => d?.mentions ?? [], () => []),
  new Promise(r => setTimeout(() => r([]), 1200).unref?.()),
]);
// The first look scans every repo.
const repoGuides = ctx => Promise.race([
  ctx.api('/api/repos/guides').then(d => d?.guides ?? [], () => []),
  new Promise(r => setTimeout(() => r([]), 1200).unref?.()),
]);
const failed = state => ['FAILURE', 'FAILED', 'UNSTABLE', 'ABORTED', 'STOPPED'].includes(String(state ?? '').toUpperCase());
const prHref = p => `#/sprint/prs/${encodeURIComponent(p.repo)}/${p.id}/changes`;
const named = (key, title) => (new RegExp(`^${key}\\b`).test(title) ? title : `${key}: ${title}`);
const wait = x => ({ ...x, href: x.link });
const BUILD_SAYS = { FAILURE: 'failed', FAILED: 'failed', UNSTABLE: 'is unstable', ABORTED: 'was aborted', STOPPED: 'was stopped' };

export async function summary(ctx) {
  const [sprints, attention, palette, pipelines, prs, mentions, checkins, guides, production] = await Promise.all([
    ctx.api('/api/sprints'), ctx.api('/api/attention'), ctx.api('/api/palette'), ctx.api('/api/pipelines'), openPrs(ctx), trackerMentions(ctx),
    ctx.api('/api/measures/due').then(d => d?.checkins ?? [], () => []),
    repoGuides(ctx), ctx.api('/api/prod-errors/due').catch(() => null),
  ]);
  const sessions = new Map((Array.isArray(attention) ? attention : []).map(s => [s.id, s]));
  const waiting = [];
  const register = await ctx.api('/api/release/flags').catch(() => null);
  if (register?.unreadable?.length) waiting.push(wait({ id: 'flag-register|' + register.unreadable.join('|'), kind: 'flag',
    label: 'Feature flags', blocksOthers: false, title: 'Some release notes could not be checked', meta: 'Review the missing sources',
    link: '#/sprint/review', action: 'Check sources' }));
  for (const f of register?.flags ?? []) {
    if (f.due) waiting.push(wait({ id: ['flag', f.sprint, f.key, f.name, f.revision].join('|'), kind: 'flag',
      label: 'Feature flag to check', blocksOthers: false, title: f.key + ' · ' + f.name, meta: f.owner + ' · ' + f.condition, since: f.review,
      link: '#/sprint/review', action: 'Review flags' }));
  }
  for (const s of sessions.values()) {
    const link = `#/sprint/t/${keyNum(s.key)}/sessions`;
    if (s.state === 'waiting' || s.state === 'approval')
      waiting.push(wait({ id: `session|${s.id}|${s.state}`, kind: 'session', blocksOthers: false, label: agentShort(s.agent) + (s.state === 'waiting' ? ' · waiting' : ' · approval?'), title: named(s.key, s.title),
        meta: s.state !== 'approval' ? 'Finished its turn' : s.live ? `Waiting for your approval: ${s.pendingTool ?? 'a tool'}` : `${s.pendingTool ?? 'A tool'} quiet for 2+ min`, link, action: 'Open session', since: s.lastAt }));
    if (s.lastBuild && s.lastBuild.ok === false)
      waiting.push(wait({ id: `build|${s.id}`, kind: 'build', blocksOthers: false, label: 'Build failed', title: named(s.key, s.title), meta: 'Last local build failed', link, action: 'Fix', since: s.lastBuild.at }));
  }
  for (const p of pipelines?.waiting ?? []) waiting.push(wait({ id: `pipeline|${p.key}|${p.step}|${p.state}|${p.why}`, kind: 'pipeline', blocksOthers: false, label: p.state === 'stopped' ? 'Pipeline stopped' : 'Pipeline',
    title: `${p.key}: ${p.label}`, meta: p.why || 'The next step is yours', link: `#/sprint/t/${keyNum(p.key)}/next/ask`, action: 'Open step' }));
  for (const c of checkins) waiting.push(wait({ id: `checkin|${c.key}|${c.due}`, kind: 'checkin', blocksOthers: false, label: 'Check-in due', title: `${c.key}: ${c.question}`,
    meta: `Ask ${c.owner} · success statement: ${c.statement}`, link: `#/sprint/t/${keyNum(c.key)}/plan`, action: 'Answer', since: c.due }));
  // One row, however many errors: its id stays, so Done and Snooze hold until a newer one comes.
  if (production?.count) waiting.push(wait({ id: 'production-errors', kind: 'production', blocksOthers: true, label: 'Production', title: production.worst.title.startsWith(production.worst.service) ? production.worst.title : `${production.worst.service}: ${production.worst.title}`,
    meta: production.count > 1 ? `and ${production.count - 1} more` : null, link: `#/sprint/findings/${production.worst.id}`, action: 'Look at it', since: production.since }));
  for (const g of guides) waiting.push(wait({ id: `guide|${g.folder}|${g.answered || [g.commit, ...g.why].join('|')}`, kind: 'guide', blocksOthers: false, label: 'Repo guide',
    title: g.answered ? `The agent has checked the guide of ${g.folder}` : `The guide of ${g.folder} may be out of date`,
    meta: [...(g.answered ? ['Read its answer'] : g.why), g.often ? `Replaced ${g.often} times in 90 days` : ''].filter(Boolean).join(' · '),
    link: `#/sprint/repos/${encodeURIComponent(g.folder)}`, action: g.answered ? 'Read' : 'Replace' }));
  const open = palette.questions?.length ?? 0;
  if (open) waiting.push(wait({ id: `question|${palette.questions.map(q => `${q.key}#${q.index}`).join(',')}`, kind: 'question', blocksOthers: true, label: 'Questions', title: `${open} open question${open > 1 ? 's' : ''} in the sprint plans`, meta: 'Grouped by who to ask',
    link: '#/sprint/questions', action: 'Answer' }));
  for (const p of prs.filter(x => x.reviewer && !x.review)) waiting.push(wait({ id: `review|${p.repo}|${p.id}`, kind: 'review', blocksOthers: true, label: 'Review requested', title: `${p.repo} #${p.id}: ${p.title}`, meta: `by ${p.author?.name ?? '?'}`,
    link: prHref(p), action: 'Review', since: p.updated }));
  for (const p of prs.filter(x => x.mine && failed(x.jenkins?.last?.state))) waiting.push(wait({
    id: `build|${p.repo}|${p.id}`, kind: 'build', blocksOthers: true, label: 'Build failed', title: `${p.repo} #${p.id}: ${p.title}`, meta: `Your branch build ${BUILD_SAYS[String(p.jenkins.last.state).toUpperCase()]}`,
    link: prHref(p), action: 'Fix', since: p.jenkins.last.at,
  }));
  for (const m of mentions) waiting.push(wait({
    id: `mention|${m.key}|${m.id}`, kind: 'mention', blocksOthers: true,
    label: m.key ? `${m.key} mention` : 'Tracker mention',
    title: m.title ?? m.text ?? 'You were mentioned in the tracker',
    meta: [m.by, m.project].filter(Boolean).join(' · ') || null,
    link: m.url ?? '#/sprint',
    action: m.url ? 'Open' : 'View',
    since: m.at ?? m.createdAt ?? null,
  }));
  const isDone = t => /^done\b/i.test(t.status ?? '');
  const tickets = [...(palette.tickets ?? [])].sort((x, y) => isDone(x) - isDone(y));
  const byStatus = {};
  for (const t of tickets) { const k = String(t.status ?? 'planned').toLowerCase().split(/\s+—/)[0].trim(); byStatus[k] = (byStatus[k] ?? 0) + 1; }
  return {
    waiting,
    counts: { tickets: tickets.length, openQuestions: open, ...byStatus },
    card: {
      title: isKanban() ? 'Board' : `Sprint ${sprints[0] ?? ''}`.trim(),
      text: Object.entries(byStatus).map(([k, v]) => `${v} ${k}`).join(' · '),
      link: { label: 'Board', href: '#/sprint' },
      items: tickets.slice(0, 6).map(t => ({ key: t.key, label: t.title, state: String(t.status ?? 'planned').split(/\s+—/)[0].trim(), tone: tone(t.status), href: `#/sprint/t/${keyNum(t.key)}` })),
    },
  };
}
