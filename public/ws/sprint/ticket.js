import { mountHandover } from './handover.js';
import { runRow } from './runs.js';
import { pipelineStepDialog, sessionDialog } from './dialogs.js';
import { mountRelease } from './release-plan.js';
import { mountDelegation } from './delegation.js';
import { mountCompetition } from './competition.js';
import { mountDeployments } from './deployments.js';
import { mountTasks } from './tasks.js';
import { mountEvidence } from './evidence.js';
import { mountDiffNotes } from './diff-notes.js';
import { groupFiles, mountBundle } from './review-bundle.js';
import { mountContracts } from './contracts.js';
import { selectionPanel } from './test-selection.js';
import { mountReplay } from './replay.js';
import { reportsButton, bindReports } from './insights.js';
import {
  state, esc, chip, icon, btn, md, inlineMd, ago, time, get, page, tHref, ext, levelChip, needsYou, sessionChip, sessionTitle, agentName, resumeLabel, canResume, copyResume,
  buildCmd, draftId, withoutWho, buildChip, tokChip, usageChip, fmtTok, seg, emptyCard, skel, JENKINS_RED, STALE, recentTickets,
} from './core.js';
import { mountScout } from './maintenance.js';
import { agentIds, isOn } from '../../shell/features.js';
import { stageLabel, stepper, remoteCell, remoteInline, renderPatch, DOT, WORD } from './render.js';
import { workflowCard } from './workflow.js';
import { asks } from './pipeline.js';
import { ruleConflicts } from './retrospective.js';
import { mountPlaybook } from './playbook.js';
import { mountDefaults } from './defaults.js';
import { criteriaCard } from './criteria.js';
import { briefCard } from './brief.js';
import { measureCard } from './measure.js';
import { replyCard } from './reply.js';
import { waitCard } from './waits.js';

// Parts of the ticket's head that are filled after the page is painted.
const LATE = ['product-origin', 'tracker-chip', 'tracker-btn', 'tracker-open', 'links', 'tracker-count', 'tracker-details', 'brief-changes'];
const TABS = { plan: 'Plan', timeline: 'Timeline', repos: 'Repos', changes: 'Changes', tests: 'Test plan', sessions: 'Sessions', questions: 'Questions', decisions: 'Decisions', checks: 'Checks', history: 'History', posttask: 'Post-completion', release: 'Legacy release' };
const MORE = ['timeline', 'decisions', 'checks', 'history'];

export const linked = page('linked', async (el, [key]) => {
  if (!state.ctx.both) throw new Error('The Product handoff is unavailable in this workspace.');
  const t = await get('/api/product/ticket/' + encodeURIComponent(key));
  if (!t.linked) return state.ctx.openTicket(t);
  state.ctx.setTitle(t.key);
  const url = new URL(t.url);
  const external = ['https:', 'http:'].includes(url.protocol) ? `<a href="${esc(url.href)}" target="_blank" rel="noopener">Open in tracker</a>` : '';
  el.innerHTML = `<div class="k-page">
    <div class="k-row"><a href="#/product/idea/${esc(t.source)}">Back to Product idea</a>${external}</div>
    <div class="k-page-head"><div><h1>${esc(t.key)} · ${esc(t.summary)}</h1>
      <p>${esc(t.status)} · ${esc(t.sprint || 'Unscheduled')} · Not on a local board</p></div></div>
    <div class="k-card idea-text">${esc(t.description)}</div>
    <a href="#/sprint">Go to the board to plan work</a></div>`;
});

