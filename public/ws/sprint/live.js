import { state, toast, icon, notify, needsYou, buildCmd, currentPage, rerender, inSprint, tHref, post } from './core.js';
import * as d from './dialogs.js';

const $ = s => document.querySelector(s);
let watchingFetch = false, lastJobEnd, jobTimer = null;

export async function fetchNow() {
  try { await post('/api/fetch'); watchingFetch = true; pollJob(); } catch (e) { toast(e.message, 'error'); }
}

export async function rescanNow() {
  try { await post('/api/refresh'); await rerender(); toast('Rescanned local git, Bitbucket and Jenkins'); } catch (e) { toast(e.message, 'error'); }
}

async function pollJob() {
  clearTimeout(jobTimer);
  const j = await fetch('/api/job').then(r => r.json()).catch(() => ({}));
  const running = !!j.startedAt && !j.finishedAt;
  $('#sync').hidden = !running;
  $('#sync').innerHTML = running ? `${icon('history', 'sm')}Fetching ${j.done}/${j.total}` : '';
  const failed = j.failed ?? [];
  if (currentPage()?.name === 'sync' && (running || j.finishedAt !== lastJobEnd)) rerender();
  lastJobEnd = j.finishedAt;
  if (running) { jobTimer = setTimeout(pollJob, 1500); return; }
  if (watchingFetch && j.finishedAt) {
    watchingFetch = false;
    notify(`Fetched ${j.total - failed.length}/${j.total} repos`, failed.length ? `failed: ${failed.map(f => f.repo).join(', ')}` : '', '', failed.length ? 'error' : 'ok');
  }
}

let seen = null, attnTimer = null;
async function pollAttention() {
  clearTimeout(attnTimer);
  attnTimer = setTimeout(pollAttention, 20_000);
  if (!state.n) return;
  const n = state.n;
  const list = await fetch(`/api/attention?sprint=${n}`).then(r => r.json()).catch(() => null);
  if (!Array.isArray(list) || n !== state.n) return;
  state.polls.attention = Date.now();
  const byId = new Map(list.map(s => [s.id, s]));
  if (seen) for (const s of byId.values()) {
    const before = seen.get(s.id), href = tHref(s.key, 'sessions');
    if (needsYou(s) && before?.state !== s.state)
      notify(s.state === 'waiting' ? `${s.key} is waiting for you` : `${s.key}: ${s.pendingTool ?? 'a tool'} quiet for 2+ min — approval?`, s.title, href);
    if (s.lastBuild && s.lastBuild.at !== before?.buildAt)
      notify(`${s.key}: build ${s.lastBuild.ok ? 'passed' : 'FAILED'}`, buildCmd(s.lastBuild) ?? s.title, href, s.lastBuild.ok ? 'ok' : 'error');
  }
  seen = new Map([...byId.values()].map(s => [s.id, { state: s.state, buildAt: s.lastBuild?.at }]));
}

let prSeen = null, prTimer = null;
async function pollPrs() {
  clearTimeout(prTimer);
  prTimer = setTimeout(pollPrs, 60_000);
  if (!state.n) return;
  const n = state.n;
  const list = await fetch(`/api/prwatch?sprint=${n}`).then(r => r.json()).catch(() => null);
  if (!Array.isArray(list) || n !== state.n) return;
  state.polls.prs = Date.now();
  if (prSeen) for (const p of list) {
    const b = prSeen.get(`${p.repo}#${p.id}`), href = tHref(p.key, 'repos'), what = `${p.key} · ${p.repo} PR #${p.id}`;
    if (!b) continue;
    if (p.comments > b.comments) notify(`${what}: ${p.comments - b.comments} new comment${p.comments - b.comments > 1 ? 's' : ''}`, 'Address PR comments starts a Claude session with them', href);
    if (p.changesRequested > b.changesRequested) notify(`${what}: changes requested`, '', href, 'error');
    if (p.approvals > b.approvals) notify(`${what}: approved (${p.approvals})`, '', href);
    if (p.state !== b.state && p.state === 'MERGED') notify(`${what} merged`, 'Clean up its worktree from the Repos tab', href);
  }
  prSeen = new Map(list.map(p => [`${p.repo}#${p.id}`, p]));
}

async function checkReviews() {
  for (const name of [...state.pendingReviews]) {
    const [, repo, id] = /^(.+)-PR(\d+)$/.exec(name);
    const r = await fetch(`/api/prs/review?repo=${encodeURIComponent(repo)}&id=${id}`).then(x => x.json()).catch(() => null);
    if (r?.job && !r.job.finishedAt) continue;
    state.pendingReviews.delete(name);
    if (r?.review) notify(`Review of ${repo} #${id} ready`, `${r.review.findings.length} finding(s)`, `#/sprint/prs/${encodeURIComponent(repo)}/${id}`);
    else notify(`Review of ${repo} #${id} failed`, 'see the PRs page', '#/sprint/prs', 'error');
  }
}

async function refreshCommit() {
  const h = await fetch('/api/hq').then(r => r.json()).catch(() => ({}));
  const n = h.files?.length ?? 0;
  $('#commit').hidden = !n;
  $('#commit .n').textContent = n || '';
  $('#commit').setAttribute('aria-label', `Commit plans (${n} changed file${n > 1 ? 's' : ''})`);
}

