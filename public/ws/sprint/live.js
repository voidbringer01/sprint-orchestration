import { stopDialog, taskEvent } from './tasks.js';
import { state, toast, icon, notify, currentPage, rerender, inSprint, tHref, post, kn } from './core.js';
import * as d from './dialogs.js';
import * as f from './findings.js';
import { prodActions } from './prod-errors.js';
import { answerCheckinDialog, checkinDialog, measureDialog, observeDialog } from './measure.js';
import { replyDialog } from './reply.js';
import { waitDialog, waitEndDialog } from './waits.js';
import { notification, awaySummary, NOTIFY_KINDS } from './events.js';
import { pickStep } from './workflow.js';
import { nextView } from './next.js';
import { sideKey } from './side.js';
import { checkReview } from './review/view.js';

const $ = s => document.querySelector(s);
let lastJobEnd, jobTimer = null;

export async function fetchNow() {
  try { await post('/api/fetch'); pollJob(); } catch (e) { toast(e.message, 'error'); }
}

export async function rescanNow() {
  try { await post('/api/refresh'); await rerender(); toast('Rescanned local git and refreshed connected services'); } catch (e) { toast(e.message, 'error'); }
}

async function pollJob() {
  clearTimeout(jobTimer);
  if (!state.ctx.development) return;
  const j = await fetch('/api/job').then(r => r.json()).catch(() => ({}));
  if (!state.ctx.development) return;
  const running = !!j.startedAt && !j.finishedAt;
  $('#sync').hidden = !running;
  $('#sync').innerHTML = running ? `${icon('history', 'sm')}Fetching ${j.done}/${j.total}` : '';
  if (currentPage()?.name === 'sync' && (running || j.finishedAt !== lastJobEnd)) rerender();
  lastJobEnd = j.finishedAt;
  if (running) jobTimer = setTimeout(pollJob, 1500);
}

const SEEN = 'hq-events-seen';

/** A server event: a notification if it is one worth having (events.js decides), and the time this page has seen up to. */
function onEvent(ev) {
  if (ev.runId) d.offerReply(ev);
  const n = notification(ev, tHref);
  if (n) notify(n.title, n.body, n.href, n.tone);
  localStorage.setItem(SEEN, ev.at);
}

/** What happened since a page was last open, as one notification. The first visit only starts counting. */
async function catchUpEvents() {
  const since = localStorage.getItem(SEEN);
  localStorage.setItem(SEEN, new Date().toISOString());
  if (!since) return;
  const r = await fetch(`/api/events/recent?since=${encodeURIComponent(since)}&kinds=${NOTIFY_KINDS.join(',')}`).then(x => x.json()).catch(() => null);
  const s = awaySummary((r?.events ?? []).filter(e => e.at > since));
  if (s) notify(s.title, s.body, s.href, s.tone);
}

async function checkReviews() {
  for (const name of state.pendingReviews) {
    const [, repo, id] = /^(.+)-PR(\d+)$/.exec(name);
    const r = await fetch(`/api/prs/review?repo=${encodeURIComponent(repo)}&id=${id}`).then(x => x.json()).catch(() => null);
    if (r?.pending) continue;
    state.pendingReviews.delete(name);
    if (r?.review) notify(`Review of ${repo} #${id} ready`, `${r.review.findings.length} finding(s)`, `#/sprint/prs/${encodeURIComponent(repo)}/${id}`);
    else notify(`Review of ${repo} #${id} failed`, 'see the PRs page', '#/sprint/prs', 'error');
  }
}

async function refreshCommit() {
  const h = await fetch('/api/hq').then(r => r.json()).catch(() => ({}));
  if (!state.ctx.development) return;
  const n = h.files?.length ?? 0;
  $('#commit').hidden = !n;
  $('#commit .n').textContent = n || '';
  $('#commit').setAttribute('aria-label', `Commit plans (${n} changed file${n > 1 ? 's' : ''})`);
}

let livePending = null, opening = 0;
const LIVE_TABS = { plans: ['next', 'plan', 'questions', 'checks', 'history', 'tests', 'release', 'posttask'], sessions: ['next', 'sessions', 'plan'], git: ['next', 'repos', 'checks', 'plan'], remote: ['next', 'repos', 'checks', 'plan'] };
// A repaint makes the page's requests stale, also those of a dialog that is still loading: it would never open.
const busy = () => opening || $('[data-pending-draft]') || $('#k-dialog')?.open || $('#ws :popover-open') || $('#ws .dragging') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '');