export const ticket = page('t', async (el, [key, tabArg, idxArg]) => {
  if (!/^L?\d+$/.test(key ?? '')) { location.replace('#/sprint'); return; }
  const tab = TABS[tabArg] ? tabArg : 'plan';
  const repoIdx = idxArg != null ? Number(idxArg) : undefined;
  const t = await get(`/api/ticket?key=${key}`);
  if (state.current.ticket?.key !== t.key) state.current.tracker = null;
  state.current.ticket = t;
  state.ctx.setTitle?.(t.key);
  recentTickets(t.key);
  const qs = (t.plan?.questions ?? []).map((q, index) => ({ ...q, index, key: t.key }));
  const serious = t.checks.filter(c => c.level !== 'info').length;
  const counts = {
    repos: t.repos.length, changes: t.repos.filter(r => r.state.branch).length, sessions: t.sessions.length,
    questions: qs.filter(q => q.open).length, checks: t.checks.length,
    tests: (t.testPlan?.match(/\|\s*❌\s*\|/gu) ?? []).length,
  };
  const active = t.sessions.filter(s => s.active).length;
  const done = /^done\b/i.test(t.plan?.status ?? '') || /^done\b/i.test(t.readmeStatus ?? '');
  const waiting = done ? 0 : t.sessions.filter(needsYou).length;
  const build = t.sessions.map(s => s.lastBuild).filter(Boolean).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
  const base = [...new Set(t.repos.map(r => r.state.baseRef).filter(Boolean))].join(', ');
  const type = t.plan?.fields['Type / SP / Priority'];
  const tabLink = k => `<a ${MORE.includes(k) && k !== tab ? '' : `role="tab" aria-selected="${k === tab}" `}href="${tHref(key, k)}">${TABS[k]}${counts[k] ? ` <span class="n">${counts[k]}</span>` : ''}</a>`;
  const shown = Object.keys(TABS).filter(k => !MORE.includes(k) && (k !== 'release' || t.release) && (k !== 'posttask' || t.result || (done && t.workflow?.steps.some(s => s.id === 'posttask'))));
  const head = `
    <div class="k-card t-card"><div class="t-head">
      <div><div class="k"><a class="back" href="#/sprint">${icon('back', 'sm')}Board</a><span id="product-origin"></span>${
        state.ctx.productSource(t.key) ? '<a class="back" href="#/product/draft">Back to Product draft</a>' : ''}<span>${esc(t.key)}</span></div>
        <h1>${esc(t.title)}</h1></div>
      <div class="t-actions">
        ${btn('Start session', { act: 'session', ic: 'bot', tone: 'primary' })}
        ${btn('More', { attrs: 'popovertarget="t-menu" aria-label="More actions"' })}
        <div class="k-menu" id="t-menu" popover>
          <span id="tracker-btn"></span>
          ${btn('Set status', { act: 'status', ic: 'pencil' })}
          ${btn('Handover', { act: 'handover', ic: 'copy' })}
          <span id="tracker-open">${t.issueUrl || t.plan?.link ? `<a class="k-btn" href="${esc(t.issueUrl || t.plan.link)}" target="_blank" rel="noopener">Open ticket ${icon('ext', 'sm')}</a>` : ''}</span>
        </div>
      </div></div>
      <div class="meta">
        <span title="${esc(t.plan?.status ?? '')}">${chip(`plan: ${shortStatus(t.plan?.status) || '—'}`, statusTone(t.plan?.status))}</span>
        <span id="tracker-chip"></span>
        ${serious ? `<a href="${tHref(key, 'checks')}">${chip(`${serious} plan check${serious > 1 ? 's' : ''}`, 'attn', 'warn')}</a>` : ''}
        ${active ? `<a href="${tHref(key, 'sessions')}">${chip(`${active} session active`, 'ok', 'bot')}</a>` : ''}
        ${waiting ? `<a href="${tHref(key, 'sessions')}">${chip(`${waiting} waiting for you`, 'attn', 'bot')}</a>` : ''}
        ${build ? buildChip(build) : ''}
        ${(c => (c ? `<a href="${tHref(key, 'sessions')}">${c}</a>` : ''))(usageChip(t.usage))}
        <span class="muted small">${esc([type, t.plan?.branch].filter(Boolean).join(' · '))}</span>
      </div>
      ${workflowCard(t, key)}
      ${done && !t.release && (isOn(state.ctx.settings, 'measure') || isOn(state.ctx.settings, 'replies'))
        ? btn(t.workflow.releaseEvidence ? 'Undo release confirmation' : 'Confirm release', { act: 'wf-mark', sm: true, attrs: `data-step="release" data-state="${t.workflow.releaseEvidence ? '' : 'done'}"` }) : ''}
      <details id="t-more"><summary>Details<span id="tracker-count"></span></summary>
        <div class="meta">
          ${t.readmeStatus && t.readmeStatus !== t.plan?.status ? `<span title="${esc(t.readmeStatus)}">${chip(`README: ${shortStatus(t.readmeStatus)}`)}</span>` : ''}
          ${base ? chip(`base ${base}`) : ''}<span class="muted mono small">${esc(t.planPath)}</span></div>
        <div id="links" class="chips" aria-label="Linked to this ticket"></div>
        <div id="tracker-details"></div></details>
    </div>
    <div id="brief-changes" style="display:contents"></div>
    <nav class="k-tabs" role="tablist">${[...shown, ...MORE.includes(tab) ? [tab] : []].map(tabLink).join('')}<button type="button" popovertarget="t-tabs" aria-label="More tabs">More</button></nav>
    <div class="k-menu" id="t-tabs" popover>${MORE.map(k => k === tab ? '' : tabLink(k)).join('')}</div>`;

  let body = '';
  if (tab === 'plan') body = planTab(t, key, qs);
  if (tab === 'repos') body = reposTable(t, key);
  if (tab === 'posttask') body = `<div class="k-card toolbar-card">
    <a href="#/settings/presets">Edit task prompt</a><span class="spacer"></span>
    ${done && t.workflow?.steps.some(s => s.id === 'posttask') ? btn(t.result ? 'Run again' : 'Run task', { act: 'session', tone: 'primary', attrs: 'data-preset="posttask"' }) : ''}
    </div><div class="k-card"><div class="muted small mono">${esc(t.resultPath)}</div>
    ${t.result ? `<div class="md">${md(t.result)}</div>` : '<p>The agent will save the result here after the task runs.</p>'}</div>`;
  if (tab === 'release') body = '<div id="release-plan"></div>' + releaseTab(t);
  if (tab === 'tests') body = '<div id="acceptance-evidence"></div>' + testsTab(t);
  if (tab === 'questions') body = questions(qs, t);
  if (tab === 'checks') body = checksList(t.checks);
  if (tab === 'sessions') body = '<div id="runs"></div>' + sessionsList(t.sessions);
  if (tab === 'changes') body = '<div id="review-bundle"></div>' + changesPicker(t, repoIdx) + '<div id="jfail"></div><div id="diff"></div>';
  if (tab === 'history') body = '<div id="hist"></div>';
  if (tab === 'decisions') body = '<div id="dec"></div>';
  if (tab === 'timeline') body = '<div id="tl"></div>';
  const before = document.querySelector(`#ws > :not([hidden]) > .ticket[data-key="${t.key}"]`);
  el.innerHTML = `<div class="k-page wide ticket" data-key="${esc(t.key)}">${head}${body}</div>`;
  for (const id of before ? LATE : []) el.querySelector('#' + id).innerHTML = before.querySelector('#' + id).innerHTML;
  for (const id of ['wf-all', 't-more']) if (before?.querySelector('#' + id)?.open) el.querySelector('#' + id).open = true;
  if (tab === 'plan' && isOn(state.ctx.settings, 'sharingreview')) mountHandover(el, t, state.ctx);
  if (tab === 'plan' && isOn(state.ctx.settings, 'playbooks')) mountPlaybook(el, get);
  if (tab === 'plan' && isOn(state.ctx.settings, 'repodefaults')) mountDefaults(el, t, state.ctx);
  if (tab === 'release') mountRelease(el, t);
  if (tab === 'repos') mountDeployments(el, t);
  if (tab === 'repos' && isOn(state.ctx.settings, 'competition')) mountCompetition(el.querySelector('.ticket'), t);
  if (tab === 'repos' && isOn(state.ctx.settings, 'delegation')) mountDelegation(el.querySelector('.ticket'), t);
  if (tab === 'repos') mountTasks(el.querySelector('.ticket'), t.key);
  if (tab === 'repos') bindReports(el);
  if (tab === 'tests') mountEvidence(el.querySelector('#acceptance-evidence'), t.key);
  if (tab === 'tests' && isOn(state.ctx.settings, 'diffnotes')) mountReplay(el.querySelector('.ticket'));
  if (state.ctx.both) {
    const origin = el.querySelector('#product-origin');
    get('/api/product/source/' + encodeURIComponent(t.key)).then(source => {
      state.current.source = source;
      if (source.id) origin.innerHTML = '<a class="back" href="#/product/idea/' + esc(source.id) + '">Open Product idea</a>';
      el.querySelector('#brief-changes').innerHTML = briefCard(source.changes);
    }).catch(() => {});
  }
  el.querySelector('#repoPick')?.addEventListener('change', e => { location.hash = tHref(key, `changes/${e.target.value}`); });

  if (tab === 'changes') {
    if (isOn(state.ctx.settings, 'diffnotes')) mountBundle(el.querySelector('#review-bundle'), t, state.ctx.settings?.profile);
    const idx = repoIdx ?? t.repos.findIndex(r => r.state.branch);
    if (JENKINS_RED.includes(t.repos[idx]?.remote?.jenkins?.last?.state)) jenkinsFailure(el, key, idx).catch(() => { el.querySelector('#jfail').innerHTML = ''; });
    if (idx >= 0 && t.repos[idx]?.state.branch) await diff(el, key, idx, t);
    else el.querySelector('#diff').innerHTML = emptyCard('No repo has a branch for this ticket yet — nothing to review.');
  }
  if (state.newWork?.key === t.key) {
    const { task } = state.newWork;
    state.newWork.opening = true;
    try { if (task) await sessionDialog(t, task); } finally { state.newWork = null; }
  }
  // Today links here to open what the pipeline waits for; the address goes back to the ticket, so a repaint does not open it again.
  if (location.hash === tHref(key, 'plan/next')) {
    window.history.replaceState(window.history.state, '', tHref(key));
    const [step] = asks(t.pipeline);
    if (step) pipelineStepDialog(t, step.id);
  }
  trackerInfo(el, key, t).catch(() => {});
  linksStrip(el, key).catch(() => {});
  if (tab === 'plan') wikiCard(el, key).catch(() => {});
  if (tab === 'release' || tab === 'tests') wikiPublish(el, key, tab).catch(() => {});
  if (tab === 'sessions') await runsCard(el, key).catch(e => { if (e !== STALE) el.querySelector('#runs').innerHTML = emptyCard(`Could not read the background runs: ${esc(e.message)}`); });
  if (tab === 'history') await history(el, key);
  if (tab === 'decisions') await decisionsTab(el, key);
  if (tab === 'timeline') await timelineTab(el, key);
});

