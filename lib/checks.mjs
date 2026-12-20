// "Is the plan still true?" — pure checks over one ticket's plan + per-repo git state.
// level: error (broken), warn (plan and reality disagree / rule broken), info (worth a look).

const BEHIND_LIMIT = 20;
const norm = p => String(p ?? '').replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();
import { STATUSES } from './edit.mjs';
import { projectKey, branchConfig, isLocalKey } from './project.mjs';

const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const branchRule = () => {
  const { featurePrefix, bugPrefix } = branchConfig();
  return new RegExp(`^(${escRe(featurePrefix)}|${escRe(bugPrefix)})${projectKey()}-L?\\d+$`);
};

/** "done" in the plan or on the README board: off the attention list. */
export const isDone = t => /^done\b/i.test(t.plan?.status ?? '') || /^done\b/i.test(t.status ?? '');

/** "PR (web #959) — note" / "PR - api #70" → "pr". */
export const statusWord = s => String(s ?? '').split(/\s+[—–-]\s+|\s*\(/)[0].trim().toLowerCase();
const canonical = s => STATUSES.find(x => x.toLowerCase() === statusWord(s));

/**
 * @param t     { key, status (README), plan (parsePlan result or null), criteria (parseCriteria result) }
 * @param repos [{ name, path, planned, state: repoState result }]
 */
export function checkTicket(t, repos) {
  const out = [];
  // fix: { status } = one-click repair offered in the UI (sets plan + README status).
  const add = (level, code, text, repo, fix) => {
    const check = { level, code, text };
    if (repo) check.repo = repo;
    if (fix) check.fix = fix;
    out.push(check);
  };
  const p = t.plan;

  if (!p) { add('error', 'no-plan', 'No plan file for this ticket.'); return out; }
  if (!p.branch) add('warn', 'no-branch-field', 'Plan has no **Branch:** field.');
  if (!p.hasRepoTable && !isLocalKey(t.key)) add('warn', 'no-repo-table', 'Plan has no Repositories table — repos are only found once a branch exists.');
  if (!p.hasQuestionsSection) add('warn', 'no-questions', 'Plan has no Open questions section.');
  const { featurePrefix, bugPrefix } = branchConfig();
  if (p.branch && !branchRule().test(p.branch)) add('info', 'plan-branch-name', `Plan branch \`${p.branch}\` is not ${featurePrefix} or ${bugPrefix}${projectKey()}-<key>.`);

  if (t.status && p.status && statusWord(t.status) !== statusWord(p.status))
    add('warn', 'readme-mismatch', `README says "${statusWord(t.status)}", plan says "${statusWord(p.status)}".`, null, canonical(p.status) ? { status: canonical(p.status) } : null);

  // Workflow (CLAUDE.md): the test plan is written after implementation and executed before the PR.
  const results = mark => (t.testPlan?.match(new RegExp(`\\|\\s*${mark}\\s*\\|`, 'gu')) ?? []).length;
  if (statusWord(p.status) === 'pr' && (!t.testPlan || (results('⏳') && !results('✅') && !results('❌'))))
    add('warn', 'no-test-plan', `No executed test plan — write and run \`${t.testPlanPath ?? `sprint-<N>/${projectKey()}-<key>-test-plan.md`}\` (templates/test-plan.md) before the PR.`);
  if (results('❌')) add('warn', 'test-failures', `Test plan has ${results('❌')} failing case(s).`);
  if (results('⏳')) add('info', 'tests-pending', `Test plan has ${results('⏳')} case(s) not run yet (cases that need a deployed environment wait for the deploy).`);

  const exclusions = (t.criteria ?? []).flatMap(c => c.exclusions);
  for (const x of exclusions.filter(x => x.check?.result === 'violated'))
    add('warn', 'exclusion-violated', `The result has what it must exclude: ${x.text} (recorded ${x.check.source ?? 'in the plan'}, ${x.check.date}).`);
  const unchecked = exclusions.filter(x => !x.check).length;
  if (unchecked && statusWord(p.status) === 'pr') add('info', 'exclusions-unchecked', `${unchecked} "Must exclude" line(s) of the acceptance criteria are not checked yet.`);

  const started = repos.filter(r => !['planned', 'error'].includes(r.state.stage));
  if (statusWord(p.status) === 'planned' && started.length)
    add('warn', 'status-stale', `Plan status is "planned" but work started in ${started.length} repo(s) — move it to "in progress".`, null, { status: 'in progress' });
  const merged = repos.filter(r => r.state.stage === 'merged');
  if (repos.length && merged.length === repos.length && !/done/.test(statusWord(p.status)))
    add('info', 'all-merged', 'Every repo is merged — ticket can move to "done".', null, { status: 'done' });

  for (const r of repos) {
    const s = r.state;
    if (s.stage === 'error') { add('error', 'repo-error', `${s.error}.`, r.name); continue; }
    if (!r.planned) add('warn', 'unplanned-repo', 'Has a ticket branch but is not in the plan\'s Repositories table.', r.name);
    if (!s.branch) continue;
    if (p.branch && s.branch !== p.branch) add('warn', 'branch-differs', `Branch \`${s.branch}\` differs from the plan's \`${p.branch}\`.`, r.name);
    else if (!branchRule().test(s.branch)) add('info', 'branch-name', `Branch \`${s.branch}\` breaks the naming rule.`, r.name);
    if (s.others?.length) add('info', 'many-branches', `Also has ${s.others.map(b => `\`${b}\``).join(', ')}.`, r.name);
    if (s.worktree && norm(s.worktree) === norm(r.path))
      add('warn', 'main-checkout', 'Branch is checked out in the main clone, not in a worktree (CLAUDE.md rule).', r.name);
    if (s.behind > BEHIND_LIMIT && s.stage !== 'merged')
      add('info', 'behind', `${s.behind} commits behind \`${s.baseRef}\` — merge or rebase before the PR.`, r.name);
  }
  return out;
}