function liveUpdate(kind) {
  if (!state.ctx.development) return;
  if (kind === 'reviews') checkReviews();
  if (kind === 'plans') { refreshCommit(); state.ctx.refreshMenu?.(); }
  if (kind === 'findings' || kind === 'errors') state.ctx.refreshMenu?.();
  if (kind === 'sessions' && location.hash.startsWith('#/agents')) state.ctx.refreshMenu?.();
  if (kind === 'fetch' || kind === 'git') pollJob();
  if (kind === 'fetch') return;
  const v = currentPage();
  if (!v) return;
  const tab = v.params?.[1] || 'next';
  const prChanges = v.name === 'prs' && v.params?.[2] === 'changes';
  if (v.name === 't' && tab === 'changes' ? ['git', 'sessions'].includes(kind) : prChanges && ['reviews', 'remote', 'git', 'sessions'].includes(kind)) checkReview();
  const fits = v.name === 't' ? (LIVE_TABS[kind] ?? []).includes(tab)
    : v.name === 'questions' ? kind === 'plans' : v.name === 'sessions' ? kind === 'sessions' || kind === 'git' : v.name === 'sync' ? kind !== 'reviews' && kind !== 'errors'
    : v.name === 'findings' ? kind === 'findings' || kind === 'errors' || (kind === 'sessions' && state.current.investigating)
    : ['standup', 'review'].includes(v.name) ? kind === 'sessions' && state.current.talkRun?.running
    : v.name === 'repos' ? kind === 'sessions' && state.current.guideRunning
    : v.name === 'prs' ? !prChanges && (kind === 'reviews' || kind === 'remote') : v.name === 'usage' ? kind === 'sessions'
    : v.name === 'agents' ? ['sessions', 'git', 'remote'].includes(kind)
    : v.name === 'board' && !['reviews', 'findings', 'errors'].includes(kind);
  if (!fits) return;
  if (state.newWork?.opening || busy()) { livePending = kind; return; }
  livePending = null;
  rerender();
}
const catchUp = () => setTimeout(() => { if (livePending && !busy()) liveUpdate(livePending); }, 0);

export function fillSprints(ns) {
  $('#sprint').innerHTML = ns.map(n => `<option value="${n}">Sprint ${n}</option>`).join('');
  $('#sprint').value = state.n;
}