/** Everything linked to the ticket in one row: PRs, CI builds, deploy jobs, the notes that mention it and its wiki pages. */
async function linksStrip(el, key) {
  const l = await get(`/api/links?key=${key}`);
  const box = el.querySelector('#links');
  if (!box || l.error) return;
  const dot = s => (s ? `<i class="dot inline ${DOT[s] ?? ''}" aria-hidden="true"></i> ` : '');
  box.innerHTML = [
    ...l.prs.map(p => ext(p.url, chip(`${p.repo} PR #${p.id} · ${p.state.toLowerCase()}`, '', 'branch'))),
    ...l.builds.map(b => ext(b.url, `${dot(b.state)}${chip(`${b.repo} CI`, '', 'jenkins')}`)),
    ...l.deploys.map(d => ext(d.job, chip(`${d.repo} deploy job`, '', 'jenkins'))),
    ...l.notes.map(n => `<a href="${esc(n.href)}">${chip(`Note: ${n.title}`, '', 'pencil')}</a>`),
    ...l.pages.map(p => ext(p.url, chip(`Wiki: ${p.title}`, '', 'ext'))),
  ].join(' ');
}

const PUBLISHED = { release: 'Release info', tests: 'Test plan' };

/** The publish button of the Release and Test plan tabs, with a link to the page published before. */
async function wikiPublish(el, key, kind) {
  if (!el.querySelector('#wiki-publish')) return;
  const w = await get(`/api/wiki/ticket?key=${key}`);
  const box = el.querySelector('#wiki-publish');
  if (!box || !w.configured) return;
  const page = w.pages.find(p => p.kind === kind);
  box.innerHTML = `${page ? ext(page.url, chip(`on ${w.name}`, '', 'ext')) : ''}${btn(page ? `Update on ${w.name}` : `Publish to ${w.name}`, { act: 'wiki-publish', ic: 'ext', sm: true, attrs: `data-kind="${kind}"` })}`;
}

/** The ticket's wiki pages in the Plan tab; the card is not there when the wiki is turned off. */
async function wikiCard(el, key) {
  state.current.wiki = null;
  if (!el.querySelector('#wiki')) return;
  const w = await get(`/api/wiki/ticket?key=${key}`).catch(e => { if (e === STALE) throw e; return { error: e.message }; });
  const box = el.querySelector('#wiki');
  if (!box) return;
  state.current.wiki = w;
  box.innerHTML = `<div class="k-card-head"><h2>Wiki pages</h2>${w.configured ? btn('Link a page', { act: 'wiki-link', sm: true }) : ''}</div>${
    w.error ? `<p class="attn-text small" role="alert">${esc(w.error)}</p>` : `${w.pages.map(p => `<div class="aside-row"><div class="grow">${ext(p.url, esc(p.title))}${p.kind ? `<div class="muted small">${PUBLISHED[p.kind]} published from HQ</div>` : ''}</div>
      ${btn('Unlink', { act: 'wiki-unlink', sm: true, attrs: `data-id="${esc(p.id)}" aria-label="Unlink ${esc(p.title)}"` })}</div>`).join('')}${
      !w.configured ? '<p class="muted small">No wiki connected: set it up in <a href="#/settings/services">Settings → Services → Wiki</a>.</p>' : w.pages.length ? '' : '<p class="muted small">None linked.</p>'}`}`;
  if (isOn(state.ctx.settings, 'sharingreview') && w.pages?.length) {
    const check = document.createElement('button'), report = document.createElement('p');
    check.className = 'k-btn sm';
    check.textContent = 'Compare first recorded session copy';
    check.onclick = async () => {
      try {
        const rows = await get('/api/wiki/freshness?key=' + key);
        report.textContent = rows.map(r => [r.title, r.state, r.version, r.latest, r.diff].filter(Boolean).join(' · ')).join(' | ');
      } catch { report.textContent = 'Unverified'; }
    };
    box.append(check, report);
  }
}

