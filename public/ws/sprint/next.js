// The Next step view of a ticket: the workflow, what waits for the user, and what the shown step works on.
import { esc, btn, chip, inlineMd, ago, md, tHref, needsYou, canResume, resumeLabel, sessionTitle, agentName, answerButton, withoutWho, JENKINS_RED } from './core.js';
import { remoteInline, stageLabel } from './render.js';
import { stepsOf, workflowCard } from './workflow.js';
import { measureCard } from './measure.js';
import { replyCard } from './reply.js';

const SHOWN_QUESTIONS = 5;
const row = (title, detail, action) => `<div class="aside-row"><div class="grow">${title}${detail ? `<div class="muted small">${detail}</div>` : ''}</div>${action}</div>`;
const go = (href, label) => `<a class="k-btn sm" href="${esc(href)}">${esc(label)}</a>`;
const card = (title, rows) => (rows.length ? `<section class="k-card"><div class="k-card-head"><h2>${title}</h2></div>${rows.join('')}</section>` : '');
const ciFailed = r => JENKINS_RED.includes(r.remote?.jenkins?.last?.state) || ['FAILED', 'STOPPED'].includes(r.remote?.status?.builds?.[0]?.state);

export const openQuestions = t => (t.plan?.questions ?? []).map((q, index) => ({ ...q, index, key: t.key })).filter(q => q.open);

/** What waits for the user on this ticket; nothing when nothing does. */
export function needsCard(t, key) {
  const questions = openQuestions(t), serious = t.checks.filter(c => c.level !== 'info').length;
  const rows = [
    ...(t.done ? [] : t.sessions.filter(needsYou)).map(s => row(`<b>${agentName(s)} · ${esc(sessionTitle(s))}</b>`, `${s.state === 'approval' ? 'Asks for approval' : 'Waits for your reply'} · ${ago(s.lastAt)}`,
      canResume(s) ? btn(resumeLabel(s), { act: 'resume', ic: 'bot', sm: true, attrs: `data-id="${esc(s.id)}"` }) : go(tHref(key, 'sessions'), 'Open session'))),
    ...(t.done ? [] : t.repos).flatMap((r, i) => {
      const pr = r.remote?.status?.prs?.find(p => p.state === 'OPEN'), folder = r.path?.split(/[\\/]/).filter(Boolean).pop() ?? '';
      const review = pr && [pr.changesRequested?.length && 'Changes requested', pr.comments && `${pr.comments} comment${pr.comments > 1 ? 's' : ''}`, pr.conflicts && 'Merge conflicts'].filter(Boolean);
      return [
        ciFailed(r) && row(`<b>${esc(r.name)}</b>`, 'CI failed', go(tHref(key, `changes/${i}`), 'See the failure')),
        review?.length && row(`<b>${esc(r.name)} PR #${pr.id}</b>`, review.join(' · '), go(`#/sprint/prs/${encodeURIComponent(folder)}/${pr.id}/changes`, 'Open the PR')),
      ].filter(Boolean);
    }),
    ...questions.slice(0, SHOWN_QUESTIONS).map(q => row(inlineMd(withoutWho(q)), q.who ? `Ask: ${esc(q.who)}` : '', answerButton(q))),
    ...questions.length > SHOWN_QUESTIONS ? [row(`${questions.length - SHOWN_QUESTIONS} more open questions`, '', go(tHref(key, 'questions'), 'All questions'))] : [],
    ...serious ? [row(`${serious} plan check${serious > 1 ? 's' : ''}`, 'The plan and the repos do not agree', go(tHref(key, 'checks'), 'See the checks'))] : [],
  ];
  return card('Needs you', rows);
}

export const planCard = t => `<div class="k-card">${t.md ? `<div class="md">${md(t.md)}</div>` : '<div class="k-empty">No plan file for this ticket.</div>'}</div>`;

/** What the shown step works on. A step kept outside the app gets the repos. */
function stepWork(t, key, id) {
  if (id === 'plan') return planCard(t);
  if (id === 'testplan') return t.testPlan ? card('For this step', [row('<b>Test plan</b>', `<span class="mono">${esc(t.testPlanPath)}</span>`, go(tHref(key, 'tests'), 'Open'))]) : '';
  if (id === 'posttask') return t.result ? card('For this step', [row('<b>Result</b>', `<span class="mono">${esc(t.resultPath)}</span>`, go(tHref(key, 'posttask'), 'Open'))]) : '';
  const remote = ['pr', 'feedback', 'done'].includes(id);
  return card('For this step', t.repos.map((r, i) => row(`<b>${esc(r.name)}</b>`, r.note ? inlineMd(r.note) : '',
    `<div class="k-row">${remote ? remoteInline(r, t) : ''}${r.state.dirty ? chip(`${r.state.dirty} uncommitted`, 'attn') : ''}${stageLabel(r.state.stage)}${r.state.branch ? go(tHref(key, `changes/${i}`), 'See changes') : ''}</div>`)));
}

/** After Done: confirming the release, and the replies and the measure that wait for it. */
function releaseCards(t) {
  const confirmed = t.workflow.releaseEvidence;
  const confirm = (t.replies !== undefined || t.measure !== undefined) && !t.release ? card('Release', [row(confirmed ? 'Release confirmed' : 'Release not confirmed', 'Replies and the success check-in wait for it',
    btn(confirmed ? 'Undo release confirmation' : 'Confirm release', { act: 'wf-mark', sm: true, attrs: `data-step="release" data-state="${confirmed ? '' : 'done'}"` }))]) : '';
  return confirm + replyCard(t.replies) + measureCard(t.measure);
}

export const nextView = (t, key) => `<div class="t-home" id="t-home">${t.workflow
  ? workflowCard(t, key) + needsCard(t, key) + stepWork(t, key, stepsOf(t).shown.id) + (t.done ? releaseCards(t) : '') : needsCard(t, key) + planCard(t)}</div>`;