function onClick(e) {
  if (!inSprint()) return;
  e.target.closest('[popover] :is(a, button)')?.closest('[popover]').hidePopover();
  const act = e.target.closest('[data-act]');
  if (act) {
    const a = act.dataset, t = state.current.ticket;
    const run = {
      status: () => d.statusDialog(t, a.status),
      move: () => d.moveDialog(a.key),
      handover: () => d.handoverDialog(t),
      decision: () => d.decisionDialog(t, state.current.decisions, !!a.learned),
      learned: () => d.learnedDialog(),
      session: () => d.sessionDialog(t, a.preset),
      'implement-run': () => d.implementDialog(t),
      triage: () => d.runDialog(t, { kind: 'triage', repo: Number(a.repo) }),
      'run-branch': () => d.runDialog(t, { kind: a.kind, repo: Number(a.repo) }),
      budgets: () => d.budgetDialog(t),
      pipeline: () => d.pipelineDialog(t),
      'pl-pause': () => d.pipelinePauseDialog(t),
      'pl-ask': () => d.pipelineStepDialog(t, a.step, a.run),
      'run-result': () => d.runResultDialog(state.current.runs.find(r => r.id === a.id)),
      'run-stop': () => d.stopRunDialog(state.current.runs.find(r => r.id === a.id)),
      guide: () => d.guideDialog(a.folder),
      'talk-agent': () => d.runDialog({ key: a.key }, { kind: 'standup', ...(a.since && { since: a.since }) }),
      'talk-stop': () => d.stopRunDialog(state.current.talkRun),
      newwork: () => d.newWorkDialog(),
      'finding-new': () => f.newFindingDialog(),
      'finding-draft': () => f.draftFindingDialog(a.id),
      'finding-merge': () => f.mergeFindingDialog(a.id),
      'finding-dismiss': () => f.dismissFindingDialog(a.id),
      'finding-reopen': () => f.reopenFindingDialog(a.id),
      ...Object.fromEntries(Object.entries(prodActions).map(([name, run]) => [`prod-${name}`, () => run(a.id, act)])),
      newsprint: () => d.newSprintDialog(),
      addticket: () => d.addTicketDialog(a.keys),
      tidy: () => d.tidyDialog(state.board),
      'tracker-post': () => d.trackerPostDialog(t, a.kind),
      'tracker-status': () => d.trackerStatusDialog(t),
      'wiki-publish': () => d.wikiPublishDialog(t, a.kind),
      'wiki-link': () => d.wikiLinkDialog(t),
      'wiki-unlink': () => d.wikiUnlinkDialog(t, a.id),
      'jenkins-run': () => d.jenkinsRunDialog(t, Number(a.repo), a.kind),
      'start-next': () => d.sessionDialog({ key: a.key }),
      answer: () => { const q = state.current.questions.get(a.qid); d.answerDialog(q.key, q); },
      ask: () => d.askDialog(t),
      'brief-accept': () => d.briefDialog(t, state.current.source, a.id, 'accept'),
      'brief-dismiss': () => d.briefDialog(t, state.current.source, a.id, 'dismiss'),
      'exclusion-add': () => d.exclusionDialog(t, Number(a.criterion)),
      'exclusion-check': () => d.exclusionCheckDialog(t, Number(a.criterion), Number(a.exclusion)),
      boundary: () => d.boundaryDialog(t, Number(a.criterion)),
      measure: () => measureDialog(t),
      'measure-observe': () => observeDialog(t, a.kind),
      'measure-checkin': () => checkinDialog(t),
      'measure-answer': () => answerCheckinDialog(t),
      wait: () => waitDialog(t),
      'wait-end': () => waitEndDialog(t),
      reply: () => replyDialog(t, a.draft == null ? null : Number(a.draft)),
      worktree: () => d.worktreeDialog(t.key.replace(/^[A-Z][A-Z0-9_]*-/, ''), Number(a.repo)),
      cleanup: () => d.cleanupDialog(t, a.repo == null ? null : Number(a.repo)),
      handoff: () => d.sessionDialog(t, 'handoff', '', t.sessions.find(s => s.id === a.id)),
      'retry-session': () => {
        const draft = state.launchDrafts.get(a.id);
        if (draft) return d.sessionDialog(t, draft.task, draft.review ? `&review=${draft.review.repo}` : '', null, draft);
        toast('Draft expired. Start a new session.', 'error');
      },
      resume: () => d.resumeDialog(t, t.sessions.find(s => s.id === a.id)),
      'resume-any': () => d.resumeAnyDialog(state.sessions.find(s => s.id === a.id)),
      'review-pr': () => d.reviewPrDialog(state.prs?.prs.find(p => p.name === a.name)),
      'review-again': () => d.reviewPrDialog(state.current.review),
      'post-review': () => d.postReviewDialog(state.current.review),
      'review-cleanup': () => d.reviewCleanupDialog(state.prs?.leftovers ?? []),
      'pr-create': () => d.createPrDialog(t, Number(a.repo)),
      'pr-merge': () => d.mergePrDialog(a.repo, Number(a.id)),
      'pr-reply': () => d.replyDialog(state.current.changes, Number(a.id)),
      'pr-later': () => f.saveThreadsDialog(state.current.changes, Number(a.id)),
      'pr-remember': () => f.rememberDialog(state.current.changes),
      'pr-suggest': () => {
        const c = state.current.changes;
        return d.runDialog({ key: c.ticket }, { kind: 'suggest', repo: c.repo, pr: c.id, comment: Number(a.id) });
      },
      'pr-security': () => d.runDialog({ key: '' }, { kind: 'security', repo: a.repo ?? state.current.changes.repo, pr: a.id ?? state.current.changes.id }),
      'pr-session': () => {
        const c = state.current.changes;
        return d.sessionDialog({ key: c.ticket }, 'prcomments', `&repo=${encodeURIComponent(c.repo)}&pr=${c.id}&comment=${a.id}`);
      },
      'pr-decide': () => d.decidePrDialog(a.name ? state.prs?.prs.find(p => p.name === a.name) : state.current.review, a.decision),
      'sync-fetch': async () => { act.disabled = true; await fetchNow(); rerender(); },
      'sync-rescan': async () => { act.disabled = true; await rescanNow(); },
      'sync-commit': () => d.commitDialog(),
      'wf-pick': () => {
        pickStep(t.key, a.step === t.workflow.current ? null : a.step);
        document.querySelector('#t-home').outerHTML = nextView(t, kn(t.key));
        document.querySelector('#wf [aria-pressed="true"]').focus();
      },
      side: () => {
        const hidden = act.closest('.ticket').classList.toggle('no-side');
        localStorage.setItem(sideKey(), hidden ? '0' : '1');
        act.setAttribute('aria-expanded', !hidden);
      },
      'wf-mark': () => d.workflowMarkDialog(t, a.step, a.state || null),
      'wf-run': () => d.workflowRunDialog(t, a.step, Number(a.action)),
    }[a.act];
    opening++;
    (async () => run?.())().finally(() => { opening--; catchUp(); });
    return;
  }
  const copy = e.target.closest('[data-copy]');
  if (copy) {
    navigator.clipboard.writeText(copy.dataset.copy).then(() => {
      copy.dataset.label ??= copy.lastChild.textContent;
      copy.lastChild.textContent = 'Copied';
      setTimeout(() => { copy.lastChild.textContent = copy.dataset.label; }, 1500);
    });
    return;
  }
  const row = e.target.closest('tr.row, .lane-card');
  if (row?.dataset.href && !e.target.closest('a, button, .stack-menu')) location.hash = row.dataset.href;
}