async function trackerInfo(el, key, t) {
  const g = await get(`/api/tracker/ticket?key=${key}`);
  state.current.tracker = g;
  if (g.local) { el.querySelector('#tracker-chip').innerHTML = chip('Local'); return; }
  if (!g.configured || !el.isConnected) return;
  const c = el.querySelector('#tracker-chip');
  c.innerHTML = g.error ? `<span title="${esc(g.error)}">${chip(`${g.name} unavailable`, 'attn', 'warn')}</span>`
    : `<a href="${esc(g.url)}" target="_blank" rel="noopener" title="Status in ${esc(g.name)}">${chip(`${g.name}: ${g.status}${g.closureReason ? ' (' + g.closureReason.replaceAll('_', ' ') + ')' : ''}`, g.category === 'done' ? 'ok' : 'info')}</a>`;
  if (g.error) { el.querySelector('#tracker-btn').innerHTML = ''; return; }
  if (g.comments) {
    el.querySelector('#tracker-count').textContent = ` · ${g.comments.length} ${g.name} comment${g.comments.length === 1 ? '' : 's'}`;
    el.querySelector('#tracker-details').innerHTML = `<strong>${esc(g.name)} · ${esc(g.summary)}</strong>
      <div class="md">${md(g.description)}</div>
      ${g.comments.map(x => `<hr><strong>${esc(x.by)}</strong> <span class="muted">${ago(x.createdAt)}</span><div class="md">${md(x.text)}</div>`).join('')}`;
  }
  if (!t.issueUrl && !t.plan?.link) el.querySelector('#tracker-open').innerHTML = `<a class="k-btn" href="${esc(g.url)}" target="_blank" rel="noopener">Open in ${esc(g.name)} ${icon('ext', 'sm')}</a>`;
  if (g.writable === false) return;
  const change = g.target ? g.choices[0]?.action : `${g.name} status`;
  el.querySelector('#tracker-btn').innerHTML = (g.target ? btn('Comment', { act: 'tracker-post', ic: 'message', attrs: 'data-kind="comment"' }) : '')
    + (change ? btn(change, { act: 'tracker-status', ic: 'pencil' }) : '');
  el.querySelectorAll('.tracker-only').forEach(x => { x.hidden = false; x.innerHTML = x.innerHTML.replace('to tracker', `to ${esc(g.name)}`); });
  const posted = (kind, label) => g.posted?.[kind] ? `<span class="muted small">${label} posted ${ago(g.posted[kind])}</span>` : '';
  el.querySelector('#rel-posted')?.insertAdjacentHTML('beforeend', posted('release', 'RELEASE INFO'));
  el.querySelector('#tests-posted')?.insertAdjacentHTML('beforeend', posted('tests', 'Results'));
}

