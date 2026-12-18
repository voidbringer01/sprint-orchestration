const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const BUILD_WORD = { SUCCESS: 'passed', FAILURE: 'failed', UNSTABLE: 'unstable', ABORTED: 'aborted', RUNNING: 'running',
  SUCCESSFUL: 'passed', FAILED: 'failed', STOPPED: 'stopped', INPROGRESS: 'running' };
const link = (text, url) => (url ? `[${text}](${url})` : text);
const when = iso => (iso ? new Date(iso).toISOString().slice(0, 16).replace('T', ' ') : '');

export const planSteps = md => /^## Plan[ \t]*\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(md ?? '')?.[1].trim() ?? '';

function repoLines(r) {
  const s = r.state, pr = r.remote?.status?.prs?.[0], ci = r.remote?.jenkins?.last ?? r.remote?.status?.builds?.[0];
  const branch = s.branch ? `\`${s.branch}\`${s.ahead != null ? ` · ${plural(s.ahead, 'commit')} ahead of and ${s.behind} behind ${s.baseRef}` : ''}` : 'no branch yet';
  const local = [s.worktree && `worktree \`${s.worktree}\``, s.dirty && plural(s.dirty, 'uncommitted change'), s.unpushed && plural(s.unpushed, 'unpushed commit')].filter(Boolean);
  const review = pr && [pr.approvals?.length && plural(pr.approvals.length, 'approval'), pr.changesRequested?.length && plural(pr.changesRequested.length, 'change request'),
    pr.comments && plural(pr.comments, 'comment'), pr.conflicts && 'merge conflicts'].filter(Boolean);
  return [
    `### ${r.name}${r.planned ? '' : ' (not in the plan)'}`,
    `- Stage: ${s.stage}${s.error ? ` (${s.error})` : ''} · ${branch}`,
    local.length ? `- Local: ${local.join(' · ')}` : null,
    pr ? `- PR: ${link(`#${pr.id} ${pr.title}`, pr.url)} · ${pr.state.toLowerCase()}${review.length ? ` · ${review.join(' · ')}` : ''}` : null,
    ci?.state ? `- CI: ${link(ci.number ? `build #${ci.number}` : ci.name ?? 'build', ci.url)} ${BUILD_WORD[ci.state] ?? ci.state.toLowerCase()}` : null,
    ...(r.conflicts ?? []).map(c => `- Conflicts with ${c.key} (\`${c.branch}\`) in ${c.files.map(f => `\`${f}\``).join(', ')}`),
  ].filter(Boolean);
}

export function renderHandover(v, at = new Date()) {
  const status = v.plan?.status || v.readmeStatus || 'unknown';
  const steps = v.workflow?.steps ?? [];
  const next = steps.find(s => s.state === 'current');
  const open = (v.plan?.questions ?? []).filter(q => q.open);
  const marks = m => (v.testPlan?.match(new RegExp(`\\|\\s*${m}\\s*\\|`, 'gu')) ?? []).length;
  const build = (v.sessions ?? []).map(s => s.lastBuild).filter(Boolean).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
  const plan = planSteps(v.md);
  return [
    `# Handover: ${v.key} ${v.title}`,
    '',
    `_Written by Sprint HQ on ${when(at.toISOString())} UTC from the plan, git, the code host and CI._`,
    '',
    `- **Status:** ${status}${v.workflow?.blocked ? ' (blocked)' : ''}`,
    v.issueUrl || v.plan?.link ? `- **Ticket:** ${v.issueUrl || v.plan.link}` : null,
    `- **Plan:** \`${v.planPath}\``,
    v.done ? '- **Next:** nothing, the ticket is done' : next ? `- **Next:** ${next.label}${next.attention ? ` (${next.attention})` : next.hint ? ` (${next.hint})` : ''}` : null,
    '',
    ...(steps.length ? ['## Progress', '', ...steps.map(s => `- [${s.state === 'done' || s.state === 'skipped' ? 'x' : ' '}] ${s.label}${s.state === 'skipped' ? ' (skipped)' : ''}${s.state === 'current' ? ' ← next' : ''}`), ''] : []),
    ...(v.testPlan ? [`Test plan: ${marks('✅')} passed · ${marks('❌')} failed · ${marks('⏳')} not run yet.`, ''] : []),
    ...(plan ? ['## Plan steps', '', plan, ''] : []),
    '## Open questions',
    '',
    ...(open.length ? open.map(q => `- ${q.text}`) : ['None.']),
    '',
    '## Repositories',
    '',
    ...(v.repos.length ? v.repos.flatMap(r => [...repoLines(r), '']) : ['No repos for this ticket yet.', '']),
    ...(build ? ['## Last local build', '', `${build.ok ? 'Passed' : 'Failed'}${build.at ? ` on ${when(build.at)} UTC` : ''}${build.command ? `: \`${build.command}\`` : ''}`, ''] : []),
  ].filter(l => l != null).join('\n').trimEnd() + '\n';
}