let livePending = null;
const LIVE_TABS = { plans: ['plan', 'questions', 'checks', 'history', 'tests', 'release'], sessions: ['sessions', 'plan'], git: ['repos', 'checks', 'plan'] };
const busy = () => $('#k-dialog')?.open || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '');

function liveUpdate(kind) {
  if (kind === 'sessions') pollAttention();
  if (kind === 'reviews') checkReviews();
  if (kind === 'plans') { refreshCommit(); state.ctx.refreshMenu?.(); }
  if (kind === 'fetch' || kind === 'git') pollJob();
  if (kind === 'fetch') return;
  const v = currentPage();
  if (!v) return;
  const tab = v.params?.[1] ?? 'plan';
  const fits = v.name === 't' ? (LIVE_TABS[kind] ?? []).includes(tab)
    : v.name === 'questions' ? kind === 'plans' : v.name === 'sessions' ? kind === 'sessions' || kind === 'git' : v.name === 'sync' ? kind !== 'reviews'
    : v.name === 'prs' ? kind === 'reviews' : v.name === 'usage' ? kind === 'sessions'
    : v.name === 'board' && kind !== 'reviews';
  if (!fits) return;
  if (busy()) { livePending = kind; return; }
  livePending = null;
  rerender();
}
const catchUp = () => setTimeout(() => { if (livePending && !busy()) liveUpdate(livePending); }, 0);

let knownSprints = null;
export function fillSprints(ns) {
  const fresh = knownSprints ? ns.filter(n => !knownSprints.includes(n)) : [];
  knownSprints = ns;
  $('#sprint').innerHTML = ns.map(n => `<option value="${n}">Sprint ${n}</option>`).join('');
  $('#sprint').value = state.n;
  for (const n of fresh) notify(`Sprint ${n} board is ready`, 'Pick it in the sprint list of the Sprint menu.', '#/sprint');
}

function onClick(e) {
  if (!inSprint()) return;
  const act = e.target.closest('[data-act]');
  if (act) {
    const a = act.dataset, t = state.current.ticket;
    const run = {
      status: () => d.statusDialog(t, a.status),
      session: () => d.sessionDialog(t, a.preset),
      newsprint: () => d.newSprintDialog(),
      addticket: () => d.addTicketDialog(a.keys),
      'tracker-post': () => d.trackerPostDialog(t, a.kind),
      'tracker-status': () => d.trackerStatusDialog(t),
      'jenkins-run': () => d.jenkinsRunDialog(t, Number(a.repo), a.kind),
      release: () => d.sessionDialog({ key: a.key }, 'release'),
      answer: () => { const q = state.current.questions.get(a.qid); d.answerDialog(q.key, q); },
      worktree: () => d.worktreeDialog(t.key.replace(/^[A-Z][A-Z0-9_]*-/, ''), Number(a.repo)),
      cleanup: () => d.cleanupDialog(t, a.repo == null ? null : Number(a.repo)),
      resume: () => d.resumeDialog(t, t.sessions.find(s => s.id === a.id)),
      'resume-any': () => d.resumeAnyDialog(state.sessions.find(s => s.id === a.id)),
      'review-pr': () => d.reviewPrDialog(state.prs?.prs.find(p => p.name === a.name)),
      'review-again': () => d.reviewPrDialog(state.current.review),
      'post-review': () => d.postReviewDialog(state.current.review),
      'pr-decide': () => d.decidePrDialog(a.name ? state.prs?.prs.find(p => p.name === a.name) : state.current.review, a.decision),
      'sync-fetch': async () => { act.disabled = true; await fetchNow(); rerender(); },
      'sync-rescan': async () => { act.disabled = true; await rescanNow(); },
      'sync-commit': () => d.commitDialog(),
    }[a.act];
    run?.();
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
  const jump = e.target.closest('[data-jump]');
  if (jump) { document.getElementById(jump.dataset.jump)?.scrollIntoView(); return; }
  const row = e.target.closest('tr.row');
  if (row?.dataset.href && !e.target.closest('a, button')) location.hash = row.dataset.href;
}

export async function init(ctx) {
  state.ctx = ctx;
  const ns = await fetch('/api/sprints').then(r => r.json()).catch(() => []);
  state.n ??= ns[0] ?? null;
  fillSprints(ns);
  $('#sprint').onchange = e => {
    state.n = Number(e.target.value);
    seen = null; prSeen = null;
    ctx.refreshMenu?.();
    if (inSprint()) location.hash.startsWith('#/sprint/t/') ? (location.hash = '#/sprint') : rerender();
    pollAttention(); pollPrs();
  };
  $('#commit').onclick = () => d.commitDialog();
  $('#ws').addEventListener('click', onClick);
  addEventListener('keydown', e => {
    const box = inSprint() && ($('#ws #filter') ?? $('#ws #rfilter') ?? $('#ws #sfilter') ?? $('#ws #prfilter'));
    if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '') && box) { e.preventDefault(); box.focus(); }
  });
  ctx.on('refresh', liveUpdate);
  ctx.on('sprint-changed', () => { refreshCommit(); ctx.refreshMenu?.(); });
  document.addEventListener('close', catchUp, true);
  addEventListener('focusout', catchUp);
  setInterval(() => { if (!document.hidden) { state.polls.rescan = Date.now(); liveUpdate('git'); } }, 120_000);
  refreshCommit();
  pollJob();
  pollAttention();
  pollPrs();
}