/** CI jobs set for the ticket's repos (Settings → Builds → CI jobs per repo): links, and starting the artifact or deploy job. */
function jobsCard(t) {
  const withJobs = t.repos.map((r, i) => ({ r, i })).filter(x => x.r.jobs);
  if (!withJobs.length) return '';
  const link = (url, label) => url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${label} ${icon('ext', 'sm')}</a>` : '<span class="muted">—</span>';
  const rows = withJobs.map(({ r, i }) => `<tr><td><b>${esc(r.name)}</b></td>
    <td>${link(r.jobs.ci, 'CI')}</td>
    <td>${r.jobs.ciBuildsArtifact ? '<span class="muted">by CI</span>' : link(r.jobs.artifact, 'Artifact')}
      ${t.jenkins && r.jobs.artifact ? btn('Build artifact', { act: 'jenkins-run', ic: 'jenkins', sm: true, attrs: `data-repo="${i}" data-kind="artifact"` }) : ''}</td>
    <td>${link(r.jobs.deploy, 'Deploy')}${t.jenkins && r.jobs.deploy ? btn('Deploy', { act: 'jenkins-run', ic: 'jenkins', sm: true, attrs: `data-repo="${i}" data-kind="deploy"` }) : ''}</td></tr>`).join('');
  return `<div class="k-card flush" style="margin-top:16px"><div class="k-card-head" style="padding:14px 18px 0"><h2>CI jobs</h2>${withJobs.some(x => x.r.jobs.environment || x.r.jobs.environments?.length) ? '<button class="k-btn" type="button" id="deployment-read">Check deployments</button><div id="deployment-results"></div>' : ''}
    <span class="k-meta">set per repo in <a href="#/settings/builds">Settings → Builds</a>${t.jenkins ? '' : ' · configure CI access to start jobs'}</span></div>
    <div class="k-table-box"><table class="k-table"><thead><tr><th>Repo</th><th>CI</th><th>Artifact</th><th>Deploy</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

const shortStatus = s => String(s ?? '').split(/\s+[—–-]\s+/)[0].trim();
const statusTone = s => ({ done: 'ok', pr: 'info', blocked: 'danger', 'in progress': 'olive' })[String(s ?? '').toLowerCase().split(/\s+[—–-]\s+/)[0].trim()] ?? '';

function planTab(t, key, qs) {
  const open = qs.filter(q => q.open);
  const aside = `<aside class="t-aside">
    <section class="k-card"><div class="k-card-head"><h2>Repos</h2><a class="k-meta" href="${tHref(key, 'repos')}">Details</a></div>
      ${t.repos.map(r => `<div class="aside-row"><div><b>${esc(r.name)}</b><div class="muted small">${esc(r.state.branch ?? 'no branch yet')}</div></div>
        <div>${stageLabel(r.state.stage)}${stepper(r.state.stage)}</div></div>`).join('') || '<p class="muted small">No repos in the plan.</p>'}</section>
    <section class="k-card"><div class="k-card-head"><h2>Open questions</h2><span class="k-meta">${open.length}</span></div>
      ${open.map(q => `<div class="aside-q">${q.who ? `<div class="muted small">Ask: <b>${esc(q.who)}</b></div>` : ''}<div class="small">${inlineMd(withoutWho(q))}</div>${answerButton(q)}</div>`).join('')
        || '<p class="muted small">None open.</p>'}</section>
    <button type="button" class="k-btn sm" data-jump="t-below">More below the plan</button>
  </aside>`;
  const below = `<div class="t-below" id="t-below">
    ${criteriaCard(t.criteria, t.done, isOn(state.ctx.settings, 'boundary'))}
    ${measureCard(t.measure)}
    ${replyCard(t.replies)}
    ${waitCard(t.waits)}
    ${isOn(state.ctx.settings, 'wiki') ? '<section class="k-card" id="wiki"><div class="k-card-head"><h2>Wiki pages</h2></div></section>' : ''}
    <section class="k-card"><div class="k-card-head"><h2>Sessions</h2><a class="k-meta" href="${tHref(key, 'sessions')}">All</a></div>
      ${t.sessions.slice(0, 4).map(s => `<div class="aside-row"><div class="grow"><b>${agentName(s)} · ${esc(sessionTitle(s))}</b><div class="muted small">${ago(s.lastAt)}</div></div>${sessionChip(s)}</div>`).join('')
        || `<p class="muted small">None yet.</p>`}</section>
  </div>`;
  return `<div class="t-plan"><div class="k-card">${t.md ? `<div class="md">${md(t.md)}</div>` : '<div class="k-empty">No plan file for this ticket.</div>'}</div>${aside}</div>${below}`;
}

function testsTab(t) {
  if (!t.testPlan) return emptyCard(`No test plan yet for ${esc(t.key)}.<br>
    <div style="margin-top:12px">${btn('Write and run test plan', { act: 'session', ic: 'check', tone: 'amber', attrs: 'data-preset="testplan"' })}</div>
    <div class="muted small" style="margin-top:8px">After implementation an agent writes <code>${esc(t.testPlanPath)}</code> from
      <code>templates/test-plan.md</code>, runs every case it can before merge and records the results.</div>`);
  const n = mark => (t.testPlan.match(new RegExp(`\\|\\s*${mark}\\s*\\|`, 'gu')) ?? []).length;
  return `<div class="k-card toolbar-card"><span class="muted mono small">${esc(t.testPlanPath)}</span><span class="spacer"></span>
      ${chip(`${n('✅')} pass`, 'ok', 'check')}${n('❌') ? chip(`${n('❌')} fail`, 'danger', 'warn') : ''}${n('⏳') ? chip(`${n('⏳')} not run`, 'attn') : ''}
      <span id="tests-posted"></span><span class="tracker-only" hidden>${btn('Post results to tracker', { act: 'tracker-post', ic: 'message', sm: true, attrs: 'data-kind="tests"' })}</span>
      <span id="wiki-publish" style="display:contents"></span>
      ${btn('Continue in session', { act: 'session', ic: 'bot', sm: true, attrs: 'data-preset="testplan"' })}</div>
    <div class="k-card"><div class="md">${md(t.testPlan)}</div></div>`;
}

function releaseTab(t) {
  if (!t.release) return emptyCard('No archived release notes.');
  const block = /RELEASE INFO:[^\n]*\n(?:[ \t]*-[^\n]*\n?)+/.exec(t.release)?.[0].trim();
  return `<div class="k-card toolbar-card"><span class="muted mono small">${esc(t.releasePath)}</span><span class="spacer"></span>
      <span id="rel-posted"></span>
      ${block ? `<button type="button" class="k-btn sm" data-copy="${esc(block)}">${icon('copy', 'sm')}<span>Copy RELEASE INFO block</span></button>
        <span class="tracker-only" hidden>${btn('Post to tracker', { act: 'tracker-post', ic: 'message', tone: 'primary', sm: true, attrs: 'data-kind="release"' })}</span>` : chip('no RELEASE INFO block found', 'attn', 'warn')}
      <span id="wiki-publish" style="display:contents"></span></div>
    <div class="k-card"><div class="md">${md(t.release)}</div></div>`;
}

function reposTable(t, key) {
  const rows = t.repos.map((r, i) => {
    const s = r.state, prs = r.remote?.status?.prs, openPr = prs?.find(p => p.state === 'OPEN');
    const folder = r.path?.split(/[\\/]/).filter(Boolean).pop() ?? '';
    const flags = [
      !r.planned && chip('not in plan', 'attn', 'warn'),
      s.dirty && chip(`${s.dirty} uncommitted`, 'attn', 'pencil'),
      s.unpushed && chip(`${s.unpushed} unpushed`, 'attn'),
      s.error && chip(s.error, 'danger', 'warn'),
      ...(r.conflicts ?? []).map(c => `<span title="${esc(`${c.branch} conflicts in:\n${c.files.join('\n')}`)}">${chip(`conflicts with ${c.key} (${c.files.length} file${c.files.length > 1 ? 's' : ''})`, 'danger', 'warn')}</span>`),
    ].filter(Boolean).join('');
    return `<tr class="${r.note ? 'has-note' : ''}">
      <td><b>${esc(r.name)}</b><div class="muted mono xs">${esc(r.path)}</div>${flags ? `<div class="chips">${flags}</div>` : ''}<div class="task-controls" data-task-repo="${i}"></div></td>
      <td>${stageLabel(s.stage)}${stepper(s.stage)}</td>
      <td class="mono">${s.branch ? `${esc(s.branch)}<div class="muted xs">${[s.hasLocal && 'local', s.hasRemote && 'origin'].filter(Boolean).join(' + ')}</div>` : '<span class="muted">—</span>'}
        ${s.others?.length ? `<div class="muted xs">also: ${esc(s.others.join(', '))}</div>` : ''}</td>
      <td style="min-width:200px">${remoteCell(r, t)}${t.insights && openPr ? reportsButton(folder, openPr.id) : ''}</td>
      <td class="num">${esc(s.baseRef ?? '—')}${s.ahead != null ? `<div><span class="add" title="commits ahead">+${s.ahead}</span> <span class="del" title="commits behind">−${s.behind}</span></div>` : ''}</td>
      <td class="mono xs" style="max-width:240px;word-break:break-all">${s.worktree ? `${icon('folder', 'sm')} ${esc(s.worktree)}` : '<span class="muted">—</span>'}</td>
      <td style="max-width:280px">${s.lastCommit ? `${esc(s.lastCommit.subject)}<div class="muted small">${ago(s.lastCommit.date)}</div>` : '<span class="muted">—</span>'}</td>
      <td class="acts">${s.branch ? `<a href="${tHref(key, `changes/${i}`)}">Changes</a>` : ''}
        ${openPr ? `<a href="#/sprint/prs/${encodeURIComponent(folder)}/${openPr.id}/changes">PR comments</a>` : ''}
        ${prs && s.ahead && s.stage !== 'merged' && !openPr ? btn('Create PR', { act: 'pr-create', ic: 'branch', sm: true, attrs: `data-repo="${i}"` }) : ''}
        ${openPr ? btn('Merge PR', { act: 'pr-merge', ic: 'branch', sm: true, attrs: `data-repo="${esc(folder)}" data-id="${openPr.id}"` }) : ''}
        ${r.path && !s.worktree && s.stage !== 'error' && s.stage !== 'merged' ? btn('Create worktree', { act: 'worktree', ic: 'folder', sm: true, attrs: `data-repo="${i}"` }) : ''}
        ${s.stage === 'merged' && s.worktree ? btn('Clean up', { act: 'cleanup', ic: 'folder', sm: true, attrs: `data-repo="${i}"` }) : ''}</td>
    </tr>
    ${r.note ? `<tr class="note"><td colspan="8">${inlineMd(r.note)}</td></tr>` : ''}`;
  }).join('');
  const merged = t.repos.filter(r => r.state.stage === 'merged' && r.state.worktree).length;
  return `${merged > 1 ? `<div class="k-card toolbar-card"><span>${merged} repos are merged and still have a worktree.</span><span class="spacer"></span>
      ${btn(`Clean up merged worktrees (${merged})`, { act: 'cleanup', ic: 'folder', sm: true })}</div>` : ''}
    <div class="k-card flush"><div class="k-table-box"><table class="k-table">
    <thead><tr><th>Repo</th><th>Stage</th><th>Branch</th><th>Code host · CI</th><th>Base · ahead/behind</th><th>Worktree</th><th>Last commit</th><th><span class="sr-only">Actions</span></th></tr></thead>
    <tbody>${rows || '<tr><td colspan="8"><div class="k-empty">No repos for this ticket yet.</div></td></tr>'}</tbody></table></div></div>
    <div class="task-logs"></div>
    ${jobsCard(t)}`;
}

export function answerButton(q) {
  if (!q.open) return '';
  const id = `${q.key}#${q.index}`;
  state.current.questions.set(id, q);
  return btn(q.review ? 'Review answer' : 'Answer', { act: 'answer', ic: 'pencil', sm: true, attrs: `data-qid="${esc(id)}"` });
}

/** Where an answer is typed next to its question; Enter opens the save dialog with it (live.js). What is typed stays through repaints. */
export const answerBox = q => (q.open ? `<label class="answer"><span class="sr-only">Answer: ${esc(q.text)}</span>
  <textarea class="k-input" rows="1" maxlength="4000" data-typed="${esc(draftId(q))}" placeholder="${q.review ? 'Type a new answer' : 'Type the answer'}, Enter to review and save">${esc(state.answers.get(draftId(q)) ?? '')}</textarea></label>` : '');

export const questionChip = q => (q.review ? chip('review answer', 'attn', 'warn') : q.open ? chip('open', 'attn', 'help') : chip('answered', '', 'check'));

function questions(qs, t) {
  const ask = t.plan?.scope ? btn('Ask a question', { act: 'ask', ic: 'help', sm: true }) : '';
  if (!qs.length) return emptyCard(`No questions in the plan.${ask && `<div style="margin-top:12px">${ask}</div>`}`);
  const item = q => `<div class="q ${q.open ? '' : 'done'}">
    <span class="st">${questionChip(q)}</span>
    <div class="txt">${q.who ? `<div class="muted small">Ask: <b>${esc(q.who)}</b></div>` : ''}${inlineMd(withoutWho(q))}${answerBox(q)}</div>
    ${answerButton(q)}</div>`;
  const open = qs.filter(q => q.open), done = qs.filter(q => !q.open);
  return `<div class="k-card">${ask && `<div class="k-card-head"><h2>Questions</h2>${ask}</div>`}
    ${open.length ? `<div class="group-h">Open · ${open.length}</div>${open.map(item).join('')}` : ''}
    ${done.length ? `<div class="group-h">Answered · ${done.length}</div>${done.map(item).join('')}` : ''}</div>`;
}

function checksList(checks) {
  if (!checks.length) return emptyCard(`${icon('check')} Plan and repos agree — nothing to check.`);
  const order = { error: 0, warn: 1, info: 2 };
  return `<div class="k-card">${[...checks].sort((a, b) => order[a.level] - order[b.level]).map(c => `<div class="q">
    <span class="st">${levelChip(c)}</span>
    <div class="txt">${c.repo ? `<div class="muted small">${esc(c.repo)}</div>` : ''}${inlineMd(c.text)}</div>
    ${c.fix?.status ? btn(`Set status to “${c.fix.status}”`, { act: 'status', sm: true, attrs: `data-status="${esc(c.fix.status)}"` }) : ''}</div>`).join('')}</div>`;
}

/** The headless runs of the ticket, above its sessions; nothing when there are none. */
async function runsCard(el, key) {
  const { runs } = await get(`/api/runs?key=${key}`);
  state.current.runs = runs;
  const spent = runs.reduce((sum, r) => sum + (r.costUsd ?? r.runUsd ?? 0), 0);
  el.querySelector('#runs').innerHTML = runs.length ? `<div class="k-card"><h2>Background runs · $${spent.toFixed(2)} spent</h2>${runs.map(r => runRow(r)).join('')}</div>` : '';
}

function sessionsList(sessions) {
  if (!sessions.length) return emptyCard(`No session linked to this ticket yet.<br>
    <span class="small">Sessions link by title, git branch, working folder, or files they touch outside the HQ folder.</span>`);
  const WHY = { title: 'title names the ticket', prompt: 'first prompt starts with the ticket key', branch: 'runs on the ticket branch',
    folder: 'runs in a ticket folder', edits: 'works in a ticket worktree' };
  return sessions.map(s => {
    const resume = copyResume(s);
    const other = agentIds.find(id => id !== s.agent && isOn(state.ctx.settings, id));
    return `<article class="k-card session">
      <h2>${agentName(s)} · ${esc(sessionTitle(s))}</h2>
      <div class="meta">${sessionChip(s)}${chip(WHY[s.why] ?? s.why)}${s.gitBranch ? chip(s.gitBranch, '', 'branch') : ''}${s.entrypoint ? chip(s.entrypoint) : ''}${tokChip(s.tokens)}</div>
      <div class="muted small" style="margin-top:8px">Started ${ago(s.startedAt)} · last activity ${ago(s.lastAt)} · <span class="mono">${esc(s.cwd ?? '')}</span></div>
      ${s.lastBuild ? `<div class="sblock"><div class="lbl">Last build</div>${buildChip(s.lastBuild)}
        ${buildCmd(s.lastBuild) ? `<code class="mono muted" title="${esc(s.lastBuild.command)}">${esc(buildCmd(s.lastBuild))}</code>` : ''}</div>` : ''}
      ${s.lastPrompt ? `<div class="sblock"><div class="lbl">Last prompt</div><div class="quote">${esc(s.lastPrompt)}</div></div>` : ''}
      ${s.lastText ? `<div class="sblock"><div class="lbl">Last reply</div><div class="md quote">${md(s.lastText)}</div></div>` : ''}
      ${s.files.length ? `<details class="sblock"><summary>${s.files.length} file(s) / folder(s) touched</summary>
        <ul class="mono files-list">${s.files.map(f => `<li>${esc(f)}</li>`).join('')}</ul></details>` : ''}
      <div class="sblock resume">
        ${canResume(s) ? btn(resumeLabel(s), { act: 'resume', ic: 'bot', sm: true, tone: needsYou(s) ? 'amber' : '', attrs: `data-id="${esc(s.id)}"` }) : ''}
        ${canResume(s) && (s.agent !== 'codex' || s.native) ? `<button type="button" class="k-btn sm" data-copy="${esc(resume)}">${icon('copy', 'sm')}<span>Copy resume command</span></button>` : ''}
        ${['failed', 'unknown'].includes(s.state) && state.launchDrafts.has(s.id) ? btn('Edit and retry', { act: 'retry-session', sm: true, attrs: `data-id="${esc(s.id)}"` }) : ''}
        ${other ? btn('Hand off…', { act: 'handoff', ic: 'bot', sm: true, attrs: `data-id="${esc(s.id)}"` }) : ''}
      </div>
    </article>`;
  }).join('');
}

function changesPicker(t, repoIdx) {
  const opts = t.repos.map((r, i) => (r.state.branch
    ? `<option value="${i}" ${i === repoIdx ? 'selected' : ''}>${esc(r.name)} — ${esc(r.state.stage)}</option>` : '')).join('');
  const shown = t.repos[repoIdx ?? t.repos.findIndex(r => r.state.branch)];
  return opts ? `<div class="k-card toolbar-card"><label for="repoPick"><b>Repo</b></label>
    <select id="repoPick" class="k-select">${opts}</select><span class="spacer"></span>${shown ? remoteInline(shown, t) : ''}
    ${['commits', 'pushed'].includes(shown?.state.stage) || shown?.state.dirty ? btn('Review · Agent', { act: 'run-branch', ic: 'search', sm: true, attrs: `data-kind="review" data-repo="${t.repos.indexOf(shown)}" title="An agent reads the branch in the background and lists what it finds"` }) : ''}
    ${['commits', 'pushed'].includes(shown?.state.stage) ? btn('PR description · Agent', { act: 'run-branch', ic: 'pencil', sm: true, attrs: `data-kind="describe" data-repo="${t.repos.indexOf(shown)}" title="An agent writes the title and description in the background"` }) : ''}</div>` : '';
}

async function jenkinsFailure(el, key, idx) {
  const box = el.querySelector('#jfail');
  box.innerHTML = skel(2);
  const { last, failure: f } = await get(`/api/jenkins?key=${key}&repo=${idx}`);
  if (!f) { box.innerHTML = ''; return; }
  const what = [f.stages.length && `stage “${f.stages.join(', ')}”`, f.failCount && `${f.failCount} failing test${f.failCount > 1 ? 's' : ''}`].filter(Boolean).join(' · ');
  box.innerHTML = `<div class="k-card jfail">
    <h3 class="sec" style="margin-top:0"><i class="dot danger" aria-hidden="true"></i>${icon('jenkins')} ${esc(last.name ?? 'CI')} #${last.number} ${esc(WORD[last.state] ?? last.state)} ${ago(last.at)}${what ? ` — ${esc(what)}` : ''}</h3>
    ${f.tests.length ? `<div class="lbl">Failing tests</div><ul class="mono files-list">${f.tests.map(x =>
      `<li><b>${esc(x.name)}</b>${x.error ? `<div class="muted">${esc(x.error)}</div>` : ''}</li>`).join('')}</ul>` : ''}
    ${f.errors.length ? `<div class="lbl" style="margin-top:12px">${last.workflow ? 'Failed steps' : 'Error lines in the log'}</div><pre class="cmd mono jlog">${esc(f.errors.join('\n'))}</pre>` : ''}
    <details ${f.tail ? '' : 'hidden'} style="margin-top:10px" ${f.errors.length || f.tests.length ? '' : 'open'}><summary>Last ${f.tail.split('\n').length} log lines</summary><pre class="cmd mono jlog">${esc(f.tail)}</pre></details>
    <div class="t-actions" style="margin-top:12px"><a class="k-btn sm" href="${esc(last.url)}" target="_blank" rel="noopener">Open build ${icon('ext', 'sm')}</a>
      ${btn('Fix in session', { act: 'session', ic: 'bot', sm: true, tone: 'amber', attrs: 'data-preset="fixbuild"' })}
      ${btn('Triage · Agent', { act: 'triage', ic: 'search', sm: true, attrs: `data-repo="${idx}" title="An agent reads the code in the background and says why the build failed"` })}</div>
  </div>`;
}

async function diff(el, key, idx, ticket) {
  const box = el.querySelector('#diff');
  box.innerHTML = skel(2);
  const review = isOn(state.ctx.settings, 'diffnotes');
  const d = await get(`/api/diff?key=${key}&repo=${idx}${review ? '&contracts=1' : ''}`);
  const annotate = !!d.anchor && review;
  const part = (label, p) => {
    if (!p) return '';
    if (!p.files.length && !p.untracked?.length)
      return `<h3 class="sec">${icon('branch')} Committed vs ${esc(d.state.baseRef)}</h3>${emptyCard('No commits on this branch yet.')}`;
    const files = p.files.map((f, i) => `<button type="button" data-jump="f-${label}-${i}">
      <span class="add">+${esc(f.add)}</span> <span class="del">−${esc(f.del)}</span> ${esc(f.file)}</button>`).join('');
    const untracked = p.untracked?.length ? `<div class="chips" style="margin-bottom:10px">${p.untracked.map(u => chip(`untracked: ${u}`, 'attn')).join('')}</div>` : '';
    const log = p.log?.length ? `<details class="k-card"><summary>${p.log.length} commit(s)</summary><pre class="mono">${esc(p.log.join('\n'))}</pre></details>` : '';
    return `<h3 class="sec">${label === 'c' ? `${icon('branch')} Committed vs ${esc(d.state.baseRef)}` : `${icon('pencil')} Uncommitted in worktree`}</h3>${log}${untracked}
      <div class="diffwrap"><nav class="k-card files" aria-label="Changed files">${files || '<div class="muted" style="padding:6px">no tracked changes</div>'}</nav>
      <div class="k-card flush patch">${renderPatch(p.patch, label, p.files, annotate)}</div></div>`;
  };
  box.innerHTML = (part('w', d.working) + part('c', d.committed)) || emptyCard('No changes against the base branch.');
  if (annotate) {
    for (const [label, part] of [['w', d.working], ['c', d.committed]]) {
      const nav = box.querySelector(`[data-jump="f-${label}-0"]`)?.closest('nav');
      if (nav) groupFiles(nav, part.files);
    }
    mountDiffNotes(box, d, (prompt, diffAnchor) => sessionDialog(ticket, 'implement', '', null, { prompt, diffAnchor }), idx);
    mountContracts(box, d.contracts);
    if (isOn(state.ctx.settings, 'taskhistory')) {
      const { repos } = await get('/api/tasks?key=' + key);
      if (box.isConnected) selectionPanel(box, d, repos[idx]?.receipts ?? []);
      if (box.isConnected && isOn(state.ctx.settings, 'findings'))
        mountScout(box, repos[idx]?.receipts ?? [], d, ticket.repos[idx].name, ticket.key);
    }
  }
}

async function decisionsTab(el, key) {
  const box = el.querySelector('#dec');
  box.innerHTML = skel(2);
  const { repos } = await get(`/api/decisions?key=${key}`);
  state.current.decisions = repos;
  const writable = repos.some(r => r.writable);
  const actions = `<div class="chips" style="margin-bottom:12px">${writable ? btn('Add decision', { act: 'decision', ic: 'pencil', tone: 'primary', sm: true })
    + btn('Add learned note', { act: 'decision', ic: 'pencil', sm: true, attrs: 'data-learned="1"' }) : ''}${btn('Learned notes to CLAUDE.md', { act: 'learned', ic: 'copy', sm: true })}</div>
    ${writable ? '' : `<p class="muted">Decisions are kept in the repo they affect, next to the change. Create the ticket's worktree on the <a href="${tHref(key, 'repos')}">Repos</a> tab to add one.</p>`}`;
  const entry = e => `<div class="q"><span class="st">${e.learned ? chip('learned', 'ok', 'check') : chip('decision', '', 'pencil')}</span>
    <div class="txt"><div class="muted small">${esc(e.date)}</div><b>${esc(e.decision)}</b>
    ${e.matches ? '<div>' + esc([e.id && '[' + e.id + ']', e.owner, e.revisit, e.due && 'Review due', e.replaces && 'Replaces ' + e.replaces].filter(Boolean).join(' · ')) +
      e.matches.map(m => '<div>' + (m.confirmed ? 'Reference: ' : 'Possible text match: ') + esc(m.path) + '</div>').join('') + '</div>' : ''}
    ${e.why ? `<div><span class="muted">Why:</span> ${esc(e.why)}</div>` : ''}${e.alternatives ? `<div><span class="muted">Alternatives:</span> ${esc(e.alternatives)}</div>` : ''}</div></div>`;
  const cards = repos.filter(r => r.entries.length).map(r => `<div class="k-card"><div class="group-h">${esc(r.repo)}</div><div class="muted mono small">${esc(r.file)}</div>${r.entries.map(entry).join('')}</div>`).join('');
  const audit = isOn(state.ctx.settings, 'decisionaudit') ? repos.flatMap(r => ruleConflicts(r.entries).map(([note, later]) =>
    '<p class="k-card">' + esc(r.repo + ' · ' + r.file + ' · ' + note.date + ' · ' + note.decision) +
    '<br>Review possible conflict with ' + esc(later.date + ' · ' + later.decision) + '</p>')).join('') : '';
  box.innerHTML = actions + audit + (cards || emptyCard('No decisions or learned notes for this ticket yet.'));
}

async function history(el, key) {
  const box = el.querySelector('#hist');
  box.innerHTML = skel(2);
  const h = await get(`/api/history?key=${key}`);
  const working = h.untracked
    ? `<div class="k-card">${chip('plan file not committed yet', 'attn', 'warn')} <span class="muted">— commit the HQ folder to start its history.</span></div>`
    : h.working ? `<h3 class="sec">${icon('pencil')} Uncommitted changes to the plan</h3><div class="k-card flush patch">${renderPatch(h.working, 'hw', [])}</div>` : '';
  const commits = h.commits.map((c, i) => `<details class="k-card commit" ${i === 0 && !h.working ? 'open' : ''}>
    <summary><span class="mono">${esc(c.hash)}</span> ${esc(c.subject)} <span class="muted" style="font-weight:400">· ${ago(c.date)}</span></summary>
    <div class="patch" style="margin-top:10px">${renderPatch(c.patch, `h${i}`, [])}</div></details>`).join('');
  box.innerHTML = `<p class="muted mono small">${icon('history', 'sm')} ${esc(h.planPath)} · ${h.commits.length} commit(s)</p>${working}${commits}`;
}

const TL_KINDS = { all: 'All', code: 'Commits & pushes', prs: 'PRs & reviews', builds: 'Builds', sessions: 'Sessions', plan: 'Plan & status', hq: 'Done in HQ' };
const TL_GROUP = { commit: 'code', push: 'code', pr: 'prs', review: 'prs', jenkins: 'builds', build: 'builds', session: 'sessions', plan: 'plan', status: 'plan', hq: 'hq' };
const TL_ICON = { commit: 'branch', push: 'branch', pr: 'branch', review: 'message', jenkins: 'jenkins', build: 'check', session: 'bot', plan: 'pencil', status: 'pencil', hq: 'pencil' };
const tlSeen = {};
let tlKind = 'all';

async function timelineTab(el, key) {
  const box = el.querySelector('#tl');
  box.innerHTML = skel(4);
  const { events } = await get(`/api/timeline?key=${key}`);
  if (!(key in tlSeen)) {
    tlSeen[key] = localStorage.getItem(`hq-seen-${key}`);
    localStorage.setItem(`hq-seen-${key}`, new Date().toISOString());
  }
  const last = tlSeen[key];
  const paint = () => {
    const shown = events.filter(e => tlKind === 'all' || TL_GROUP[e.kind] === tlKind);
    const fresh = last ? events.filter(e => e.at > last).length : 0;
    let day = '';
    const rows = shown.map(e => {
      const d = new Date(e.at).toLocaleDateString('sv-SE');
      const dayHead = d !== day ? `<tr><th colspan="4" class="tl-day">${esc(new Date(e.at).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }))}</th></tr>` : '';
      day = d;
      const text = e.url ? ext(e.url, esc(e.text)) : esc(e.text);
      return `${dayHead}<tr>
        <td class="mono" style="white-space:nowrap">${time(Date.parse(e.at))}${last && e.at > last ? ` ${chip('new', 'attn')}` : ''}</td>
        <td style="white-space:nowrap">${e.state ? `<i class="dot inline ${DOT[e.state] ?? ''}" aria-hidden="true"></i> ` : ''}${chip(e.kind === 'session' ? 'Session' : e.kind, '', TL_ICON[e.kind])}</td>
        <td>${text}${e.ref ? ` <span class="muted mono xs">${esc(e.ref)}</span>` : ''}${e.tokens ? ` <span class="muted xs">${fmtTok(e.tokens)} tokens</span>` : ''}
          ${e.detail ? `<div class="muted small">${esc(e.detail)}</div>` : ''}</td>
        <td class="muted" style="white-space:nowrap">${esc(e.repo ?? '')}</td></tr>`;
    }).join('');
    box.innerHTML = `<div class="k-card flush">
      <div class="toolbar">${seg('tlkind', TL_KINDS, tlKind)}<span class="spacer"></span>
        <span class="muted small">${last ? `${fresh} new since you last looked (${ago(last)})` : 'First visit: nothing marked new'}</span></div>
      <div class="k-table-box"><table class="k-table"><tbody>${rows || '<tr><td><div class="k-empty">Nothing here yet.</div></td></tr>'}</tbody></table></div></div>
      <p class="muted small">Plan edits from the HQ git log · commits on the ticket branches not yet in base · pushes from this clone's reflog ·
        PR events and CI runs (with tokens) · Sessions linked to the ticket · from the event log:
        sessions that waited for you, local builds, tracker status and what you did in HQ.</p>`;
    box.querySelectorAll('[data-seg]').forEach(b => b.onclick = () => { tlKind = b.dataset.v; paint(); });
  };
  paint();
}
