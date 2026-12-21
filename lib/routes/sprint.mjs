import { STATUSES, addBoundaryCases, addExclusion, addQuestion, answerQuestion, checkExclusion, setPlanStatus, setReadmeStatus } from '../edit.mjs';
import { STANDUP_KINDS, answeredSince, lastWorkday, standupMarkdown } from '../standup.mjs';
import { commitsSince, fileHistory, filesAt } from '../git.mjs';
import { groupByPerson, parsePlan } from '../parse.mjs';
import { goalOf, releaseDrafts, reviewMarkdown } from '../review.mjs';
import { renderHandover } from '../handover.mjs';
import { boardConfig, isKanban, sprintDir } from '../project.mjs';
import { releaseConfirmed } from '../measure.mjs';
import { waitLabel } from '../flow.mjs';
import { blockGraph, deadlines, nextTickets, unblocks } from '../unblock.mjs';
import { writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { appendFlag, flagRegister } from '../release-flags.mjs';

export default app => {
  const { HQ, board, boardView, boundaryOn, decisions, delivered, events, exclusionsOn, flow, httpError, isDone, lastBuild, linksOf, measures, num, replies, repoList, sessionsByKey, ticketRepos, ticketView, timeline, today, unblockOn, withRemotes, workflow, workflowFacts } = app;
  const drafts = async sprint => {
    if (!app.releaseDraftsOn() || isKanban()) throw httpError(409, 'Sprint release drafts are unavailable.');
    return releaseDrafts(await Promise.all(sprint.tickets.map(async t => ({
      key: t.key, done: isDone(t), release: t.release, repos: (await ticketRepos(t)).map(r => r.name),
      events: await timeline(t, sprint),
    }))));
  };
  const needExclusions = t => {
    if (!exclusionsOn()) throw httpError(409, '"Must exclude" lines are turned off in Settings.');
    if (!t.md) throw httpError(400, 'No plan file.');
  };
  const unavailableRepos = async tickets => Object.fromEntries(await Promise.all(tickets.filter(t => !isDone(t)).map(async t =>
    [t.key, (await ticketRepos(t)).filter(r => r.state.error).map(r => `${r.name}: ${r.state.error}`)])));
  return [
    { method: 'GET', path: '/api/release/flags', scope: 'none', handler: () =>
      app.flagReviewsOn() ? flagRegister(HQ, app.sprints(), today()) : { flags: [], totals: [] } },
    { method: 'POST', path: '/api/release/flag', scope: 'ticket', audit: ({ b }) => 'Recorded flag review for ' + b.name, handler: ({ b, t }) => {
      if (!app.flagReviewsOn()) throw httpError(409, 'Temporary flag reviews are off in Settings.');
      return appendFlag(join(HQ, t.releasePath), b, today(), httpError);
    } },
    { method: 'GET', path: '/api/sprint', scope: 'sprint', noSprint: () => ({ noSprint: true, hq: HQ, method: boardConfig().method }), handler: async ({ n, sprint }) => {
      const hidden = await board.staleDone(sprint);
      const view = await boardView(n, { ...sprint, tickets: sprint.tickets.filter(t => !hidden.some(h => h.key === t.key)) });
      const next = unblockOn() && nextTickets(sprint.tickets, { wipLimit: boardConfig().wipLimit, unavailable: await unavailableRepos(sprint.tickets) });
      const due = app.deadlinesOn() && deadlines(sprint.tickets, { release: sprint.end ?? null, today: today() });
      const capacity = app.reviewcapOn() && await app.capacity.of(sprint);
      return { ...view, ...boardConfig(), hidden, archiveFile: board.archiveFile(n, today()), ...(next && { next }), ...(due && { deadlines: due }), ...(capacity && { capacity }) };
    } },
    { method: 'POST', path: '/api/board/tidy', scope: 'sprint', audit: ({ result }) => `Archived ${result.keys.join(', ')} to ${result.file}`, handler: async ({ b, n, sprint }) => {
      return board.tidy(n, sprint, b.keys, today());
    } },
    { method: 'GET', path: '/api/questions', scope: 'sprint', handler: async ({ sprint }) => {
      const blocks = unblockOn() && blockGraph(sprint.tickets);
      return groupByPerson(sprint.tickets.flatMap(t => (t.plan?.questions ?? []).map((qq, index) => ({ key: t.key, title: t.plan.title || t.title, index, ...qq, ...(blocks && unblocks(blocks, t.key)) }))));
    } },
    { method: 'GET', path: '/api/standup', scope: 'sprint', handler: async ({ q, sprint }) => {
      const day = /^\d{4}-\d{2}-\d{2}$/.test(q.get('since') ?? '') ? q.get('since') : lastWorkday().toLocaleDateString('sv-SE');
      const since = new Date(`${day}T00:00:00`); // local midnight
      const iso = since.toISOString();
      const byKey = sessionsByKey(sprint);
      const withPlan = sprint.tickets.filter(t => t.md);
      const logged = (await events.read({ since: iso, kinds: STANDUP_KINDS })).reverse();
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
          sessions: ss.map(s => ({ agent: s.agent, title: s.title, state: s.state })), build: lastBuild(ss),
          logged: logged.filter(e => e.key === t.key).map(e => e.text),
        };
      }));
      const people = groupByPerson(sprint.tickets.flatMap(t => (t.plan?.questions ?? []).map(x => ({ ...x, key: t.key }))))
        .filter(g => g.person !== 'Unassigned' && /^\p{Lu}/u.test(g.person))
        .map(g => { const open = g.questions.filter(x => x.open); return { person: g.person, open: open.length, keys: [...new Set(open.map(x => x.key))] }; });
      return { since: day, markdown: standupMarkdown({ sprint: sprint.title.split(/\s+—\s+/)[0], since, tickets, people }) };
    } },
    { method: 'GET', path: '/api/palette', scope: 'sprint', noSprint: () => ({ n: null, title: '', findings: app.findings.openCount(), tickets: [], questions: [], repos: repoList().map(r => r.label) }), handler: async ({ n, sprint }) => {
      return {
      n, title: sprint.title, findings: app.findings.openCount(),
      tickets: sprint.tickets.map(t => ({ key: t.key, title: t.plan?.title || t.title, status: t.plan?.status ?? t.status })),
      questions: sprint.tickets.flatMap(t => (t.plan?.questions ?? []).map((x, index) => ({ key: t.key, index, open: x.open, text: x.text.slice(0, 160), who: x.who }))).filter(x => x.open),
      repos: repoList().map(r => r.label),
      aliases: (await Promise.all(sprint.tickets.map(t => linksOf(sprint, t, { remote: false })))).flatMap(l => [
        ...l.repos.map(r => ({ key: l.key, label: r.branch, hint: `${l.key} · branch in ${r.name}`, tab: 'repos' })),
        ...l.sessions.map(s => ({ key: l.key, label: `Session: ${s.title}`, hint: `${l.key} · ${s.id}`, tab: 'sessions' })),
        ...l.pages.map(p => ({ key: l.key, label: `Wiki: ${p.title}`, hint: `${l.key} · linked wiki page`, tab: 'plan' })),
      ]),
    };
    } },
    { method: 'GET', path: '/api/flow', scope: 'sprint', handler: async ({ n }) => flow.report(n) },
    { method: 'GET', path: '/api/review/drafts', scope: 'sprint', handler: ({ sprint }) => drafts(sprint) },
    { method: 'POST', path: '/api/review/drafts', scope: 'sprint', audit: ({ result }) => 'Created ' + result.file,
      handler: async ({ sprint, n, b }) => {
        const current = await drafts(sprint);
        if (!['CHANGELOG.md', 'retro.md'].includes(b.file) || b.content !== current[b.file]) throw httpError(409, 'Refresh the draft before saving.');
        try { writeFileSync(join(HQ, sprintDir(n), b.file), current[b.file], { flag: 'wx' }); }
        catch (e) { if (e.code === 'EEXIST') throw httpError(409, 'File already exists. Review it manually.'); throw e; }
        return { file: b.file };
      } },
    { method: 'GET', path: '/api/review', scope: 'sprint', handler: async ({ sprint }) => {
      if (isKanban()) return { kanban: true, ...await delivered(sprint) };
      const JW = { SUCCESS: 'passed', FAILURE: 'failed', UNSTABLE: 'unstable', ABORTED: 'aborted', RUNNING: 'running',
        SUCCESSFUL: 'passed', FAILED: 'failed', STOPPED: 'stopped', INPROGRESS: 'running' };
      const tickets = await Promise.all(sprint.tickets.map(async t => {
        const repos = await ticketRepos(t);
        const remotes = await withRemotes(repos, true);
        return {
          key: t.key, title: t.plan?.title || t.title, typeSp: t.typeSp, status: t.plan?.status ?? t.status,
          goal: goalOf(t),
          openQuestions: t.plan?.questions.filter(x => x.open).length ?? 0,
          repos: await Promise.all(repos.map(async (r, i) => {
            const rm = remotes[i], p = rm?.status?.prs?.[0], last = rm?.jenkins?.last, b = rm?.status?.builds?.[0];
            const ci = last?.number ? { provider: last.workflow ? 'GitHub Actions' : 'Jenkins', label: `#${last.number}`, state: JW[last.state] ?? last.state, url: last.url }
              : b ? { provider: 'CI', label: `${String(b.name || 'build').split('/').pop()}${b.on === 'merge' ? ' (after merge)' : ''}`, state: JW[b.state] ?? b.state, url: b.url } : null;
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
      const view = await ticketView(n, sprint, t), measure = measures.view(t.key), reply = replies.view(t.key), released = releaseConfirmed(view.workflow);
      return {
        ...view,
        ...(measure !== undefined && { measure: measure && !measure.error ? { ...measure, released } : measure }),
        ...(reply !== undefined && { replies: reply.error ? reply : { ...reply, released } }),
        ...(app.waitsOn() && { waits: await flow.waits(t.key) }),
      };
    } },
    { method: 'POST', path: '/api/ticket/wait', scope: 'ticket', audit: ({ result }) => ({ text: `Waiting for ${waitLabel(result)}`, data: result }),
      handler: ({ b, t }) => flow.startWait(t.key, b) },
    { method: 'POST', path: '/api/ticket/wait/end', scope: 'ticket', audit: ({ result }) => ({ text: `Wait ended: ${result.reason}`, data: { until: result.until } }),
      handler: ({ b, t }) => flow.endWait(t.key, b) },
    { method: 'GET', path: '/api/playbook/ticket', scope: 'ticket', anySprint: true, handler: async ({ sprint, t }) => {
      if (!app.playbooksOn()) throw httpError(409, 'Reusable checklists are disabled.');
      const done = isDone(t);
      const steps = done ? workflow.view(await workflowFacts(t, sprint)).steps.map(({ id, state }) => ({ id, state })) : [];
      return { key: t.key, done, workflow: { steps } };
    } },
    { method: 'GET', path: '/api/handover', scope: 'ticket', handler: async ({ n, sprint, t }) => ({ markdown: renderHandover(await ticketView(n, sprint, t)) }) },
    { method: 'GET', path: '/api/decisions', scope: 'ticket', handler: async ({ t, sprint }) => ({ repos: await decisions.list(t, sprint) }) },
    { method: 'POST', path: '/api/decisions', scope: 'ticket', audit: ({ b, result }) => `${b.learned ? 'Learned note' : 'Decision'} added to ${result.file}`,
      handler: async ({ b, t }) => decisions.add(t, b) },
    { method: 'GET', path: '/api/learned', scope: 'sprint', handler: async ({ sprint }) => decisions.learned(sprint) },
    { method: 'POST', path: '/api/learned', scope: 'sprint', audit: ({ result }) => `Added ${result.added} learned note(s) to ${result.path}`,
      handler: async ({ b, sprint }) => decisions.applyLearned(sprint, b.texts) },
    { method: 'GET', path: '/api/history', scope: 'ticket', handler: async ({ t }) => {
      if (!t.md) return { error: 'no plan file' };
      try { return { planPath: t.planPath, ...(await fileHistory(HQ, t.planPath)) }; } catch (e) { return { error: `HQ git history unavailable: ${e.message}` }; }
    } },
    { method: 'GET', path: '/api/links', scope: 'ticket', handler: async ({ sprint, t }) => {
      return linksOf(sprint, t, { full: true });
    } },
    { method: 'GET', path: '/api/timeline', scope: 'ticket', handler: async ({ sprint, t }) => {
      return { events: await timeline(t, sprint) };
    } },
    { method: 'POST', path: '/api/ticket/status', scope: 'ticket', audit: ({ b }) => `Status → ${b.status}`, handler: async ({ b, planPath, readmePath, sprint, t }) => {
      if (!STATUSES.includes(b.status)) throw httpError(400, `Status must be one of: ${STATUSES.join(', ')}.`);
      // Compute both edits before writing either, so a conflict leaves both files untouched.
      const plan = t.md ? setPlanStatus(t.md, b.status, b.expect) : null;
      const readme = setReadmeStatus(sprint.readme, t.key, b.status, b.note);
      if (plan) writeFileSync(planPath, plan);
      writeFileSync(readmePath, readme);
      return { ok: true };
    } },
    { method: 'POST', path: '/api/ticket/answer', scope: 'ticket', audit: () => 'Answered an open question', handler: async ({ b, planPath, t }) => {
      if (!t.md) throw httpError(400, 'No plan file.');
      if (String(b.answer ?? '').length > 4000) throw httpError(400, 'Answer is too long (4000 characters max).');
      if (b.scope && b.scope !== t.plan.scope) throw httpError(409, 'The scope of the plan changed meanwhile — reload.');
      writeFileSync(planPath, answerQuestion(t.md, Number(b.index), b.expect, b.answer, today(), t.plan.scope));
      return { ok: true };
    } },
    { method: 'POST', path: '/api/ticket/question', scope: 'ticket', audit: ({ b }) => `Asked: ${String(b.text).slice(0, 80)}`, handler: async ({ b, planPath, t }) => {
      if (!t.md) throw httpError(400, 'No plan file.');
      if (!t.plan.scope) throw httpError(409, 'Clarify requirements is turned off in Settings.');
      writeFileSync(planPath, addQuestion(t.md, b.text));
      return { ok: true };
    } },
    { method: 'POST', path: '/api/ticket/exclusion', scope: 'ticket', audit: () => 'Added a "Must exclude" line', handler: async ({ b, planPath, t }) => {
      needExclusions(t);
      writeFileSync(planPath, addExclusion(t.md, Number(b.criterion), b.expect, b.text));
      return { ok: true };
    } },
    { method: 'POST', path: '/api/ticket/exclusion/check', scope: 'ticket', audit: ({ b }) => `Must exclude "${b.expect.exclusion}": ${b.result}`, handler: async ({ b, planPath, t }) => {
      needExclusions(t);
      writeFileSync(planPath, checkExclusion(t.md, Number(b.criterion), Number(b.exclusion), b.expect ?? {}, { result: b.result, note: b.note, source: 'by hand', date: today() }));
      return { ok: true };
    } },
    { method: 'POST', path: '/api/ticket/boundary', scope: 'ticket', audit: ({ b }) => `Added ${b.cases.length} boundary case(s) to the test plan`, handler: async ({ b, t }) => {
      if (!boundaryOn()) throw httpError(409, 'Boundary cases are turned off in Settings.');
      const c = t.criteria[Number(b.criterion)];
      if (!c?.text || c.text !== b.expect) throw httpError(409, 'The acceptance criteria changed meanwhile — reload.');
      const ticket = { key: t.key, title: t.plan.title || t.title, planFile: basename(t.planPath) };
      writeFileSync(join(HQ, t.testPlanPath), addBoundaryCases(t.testPlan, ticket, c.text, b.cases, today()));
      return { path: t.testPlanPath };
    } },
    { method: 'POST', path: '/api/ticket/measure', scope: 'ticket', audit: ({ result }) => `Saved the success measure in ${result.path}`,
      handler: ({ b, t }) => measures.define(t.key, b, today()) },
    { method: 'POST', path: '/api/ticket/measure/observe', scope: 'ticket', audit: ({ b, result }) => `Recorded a ${b.kind === 'baseline' ? 'baseline' : 'follow-up'} in ${result.path}`,
      handler: ({ b, t }) => measures.observe(t.key, b.kind, b, today()) },
    { method: 'POST', path: '/api/ticket/measure/checkin', scope: 'ticket', audit: ({ b, result }) => `Scheduled a check-in with ${b.owner} on ${b.due} in ${result.path}`,
      handler: async ({ b, sprint, t }) => measures.schedule(t.key, b, today(), releaseConfirmed(workflow.view(await workflowFacts(t, sprint)))) },
    { method: 'POST', path: '/api/ticket/measure/answer', scope: 'ticket', audit: ({ b, result }) => `Answered the check-in: ${b.result}, in ${result.path}`,
      handler: ({ b, t }) => measures.answer(t.key, b, today()) },
    { method: 'POST', path: '/api/ticket/reply', scope: 'ticket', audit: ({ result }) => `Saved a reply draft for the requester in ${result.path}`,
      handler: async ({ b, sprint, t }) => replies.save(t.key, b, today(), releaseConfirmed(workflow.view(await workflowFacts(t, sprint))), t.release ? t.releasePath : null) },
    { method: 'GET', path: '/api/measures/due', scope: 'none', handler: () => ({ checkins: measures.due(today()) }) },
  ];
};