export async function init(ctx) {
  state.ctx = ctx;
  const ns = await fetch('/api/sprints').then(r => r.json()).catch(() => []);
  const select = $('#sprint');
  ctx.on('local-work', item => { state.newWork = item; });
  ctx.on('select-sprint', n => {
    state.n = n;
    for (const el of [select, ...select.labels]) el.hidden = ctx.settings?.instance?.method === 'kanban';
    if (!ns.includes(n)) ns.unshift(n);
    fillSprints(ns);
    ctx.refreshMenu();
  });
  state.filters.board = sessionStorage.getItem(ctx.storageKey + ':board-query') ?? '';
  const saved = Number(localStorage.getItem(ctx.storageKey + ':sprint'));
  state.n = ns.includes(saved) ? saved : ns[0] ?? null;
  fillSprints(ns);
  for (const el of [select, ...select.labels]) el.hidden = ctx.settings?.instance?.method === 'kanban';
  select.onchange = e => {
    state.n = Number(e.target.value);
    localStorage.setItem(ctx.storageKey + ':sprint', state.n);
    ctx.refreshMenu?.();
    if (!inSprint()) return;
    if (location.hash.startsWith('#/sprint/t/')) location.hash = '#/sprint';
    else rerender();
  };
  $('#commit').onclick = () => d.commitDialog();
  $('#ws').addEventListener('click', onClick);
  $('#ws').addEventListener('input', e => { if (e.target.dataset.typed) state.answers.set(e.target.dataset.typed, e.target.value); });
  $('#ws').addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || !e.target.dataset?.typed) return;
    e.preventDefault();
    if (e.target.value.trim()) e.target.closest('.q').querySelector('[data-act=answer]').click();
  });
  addEventListener('keydown', e => {
    const box = inSprint() && ($('#ws #filter') ?? $('#ws #rfilter') ?? $('#ws #sfilter') ?? $('#ws #prfilter'));
    if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '') && box) { e.preventDefault(); box.focus(); }
  });
  ctx.on('task', taskEvent);
  ctx.on('refresh', liveUpdate);
  ctx.on('event', onEvent);
  ctx.on('stop-job', j => (j.task ? stopDialog(j.task.key, j.task) : d.stopRunDialog(j.run)));
  addEventListener('pagehide', () => { if (ctx.development) localStorage.setItem(SEEN, new Date().toISOString()); });
  ctx.on('sprint-changed', () => { refreshCommit(); ctx.refreshMenu?.(); });
  document.addEventListener('close', catchUp, true);
  document.addEventListener('toggle', catchUp, true);
  addEventListener('focusout', catchUp);
  document.addEventListener('draft-released', catchUp);
  document.addEventListener('dragend', catchUp);
  setInterval(() => { if (ctx.development && !document.hidden) { state.polls.rescan = Date.now(); liveUpdate('git'); } }, 120_000);
  ctx.on('development', () => {
    const selected = Number(localStorage.getItem(ctx.storageKey + ':sprint'));
    if (selected && [...select.options].some(option => Number(option.value) === selected)) {
      state.n = selected;
      select.value = selected;
    }
    refreshCommit();
    pollJob();
    catchUpEvents();
  });
}
