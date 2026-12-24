// Sprint review / release notes: pure markdown from data the server gathers (plans, git, Bitbucket, Jenkins).
import { percentile } from './risk.mjs';
import { sections } from './parse.mjs';
import { listed } from './standup.mjs';

export const goalOf = t => (sections(t.md ?? '').goal ?? '').trim().split(/\r?\n\s*\r?\n/)[0] ?? '';

const word = s => String(s ?? '').split(/\s+[—–-]\s+|\s*\(/)[0].trim().toLowerCase();
const GROUPS = [
  ['Done', s => s === 'done', 'done'],
  ['In review (PR)', s => s === 'pr', 'pr'],
  ['In progress', s => s === 'in progress', 'progress'],
  ['Blocked', s => s === 'blocked', 'blocked'],
  ['Not started', () => true, 'todo'],
];
const grouped = tickets => GROUPS.map(([name, , id], i) => ({ name, id, list: tickets.filter(t => GROUPS.findIndex(([, test]) => test(word(t.status))) === i) }));
const sp = t => Number(/(\d+)\s*(?:SP)?\s*$/i.exec(String(t.typeSp ?? '').split('/')[1] ?? '')?.[1]) || 0;
const firstSentence = s => (String(s ?? '').replace(/\s+/g, ' ').trim().match(/^.*?[.!?](?=\s|$)/)?.[0] ?? String(s ?? '').trim()).slice(0, 300);

const plural = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;
const be = n => (n === 1 ? 'is' : 'are');
const LABEL = { done: 'done', pr: 'in review', progress: 'in progress', blocked: 'blocked', todo: 'not started' };
const LEFT = { pr: 'In review.', progress: 'Still in progress.', blocked: 'Not finished.' };

function ticketLines(t, id) {
  const repos = test => t.repos.filter(test).map(r => r.name);
  const merged = repos(r => r.pr?.state === 'MERGED'), open = repos(r => r.pr?.state === 'OPEN'), red = repos(r => r.ci?.state === 'failed');
  const done = id === 'done';
  return {
    key: t.key, title: t.title, done, goal: firstSentence(t.goal).replace(/[*`]/g, ''), next: '',
    status: done ? `Done${merged.length ? ` and merged in ${listed(merged)}` : ''}.`
      : open.length ? `${plural(open.length, 'pull request')} ${be(open.length)} still open: ${listed(open)}.` : LEFT[id],
    waiting: [
      id === 'blocked' && 'This is blocked.',
      done && open.length && `${plural(open.length, 'pull request')} ${be(open.length)} still open: ${listed(open)}.`,
      !done && red.length && `The last build failed: ${listed(red)}.`,
      !done && t.openQuestions && `${plural(t.openQuestions, 'question')} ${t.openQuestions === 1 ? 'needs' : 'need'} an answer.`,
    ].filter(Boolean).join(' '),
  };
}

/** The review in sentences: { opening, counts: [{ id, label, count }], tickets: [{ key, title, done, goal, status, next, waiting }], closing }. Tickets as in reviewMarkdown. */
export function reviewTalk(tickets) {
  const groups = grouped(tickets), done = groups[0].list.length, todo = groups.at(-1).list;
  const rest = groups.slice(1).filter(g => g.list.length).map(g => `${g.list.length} ${be(g.list.length)} ${LABEL[g.id]}`);
  return {
    opening: !tickets.length ? 'This sprint has no tickets.' : `We finished ${done === tickets.length && done > 1 ? `all ${plural(done, 'ticket')}` : `${done} of ${plural(tickets.length, 'ticket')}`}.${rest.length ? ` ${listed(rest)}.` : ''}`,
    counts: groups.map(g => ({ id: g.id, label: LABEL[g.id], count: g.list.length })),
    tickets: groups.slice(0, -1).flatMap(g => g.list.map(t => ticketLines(t, g.id))),
    closing: todo.length ? `Not started: ${todo.map(t => t.title).join('; ')}.` : '',
  };
}

/**
 * tickets: [{ key, title, typeSp, status, goal, openQuestions,
 *   repos: [{ name, stage, pr: { id, title, state, url } | null, ci: { label, state, url } | null, commits: [subject] }] }]
 */
export function reviewMarkdown({ sprint, dates, tickets, now = new Date() }) {
  const groups = grouped(tickets), done = groups[0].list;
  const prs = tickets.flatMap(t => t.repos.map(r => r.pr).filter(Boolean));
  const merged = prs.filter(p => p.state === 'MERGED').length;
  // Points say too little when a done ticket has none: a finished bug would read as "0 of 26 SP".
  const points = done.every(sp);
  const total = tickets.reduce((a, t) => a + sp(t), 0), doneSp = done.reduce((a, t) => a + sp(t), 0);
  const out = [
    `# Sprint review — ${sprint}${dates ? ` (${dates})` : ''}`, '',
    `${done.length} of ${tickets.length} tickets done${points ? ` · ${doneSp} of ${total} SP` : ''} · ${plural(merged, 'PR')} merged, ${prs.filter(p => p.state === 'OPEN').length} open · as of ${now.toLocaleDateString('sv-SE')}`,
    '', '## Release notes', '',
    ...(done.length ? done.map(t => `- **${t.key}** ${t.title}${t.goal ? ` — ${firstSentence(t.goal)}` : ''}`) : ['- Nothing done yet.']),
  ];
  for (const { name, list } of groups) {
    if (!list.length) continue;
    out.push('', `## ${name}`);
    for (const t of list) {
      out.push('', `### ${t.key} — ${t.title}${t.typeSp ? ` (${t.typeSp})` : ''}`);
      if (t.goal) out.push('', t.goal.replace(/\s+/g, ' ').trim());
      if (t.openQuestions) out.push('', `_${t.openQuestions} open question${t.openQuestions > 1 ? 's' : ''}_`);
      const repos = t.repos.filter(r => r.pr || r.commits.length || r.stage !== 'planned');
      if (repos.length) out.push('');
      for (const r of repos) {
        const bits = [r.stage,
          r.pr && `[PR #${r.pr.id}](${r.pr.url}) ${r.pr.state.toLowerCase()}`,
          r.ci && `${r.ci.provider ?? 'Jenkins'} ${r.ci.url ? `[${r.ci.label}](${r.ci.url})` : r.ci.label} ${r.ci.state}`].filter(Boolean);
        out.push(`- **${r.name}**: ${bits.join(' · ')}`);
        const what = r.commits.length ? r.commits : r.pr ? [r.pr.title] : [];
        for (const c of what.slice(0, 8)) out.push(`  - ${c}`);
        if (what.length > 8) out.push(`  - … ${what.length - 8} more`);
      }
    }
  }
  return out.join('\n') + '\n';
}

/** The Kanban review: tickets done since `since` (YYYY-MM-DD) with goal and cycle time. tickets: [{ key, title, goal, days }], days null when no start was logged. */
export function deliveredMarkdown({ board, since, tickets, now = new Date() }) {
  const days = tickets.map(t => t.days).filter(d => d != null);
  const cycle = days.length ? `cycle time: median ${percentile(days, 0.5)}, 85% within ${percentile(days, 0.85)} workdays` : 'cycle time unknown (no start logged)';
  return [
    `# Delivered — ${board}`, '',
    `${tickets.length} ticket${tickets.length === 1 ? '' : 's'} done since ${since} · ${cycle} · as of ${now.toLocaleDateString('sv-SE')}`,
    '', '## Release notes', '',
    ...(tickets.length ? tickets.map(t => `- **${t.key}** ${t.title}${t.goal ? ` — ${firstSentence(t.goal)}` : ''}${t.days != null ? ` · ${t.days} workday${t.days === 1 ? '' : 's'}` : ''}`)
      : ['- Nothing done in this window.']),
  ].join('\n') + '\n';
}

export function releaseDrafts(rows) {
  const byRepo = new Map(), retro = ['# Retrospective', '', 'Recorded events by ticket', ''];
  for (const row of rows) {
    retro.push('- ' + row.key + ' · ' + (row.done ? 'done' : 'open') + ' · ' +
      ['status', 'build', 'jenkins', 'review'].map(k => (k === 'jenkins' ? 'CI' : k) + ' ' + row.events.filter(e => e.kind === k).length).join(', '));
    if (!row.done) continue;
    for (const repo of new Set(row.repos.length ? row.repos : ['Unassigned'])) {
      if (!byRepo.has(repo)) byRepo.set(repo, []);
      byRepo.get(repo).push('### ' + row.key + '\n\n' + (row.release?.trim() || 'Release notes missing.'));
    }
  }
  return { 'CHANGELOG.md': ['# Changelog', ...[...byRepo].map(([repo, items]) =>
    '## ' + repo + '\n\n' + items.join('\n\n'))].join('\n\n') + '\n', 'retro.md': retro.join('\n') + '\n' };
}
