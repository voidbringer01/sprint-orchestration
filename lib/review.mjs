// Sprint review / release notes: pure markdown from data the server gathers (plans, git, Bitbucket, Jenkins).
import { percentile } from './risk.mjs';
import { sections } from './parse.mjs';

export const goalOf = t => (sections(t.md ?? '').goal ?? '').trim().split(/\r?\n\s*\r?\n/)[0] ?? '';

const word = s => String(s ?? '').split(/\s+[—–-]\s+|\s*\(/)[0].trim().toLowerCase();
const GROUPS = [
  ['Done', s => s === 'done'],
  ['In review (PR)', s => s === 'pr'],
  ['In progress', s => s === 'in progress'],
  ['Blocked', s => s === 'blocked'],
  ['Not started', () => true],
];
const sp = t => Number(/(\d+)\s*(?:SP)?\s*$/i.exec(String(t.typeSp ?? '').split('/')[1] ?? '')?.[1]) || 0;
const firstSentence = s => (String(s ?? '').replace(/\s+/g, ' ').trim().match(/^.*?[.!?](?=\s|$)/)?.[0] ?? String(s ?? '').trim()).slice(0, 300);

/**
 * tickets: [{ key, title, typeSp, status, goal, openQuestions,
 *   repos: [{ name, stage, pr: { id, title, state, url } | null, ci: { label, state, url } | null, commits: [subject] }] }]
 */
export function reviewMarkdown({ sprint, dates, tickets, now = new Date() }) {
  const groups = GROUPS.map(([name, test]) => [name, []]);
  for (const t of tickets) groups[GROUPS.findIndex(([, test]) => test(word(t.status)))][1].push(t);
  const done = groups[0][1];
  const prs = tickets.flatMap(t => t.repos.map(r => r.pr).filter(Boolean));
  const total = tickets.reduce((a, t) => a + sp(t), 0), doneSp = done.reduce((a, t) => a + sp(t), 0);
  const out = [
    `# Sprint review — ${sprint}${dates ? ` (${dates})` : ''}`, '',
    `${done.length} of ${tickets.length} tickets done · ${doneSp} of ${total} SP · ${prs.filter(p => p.state === 'MERGED').length} PRs merged, ${prs.filter(p => p.state === 'OPEN').length} open · as of ${now.toLocaleDateString('sv-SE')}`,
    '', '## Release notes', '',
    ...(done.length ? done.map(t => `- **${t.key}** ${t.title}${t.goal ? ` — ${firstSentence(t.goal)}` : ''}`) : ['- Nothing done yet.']),
  ];
  for (const [name, list] of groups) {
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
