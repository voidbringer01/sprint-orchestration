import { STATUSES, answerQuestion, setPlanStatus, setReadmeStatus } from '../edit.mjs';
import { answeredSince, lastWorkday, standupMarkdown } from '../standup.mjs';
import { basename } from 'node:path';
import { bitbucketConfigured } from '../bitbucket.mjs';
import { commitsSince, fileHistory, filesAt } from '../git.mjs';
import { groupByPerson, parsePlan, sections } from '../parse.mjs';
import { jenkinsConfigured, repoJobsOf } from '../jenkins.mjs';
import { reviewMarkdown } from '../review.mjs';
import { writeFileSync } from 'node:fs';

export default app => {
  const { HQ, checksFor, ciState, httpError, isDone, lastBuild, needsYou, num, publicRepo, repoList, scanAt, sessionsByKey, sprints, ticketRepos, timeline, today, withRemotes } = app;
  return [
    { method: 'GET', path: '/api/sprint', scope: 'sprint', noSprint: () => ({ noSprint: true, hq: HQ }), handler: async ({ n, sprint }) => {
      const sessions = sessionsByKey(sprint);
      const tickets = await Promise.all(sprint.tickets.map(async t => {
        const repos = await ticketRepos(t);
        const ss = sessions.get(num(t.key)) ?? [];
        const remotes = await withRemotes(repos, false);
        return {
          key: t.key, title: t.title, typeSp: t.typeSp, status: t.status, planStatus: t.plan?.status ?? null,
          hasPlan: !!t.plan, done: isDone(t), release: !!t.release,
          openQuestions: t.plan?.questions.filter(x => x.open).length ?? 0,
          repos: repos.map((r, i) => ({ name: r.name, planned: r.planned, stage: r.state.stage, dirty: r.state.dirty ?? 0,
            prs: remotes[i]?.status?.prs?.map(p => p.state) ?? [], ci: ciState(remotes[i]),
            review: (p => p?.state === 'OPEN' ? { comments: p.comments, changes: p.changesRequested.length, conflicts: p.conflicts, approvals: p.approvals.length } : null)(remotes[i]?.status?.prs?.[0]) })),
          checks: checksFor(t, repos),
          sessions: { count: ss.length, active: ss.filter(s => s.active).length, waiting: isDone(t) ? 0 : ss.filter(needsYou).length,
            lastAt: ss[0]?.lastAt ?? null, title: ss[0]?.title ?? null, build: lastBuild(ss) },
        };
      }));
      return { n, sprints: sprints(), title: sprint.title, readme: sprint.readme, tickets, scannedAt: scanAt(), bitbucket: bitbucketConfigured() };
    } },
    { method: 'GET', path: '/api/questions', scope: 'sprint', handler: async ({ sprint }) => {
      return groupByPerson(sprint.tickets.flatMap(t => (t.plan?.questions ?? []).map((qq, index) => ({ key: t.key, title: t.plan.title || t.title, index, ...qq }))));
    } },
    { method: 'GET', path: '/api/standup', scope: 'sprint', handler: async ({ q, sprint }) => {
      const day = /^\d{4}-\d{2}-\d{2}$/.test(q.get('since') ?? '') ? q.get('since') : lastWorkday().toLocaleDateString('sv-SE');
      const since = new Date(`${day}T00:00:00`); // local midnight
      const iso = since.toISOString();
      const byKey = sessionsByKey(sprint);
      const withPlan = sprint.tickets.filter(t => t.md);
      const plansThen = new Map((await filesAt(HQ, withPlan.map(t => t.planPath), iso)).map((md, i) => [withPlan[i], md]));
      const tickets = await Promise.all(sprint.tickets.map(async t => {
        const repos = await ticketRepos(t), before = plansThen.get(t) ?? null;
        // A branch whose tip is older than the day has nothing since: no git process for it.
        const commits = (await Promise.all(repos.filter(r => r.state.ref && !(Date.parse(r.state.lastCommit?.date) < since)).map(async r =>
          ({ repo: r.name, subjects: await commitsSince(r.path, r.state.ref, r.state.baseRef, iso).catch(() => []) }))))
          .filter(c => c.subjects.length);
        const ss = (byKey.get(num(t.key)) ?? []).filter(s => s.lastAt >= iso);
        return {
          key: t.key, title: t.plan?.title || t.title, status: t.plan?.status ?? t.status,
          statusBefore: before == null ? null : parsePlan(before).status,
          commits, answered: (t.plan?.questions ?? []).filter(x => answeredSince(x, day)).map(x => x.text),
          sessions: ss.map(s => ({ title: s.title, state: s.state })), build: lastBuild(ss),
        };
      }));
      const people = groupByPerson(sprint.tickets.flatMap(t => (t.plan?.questions ?? []).map(x => ({ ...x, key: t.key }))))
        .filter(g => g.person !== 'Unassigned' && /^\p{Lu}/u.test(g.person))
        .map(g => { const open = g.questions.filter(x => x.open); return { person: g.person, open: open.length, keys: [...new Set(open.map(x => x.key))] }; });
      return { since: day, markdown: standupMarkdown({ sprint: sprint.title.split(/\s+—\s+/)[0], since, tickets, people }) };
    } },
    { method: 'GET', path: '/api/palette', scope: 'sprint', noSprint: () => ({ n: null, title: '', tickets: [], questions: [], repos: repoList().map(r => r.label) }), handler: async ({ n, sprint }) => {
      return {
      n, title: sprint.title,
      tickets: sprint.tickets.map(t => ({ key: t.key, title: t.plan?.title || t.title, status: t.plan?.status ?? t.status })),
      questions: sprint.tickets.flatMap(t => (t.plan?.questions ?? []).map((x, index) => ({ key: t.key, index, open: x.open, text: x.text.slice(0, 160), who: x.who }))).filter(x => x.open),
      repos: repoList().map(r => r.label),
    };
    } },
    { method: 'GET', path: '/api/review', scope: 'sprint', handler: async ({ sprint }) => {
      const JW = { SUCCESS: 'passed', FAILURE: 'failed', UNSTABLE: 'unstable', ABORTED: 'aborted', RUNNING: 'running',
        SUCCESSFUL: 'passed', FAILED: 'failed', STOPPED: 'stopped', INPROGRESS: 'running' };
      const tickets = await Promise.all(sprint.tickets.map(async t => {
        const repos = await ticketRepos(t);
        const remotes = await withRemotes(repos, true);
        return {
          key: t.key, title: t.plan?.title || t.title, typeSp: t.typeSp, status: t.plan?.status ?? t.status,
          goal: (sections(t.md ?? '').goal ?? '').trim().split(/\r?\n\s*\r?\n/)[0] ?? '',
          openQuestions: t.plan?.questions.filter(x => x.open).length ?? 0,
          repos: await Promise.all(repos.map(async (r, i) => {
            const rm = remotes[i], p = rm?.status?.prs?.[0], last = rm?.jenkins?.last, b = rm?.status?.builds?.[0];
            const ci = last?.number ? { label: `#${last.number}`, state: JW[last.state] ?? last.state, url: last.url }
              : b ? { label: `${String(b.name || 'build').split('/').pop()}${b.on === 'merge' ? ' (after merge)' : ''}`, state: JW[b.state] ?? b.state, url: b.url } : null;
            return {
              name: r.name, stage: r.state.stage, ci,
              pr: p ? { id: p.id, title: p.title, state: p.state, url: p.url } : null,
              commits: r.state.ref ? await commitsSince(r.path, r.state.ref, r.state.baseRef, '1970-01-02T00:00:00Z').catch(() => []) : [],
            };
          })),
        };
      }));
      const [name, dates] = sprint.title.split(/\s+—\s+/);
      return { markdown: reviewMarkdown({ sprint: name, dates, tickets }) };
    } },
    { method: 'GET', path: '/api/ticket', scope: 'ticket', handler: async ({ n, sprint, t }) => {
      const repos = await ticketRepos(t);
      const remotes = await withRemotes(repos, true);
      return {
        n, key: t.key, title: t.plan?.title || t.title, readmeStatus: t.status, plan: t.plan, md: t.md, planPath: t.planPath,
        done: isDone(t), release: t.release, releasePath: t.releasePath, testPlan: t.testPlan, testPlanPath: t.testPlanPath,
        repos: repos.map((r, i) => ({ ...publicRepo(r), remote: remotes[i], jobs: repoJobsOf(basename(r.path), r.state.baseRef?.replace(/^origin\//, '')) })), bitbucket: bitbucketConfigured(), jenkins: jenkinsConfigured(), checks: checksFor(t, repos), sessions: sessionsByKey(sprint).get(num(t.key)) ?? [], scannedAt: scanAt(),
      };
    } },
    { method: 'GET', path: '/api/history', scope: 'ticket', handler: async ({ t }) => {
      if (!t.md) return { error: 'no plan file' };
      try { return { planPath: t.planPath, ...(await fileHistory(HQ, t.planPath)) }; } catch (e) { return { error: `HQ git history unavailable: ${e.message}` }; }
    } },
    { method: 'GET', path: '/api/timeline', scope: 'ticket', handler: async ({ sprint, t }) => {
      return { events: await timeline(t, sprint) };
    } },
    { method: 'POST', path: '/api/ticket/status', scope: 'ticket', handler: async ({ b, planPath, readmePath, sprint, t }) => {
      if (!STATUSES.includes(b.status)) throw httpError(400, `Status must be one of: ${STATUSES.join(', ')}.`);
      // Compute both edits before writing either, so a conflict leaves both files untouched.
      const plan = t.md ? setPlanStatus(t.md, b.status, b.expect) : null;
      const readme = setReadmeStatus(sprint.readme, t.key, b.status, b.note);
      if (plan) writeFileSync(planPath, plan);
      writeFileSync(readmePath, readme);
      return { ok: true };
    } },
    { method: 'POST', path: '/api/ticket/answer', scope: 'ticket', handler: async ({ b, planPath, t }) => {
      if (!t.md) throw httpError(400, 'No plan file.');
      if (String(b.answer ?? '').length > 4000) throw httpError(400, 'Answer is too long (4000 characters max).');
      writeFileSync(planPath, answerQuestion(t.md, Number(b.index), b.expect, b.answer, today()));
      return { ok: true };
    } },
  ];
};
