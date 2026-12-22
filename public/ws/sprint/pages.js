import {
  state, esc, chip, icon, btn, md, inlineMd, ago, time, get, post, page, tLink, searchBox, pageHead, emptyCard,
  sessionTitle, agentName, fmtTok, usageOf, pkey, kanban, linkedFilter, helpTip, withoutWho, answerButton, STALE,
} from './core.js';
import { PHASE, budgetBar, dayBars, flowBars, stage } from './charts.js';
import { mountOverview } from './deployments.js';
import { mountDrafts } from './release-drafts.js';
import { mountReleaseErrors } from './incidents.js';
import { mountFlags } from './release-flags.js';
import { mountReleaseEvidence } from './release-evidence.js';
import { isOn } from '../../shell/features.js';
import { answerBox, questionChip } from './ticket.js';
import { holdFocus, pollTable } from '../../ui/kit.js';

const copyBtn = (text, label, tone = '') => `<button type="button" class="k-btn sm ${tone}" data-copy="${esc(text)}">${icon('copy', 'sm')}<span>${esc(label)}</span></button>`;
const note = html => `<p class="muted small">${html}</p>`;

export const questionsPage = page('questions', async el => {
  const groups = await get('/api/questions');
  const ranking = groups.some(g => g.questions.some(q => q.unblocks));
  const paint = () => {
    const shown = groups.map(g => ({ ...g, qs: g.questions.filter(q => state.filters.answered || q.open) })).filter(g => g.qs.length);
    const open = groups.reduce((a, g) => a + g.questions.filter(q => q.open).length, 0);
    el.querySelector('#qbody').innerHTML = (ranking ? unblockCard(groups) : '') + shown.map(g => `<section class="k-card">
      <h2 class="person">${esc(g.person)} ${chip(`${g.qs.filter(q => q.open).length} open`)}
        ${/^\p{Lu}/u.test(g.person) && g.person !== 'Unassigned' && g.questions.some(q => q.open)
          ? `<span title="All open questions for ${esc(g.person)} as one message, ready to paste">${copyBtn(personMessage(g), 'Copy as message')}</span>` : ''}</h2>
      ${g.qs.map(q => `<div class="q ${q.open ? '' : 'done'}">
        <span class="st">${questionChip(q)}</span>
        <div class="txt"><div class="small">${tLink(q.key)} <span class="muted">${esc(q.title)}</span></div>${inlineMd(g.person === 'Unassigned' ? q.text : withoutWho(q))}${answerBox(q)}</div>
        ${answerButton(q)}</div>`).join('')}
    </section>`).join('') || emptyCard('No open questions in this sprint.');
    el.querySelector('#qcount').textContent = `${open} open across ${groups.filter(g => g.questions.some(q => q.open)).length} people`;
  };
  el.innerHTML = `<div class="k-page">
    ${pageHead('Open questions', '<span id="qcount"></span>')}
    <div class="k-card toolbar-card"><label class="check"><input id="answered" type="checkbox" ${state.filters.answered ? 'checked' : ''}> Show answered</label>
      <span class="muted small">Grouped by who to ask ${helpTip('tip-questions', `The name comes from the question in the plan: <code>Who to ask: Ada</code>, <code>@Ada</code>, or <code>— Ada</code> at its end.${
        ranking ? '<br><b>Answer first</b> ranks by the tickets each answer frees. Name a blocker at the top of a plan: <code>- **Blocked by:** KEY</code>' : ''}`, 'how questions are grouped')}</span></div>
    <div id="qbody" class="stack"></div></div>`;
  el.querySelector('#answered').onchange = e => { state.filters.answered = e.target.checked; paint(); };
  paint();
});

function unblockCard(groups) {
  const ranked = groups.flatMap(g => g.questions).filter(q => q.open && (q.unblocks.length || q.cycles.length))
    .sort((a, b) => b.unblocks.length - a.unblocks.length);
  if (!ranked.length) return '';
  return `<section class="k-card"><h2>Answer first</h2>
    ${ranked.map(q => `<div class="q">
      <span class="st">${chip(`frees ${q.unblocks.length}`, q.unblocks.length ? 'attn' : '')}</span>
      <div class="txt"><div class="small">${tLink(q.key)} <span class="muted">${esc(q.title)}</span></div>${inlineMd(q.text)}
        <div class="small muted">${q.unblocks.length ? `Unblocks ${q.unblocks.map(tLink).join(', ')}` : ''}
          ${q.cycles.map(c => chip(`cycle: ${c.join(' → ')}`, 'danger', 'warn')).join(' ')}</div></div>
      ${answerButton(q)}</div>`).join('')}</section>`;
}

function personMessage(g) {
  const open = g.questions.filter(q => q.open);
  const plain = q => withoutWho(q).replace(/\*\*|__|`/g, '');
  const keys = [...new Set(open.map(q => q.key))];
  return [
    `Hi ${g.person.split(/\s+/)[0]},`, '',
    `I have ${open.length} open question${open.length > 1 ? 's' : ''} for you from sprint ${state.n}:`, '',
    ...keys.flatMap(k => [`${k} — ${open.find(q => q.key === k).title}`, ...open.filter(q => q.key === k).map(q => `- ${plain(q)}`), '']),
    'Thanks!',
  ].join('\n');
}

let standupSince = '';
export const standupPage = page('standup', async el => {
  const s = await get(`/api/standup?since=${standupSince}`);
  el.innerHTML = `<div class="k-page">
    ${pageHead('Standup report', 'plans, ticket branches and agent sessions since the date')}
    <div class="k-card toolbar-card">
      <label class="k-row small">Since <input id="since" type="date" class="k-input" value="${esc(s.since)}"></label>
      <span class="spacer"></span>${copyBtn(s.markdown, 'Copy as Markdown', 'primary')}
    </div>
    <div class="k-card"><div class="md">${md(s.markdown)}</div></div>
    ${note('Commits count only on ticket branches not yet in the base branch, as of the last fetch. Status changes compare the plan\'s last commit before the date with the plan now.')}</div>`;
  el.querySelector('#since').onchange = e => { standupSince = e.target.value; standupPage(el); };
});

export const reviewPage = page('review', async el => {
  el.innerHTML = `<div class="k-page"><p class="muted" role="status">Collecting PRs, CI runs and commits for every ticket…</p></div>`;
  const r = await get('/api/review');
  el.innerHTML = `<div class="k-page">
    ${r.kanban ? pageHead('Delivered', `tickets done in the last ${r.days} days, with how long each took`) : pageHead('Sprint review', 'release notes for done tickets, then every ticket by status')}
    <div class="k-card toolbar-card"><span class="muted small">${r.kanban ? 'Goal from each plan · done and started from the status changes HQ logged' : 'Goal from each plan · PRs and CI runs · commits from the ticket branches'}</span>
      <span class="spacer"></span>${copyBtn(r.markdown, 'Copy as Markdown', 'primary')}</div>
    <div class="k-card"><div class="md">${md(r.markdown)}</div></div></div>`;
  if (!r.kanban && isOn(state.ctx.settings, 'releasedrafts')) mountDrafts(el.querySelector('.k-page'), get, post);
  if (isOn(state.ctx.settings, 'sentry')) mountReleaseErrors(el.querySelector('.k-page'));
  if (isOn(state.ctx.settings, 'flagreviews')) mountFlags(el.querySelector('.k-page'));
  if (isOn(state.ctx.settings, 'releaseanalysis')) mountReleaseEvidence(el.querySelector('.k-page'));
});

const days = d => (d == null ? '<span class="muted">—</span>' : `${d} d`);
const waited = t => [...t.waits.map(w => `${esc(w.reason)} ${days(w.days)}`), ...(t.unknown ? [`<span class="muted">unknown</span> ${days(t.unknown)}`] : [])]
  .join('<br>') || '<span class="muted">—</span>';

export const flowPage = page('flow', async el => {
  const f = await get('/api/flow');
  const board = kanban() ? 'board' : 'sprint';
  const table = (cols, rows) => `<div class="k-table-box"><table class="k-table"><thead><tr>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
  const waits = Object.values(PHASE);
  const sprintRows = f.sprints.map(s => `<tr><td title="${esc(s.title)}">${kanban() ? 'Board' : `Sprint ${s.n}`}</td><td>${s.done} of ${s.tickets}</td>
    ${['working', 'pickup', 'review', 'cycle'].map(k => `<td>${days(s.median[k])}</td>`).join('')}</tr>`).join('');
  const ticketRows = f.tickets.map(t => `<tr><td style="min-width:14em">${tLink(t.key)}<div class="muted small">${esc(t.title)}</div></td>
    ${Object.keys(PHASE).map(k => `<td>${days(t[k])}</td>`).join('')}
    <td>${t.cycle != null ? days(t.cycle) : `${days(t.age)} <span class="muted">so far</span>`}</td>
    ${f.waits ? `<td>${waited(t)}</td>` : ''}
    <td>${t.biggest.days ? `${esc(stage(t.biggest.phase))} (${days(t.biggest.days)})` : '<span class="muted">—</span>'}</td></tr>`).join('');
  el.innerHTML = `<div class="k-page">
    ${pageHead('Flow', 'where tickets wait: working, waiting for a first review, in review')}
    <div class="k-card"><h2>This ${board}, slowest first</h2>${f.tickets.length
      ? `${flowBars(f.tickets)}<details><summary>As a table</summary>${table(['Ticket', ...waits, 'Cycle', ...(f.waits ? ['Waited for'] : []), 'Biggest wait'], ticketRows)}</details>`
      : `<p class="muted">HQ has not seen a ticket of this ${board} start yet.</p>`}
      ${f.unmeasured.length ? note(`Not measured, because HQ never saw them move to in progress: ${f.unmeasured.map(tLink).join(', ')}.`) : ''}</div>
    <div class="k-card"><h2>Medians per ${board}</h2>${f.sprints.some(s => s.done)
      ? table([kanban() ? 'Board' : 'Sprint', 'Done', ...waits, 'Cycle'], sprintRows)
      : '<p class="muted">No done ticket that HQ saw start yet.</p>'}</div>
    ${note(`These describe how work moves, not how well anyone works. Days are workdays (weekends left out), from the status changes and PR events HQ logged while it was running.${f.waits ? ' Waits you marked count apart from working; time blocked with no reason marked is unknown.' : ''} Medians count done tickets only. Nothing here leaves this machine.`)}</div>`;
});

const when = ms => (ms ? `${new Date(ms).toDateString() === new Date().toDateString() ? time(ms) : new Date(ms).toLocaleString()} (${ago(new Date(ms).toISOString())})` : 'not yet');

const remoteFails = x => x.configured && !!x.lastErrorAt && x.lastErrorAt >= (x.lastAt ?? 0);

/** The Sync page in one line: what needs a look, or that everything works, and when HQ last checked anything. */
export function syncState(s) {
  const bad = [
    ...s.polls.flatMap(p => (p.enabled && p.failing ? [p.label] : [])),
    ...(s.fetch.failed?.length ? [`git fetch of ${s.fetch.failed.map(x => x.repo).join(', ')}`] : []),
    ...[['Bitbucket', s.bitbucket], ['Jenkins', s.jenkins]].flatMap(([name, x]) => (remoteFails(x) ? [x.name ?? name] : [])),
    ...(s.live.watchers.plans?.active && s.live.watchers.sessions?.active ? [] : ['live updates']),
  ];
  const last = Math.max(0, ...[s.scan.at, s.fetch.finishedAt, s.bitbucket.lastAt, s.jenkins.lastAt, ...s.polls.map(p => p.lastAt)].map(t => (t ? new Date(t).getTime() : 0)));
  const checked = last ? `last checked ${ago(new Date(last).toISOString())}` : 'nothing checked yet';
  return { bad, text: bad.length ? `${bad.length} need${bad.length === 1 ? 's' : ''} a look: ${bad.join(' · ')}` : `All working, ${checked}` };
}

export const syncPage = page('sync', async el => {
  const s = await get('/api/sync');
  const { polls } = state;
  const f = s.fetch, running = !!f.startedAt && !f.finishedAt, failed = f.failed ?? [];
  const card = ({ dot, title, what, rows, action = '' }) => `<section class="k-card sync">
    <div class="sync-h"><i class="dot ${dot}" role="img" aria-label="${dot === 'ok' ? 'healthy' : dot === 'danger' ? 'problem' : dot === 'attn' ? 'busy' : 'off'}"></i>
      <h2>${title}</h2><span class="spacer"></span>${action}</div>
    <p class="muted">${what}</p>
    <dl class="sync-dl">${rows.filter(Boolean).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl></section>`;
  const action = (act, label, ic, disabled = false) => btn(label, { act: `sync-${act}`, ic, sm: true, attrs: disabled ? 'disabled' : '' });
  const remote = (name, x, how) => card({
    dot: !x.configured ? '' : remoteFails(x) ? 'danger' : x.lastAt ? 'ok' : '',
    title: name, what: how,
    rows: [
      ['Status', !x.configured ? 'not set up — see the README' : remoteFails(x) ? `last request failed: ${esc(x.lastError)}` : 'working'],
      ['Last answer', when(x.lastAt)],
      x.lastErrorAt && ['Last error', `${esc(x.lastError)} · ${when(x.lastErrorAt)}`],
      ['Requests', `${x.requests} since the app started · answers cached ${x.ttlMinutes} min`],
      ['Automatic', 'every 5 min (see “Automatic checks”), and when a page needs something not asked for yet; “Rescan now” clears the cache'],
    ],
  });
  const w = s.live.watchers, ev = s.live.events, overall = syncState(s);
  el.innerHTML = `<div class="k-page wide">
    ${pageHead('Sync', 'everything that keeps this app current — automatic, with a manual “now” for each')}
    <section class="k-card sync-lead" role="status"><i class="dot ${running ? 'attn' : overall.bad.length ? 'danger' : 'ok'}"></i><b>${esc(overall.text)}</b>${running ? ` <span class="muted">Fetching ${f.done} of ${f.total}…</span>` : ''}</section>
    <section class="k-card flush"><div class="k-card-head"><h2>Automatic checks</h2><span class="k-meta">while a page is open; after a failure they wait longer, up to an hour</span></div>${pollTable(s.polls)}</section>
    <div class="sync-grid">
    ${card({
      dot: running ? 'attn' : failed.length ? 'danger' : f.finishedAt ? 'ok' : '',
      title: 'Fetch from origin', action: action('fetch', running ? `Fetching ${f.done}/${f.total}…` : 'Fetch all now', 'history', running),
      what: `<code>git fetch --all --prune</code> in each of the ${f.repos} repositories in REPOS.md, 4 at a time. Updates <code>origin/*</code> only — your branches and working trees never change.`,
      rows: [
        ['Status', running ? `running — ${f.done} of ${f.total} done` : f.finishedAt ? (failed.length ? `${failed.length} of ${f.total} failed` : `all ${f.total} fetched`) : 'not run since the app started'],
        ['Last run', f.finishedAt ? `${when(f.finishedAt)} · took ${Math.round((f.finishedAt - f.startedAt) / 1000)} s · ${f.auto ? 'automatic' : 'started by you'}` : running ? `started ${when(f.startedAt)}` : 'not yet'],
        failed.length && ['Failed', failed.map(x => `<b>${esc(x.repo)}</b>: <span class="mono">${esc(String(x.error).split('\n')[0].slice(0, 160))}</span>`).join('<br>')],
        ['Automatic', f.every ? `every ${f.every} min while a page is open (Settings → Automation → Automatic git fetch, or <code>HQ_FETCH_MINUTES</code>)` : 'off (Settings → Automation → Automatic git fetch, or <code>HQ_FETCH_MINUTES=0</code>)'],
      ],
    })}
    ${card({
      dot: s.scan.at ? 'ok' : '', title: 'Local git scan', action: action('rescan', 'Rescan now', 'history'),
      what: 'Reads branches, commits, worktrees and uncommitted changes of every repo in REPOS.md and the ticket plans — no network.',
      rows: [
        ['Last scan', s.scan.at ? `${when(s.scan.at)} · ${s.scan.repos} repos` : 'not yet'],
        ['Automatic', `open pages rescan every 2 min while visible (results kept ${s.scan.cacheSeconds} s)${polls.rescan ? ` · this page last ${when(polls.rescan)}` : ''}`],
        ['“Rescan now”', `also asks ${esc(s.bitbucket.name ?? 'Bitbucket')} and CI again`],
      ],
    })}
    ${remote(s.bitbucket.name ?? 'Bitbucket', s.bitbucket, 'Pull requests (state, approvals, changes requested, comments, conflicts) and build statuses for pushed ticket branches.')}
    ${remote(s.jenkins.name ?? 'Jenkins', s.jenkins, `Last build of each ticket branch's CI job at <a href="${esc(s.jenkins.url)}" target="_blank" rel="noopener">${esc(s.jenkins.url)}</a>, and why a build failed.`)}
    ${card({
      dot: w.plans?.active && w.sessions?.active ? 'ok' : 'danger', title: 'Live updates',
      what: 'Watches plan files and agent session transcripts; open pages repaint as soon as something changes.',
      rows: [
        ['Plans', w.plans?.active ? `watching <span class="mono">${esc(w.plans.dir)}</span> · last change ${when(ev.plans)}` : `not watching: ${esc(w.plans?.error ?? '?')}`],
        ['Sessions', w.sessions?.active ? `watching <span class="mono">${esc(w.sessions.dir)}</span> · last change ${when(ev.sessions)}` : `not watching: ${esc(w.sessions?.error ?? '?')}`],
        ['Git events', `fetch started ${when(ev.fetch)} · branches read again ${when(ev.git)} · PR, build or tracker change ${when(ev.remote)}`],
        ['Open pages', `${s.live.pages} connected`],
      ],
    })}
    ${card({
      dot: s.observer.remoteAt ? 'ok' : '', title: 'Event log',
      what: 'The server notices sessions waiting for you, local builds, PR activity, CI results, tracker status and new sprint boards, with or without a page open, and records them in <span class="mono">events/</span> in the workspace. They drive desktop notifications.',
      rows: [
        ['Sessions', 'on every transcript change'],
        ['PRs, CI, tracker', `when an automatic check finds a change, after each scan or fetch, and every ${s.fetch.every || 15} min · last ${when(s.observer.remoteAt)}`],
        ['Last event', s.observer.lastEvent ? `${esc(s.observer.lastEvent.text)} · ${when(Date.parse(s.observer.lastEvent.at))}` : 'none yet'],
      ],
    })}
    ${card({
      dot: s.plans.changed.length ? 'attn' : 'ok', title: 'Plan commits (HQ repo)', action: action('commit', 'Commit plans…', 'pencil', !s.plans.changed.length),
      what: 'Commits changed plan files (sprint folders, ref, templates, REPOS.md, CLAUDE.md, AGENTS.md) in this HQ repo — never pushed.',
      rows: [
        ['Changed now', s.plans.changed.length ? s.plans.changed.map(x => `<span class="mono">${esc(x)}</span>`).join('<br>') : 'nothing to commit'],
        ['Last commit', s.plans.lastCommit ? `<span class="mono">${esc(s.plans.lastCommit.hash)}</span> ${esc(s.plans.lastCommit.subject)} · ${when(Date.parse(s.plans.lastCommit.date))}` : '—'],
      ],
    })}
    </div></div>`;
});

function worktreeCell(wts) {
  if (!wts.length) return '<span class="muted">—</span>';
  const row = w => `<div class="wt">
    <span class="mono">${esc(w.branch ?? 'detached HEAD')}</span>
    ${w.key ? (w.inSprint ? chip(`${pkey()}-${w.key}`, 'ok') : chip(`${pkey()}-${w.key} · not this sprint`)) : ''}
    ${w.dirty ? chip(`${w.dirty} uncommitted`, 'attn', 'pencil') : ''}${w.prunable ? chip('prunable', 'danger', 'warn') : ''}
    <div class="muted mono xs">${icon('folder', 'sm')} ${esc(w.path)}</div></div>`;
  // Detached worktrees are agent scratch copies (Codex etc.): fold them so ticket worktrees stay visible.
  const named = wts.filter(w => !w.detached), detached = wts.filter(w => w.detached);
  return named.map(row).join('') + (detached.length
    ? `<details class="wt"><summary class="muted" style="font-weight:500">${detached.length} detached worktree(s)</summary>${detached.map(row).join('')}</details>` : '');
}

function conflictsBody(c) {
  if (!c) return note('Not checked yet. The check merges each pair of unmerged ticket branches of a repo in memory, without touching a worktree or a branch.');
  const bad = c.pairs.filter(p => p.files?.length || p.error);
  if (!c.pairs.length) return note('No repo has two unmerged ticket branches.');
  if (!bad.length) return note(`${c.pairs.length} pair${c.pairs.length > 1 ? 's' : ''} checked: all merge cleanly.`);
  return bad.map(p => `<div class="wt"><b>${esc(p.repo)}</b> ${tLink(p.a.key)} ↔ ${tLink(p.b.key)}
    ${p.error ? chip(p.error, 'danger', 'warn') : `${chip(`${p.files.length} file${p.files.length > 1 ? 's' : ''} conflict`, 'danger', 'warn')}<div class="muted mono xs">${p.files.map(esc).join('<br>')}</div>`}</div>`).join('');
}

/** Repos the page lists; ones that are not cloned here and no ticket needs are only named, unless a filter or "Show all" asks for them. */
export function repoRows(rows, text, all) {
  const f = text.toLowerCase(), gone = r => !all && !f && r.error === 'path not found' && !r.tickets.length;
  return {
    missing: rows.filter(gone),
    shown: rows.filter(r => !gone(r) && (all || r.tickets.length || r.worktrees.length || r.mainDirty || r.error)
      && (!f || [r.name, r.path, r.head, ...r.tickets, ...r.worktrees.map(w => `${w.branch} ${w.path}`)].join(' ').toLowerCase().includes(f))),
  };
}

export const reposPage = page('repos', async (el, params) => {
  linkedFilter(params, state.filters, repos => ({ repos, reposAll: true }));
  el.innerHTML = `<div class="k-page"><p class="muted" role="status">Scanning every repo and worktree in REPOS.md — first load takes a few seconds…</p></div>`;
  const { rows, conflicts } = await get('/api/repos');
  const { filters } = state;
  const paint = () => {
    const { shown, missing } = repoRows(rows, filters.repos, filters.reposAll);
    el.querySelector('#rmissing').innerHTML = missing.length ? `<details class="in-card"><summary>${missing.length} repo${missing.length === 1 ? ' in REPOS.md is' : 's in REPOS.md are'} not cloned here</summary>
      <ul>${missing.map(r => `<li><b>${esc(r.name)}</b> <span class="muted mono xs">${esc(r.path)}</span></li>`).join('')}</ul></details>` : '';
    el.querySelector('#rrows').innerHTML = shown.map(r => `<tr>
      <td><b>${esc(r.name)}</b><div class="muted mono xs">${esc(r.path)}</div>${r.error || !r.listed ? `<div class="chips">${r.error ? chip(r.error, 'danger', 'warn') : ''}${r.listed ? ''
        : `<span title="Found in the repo root; add it to REPOS.md with its base branch">${chip('not in REPOS.md', 'attn')}</span>`}</div>` : ''}</td>
      <td class="mono">${r.head ? esc(r.head) : '—'}<div class="chips">${r.mainDirty ? chip(`${r.mainDirty} uncommitted`, 'attn', 'pencil') : ''}${r.baseRef ? chip(`base ${r.baseRef}`) : ''}</div></td>
      <td>${worktreeCell(r.worktrees)}</td>
      <td style="white-space:nowrap">${r.tickets.map(tLink).join('<br>') || '<span class="muted">—</span>'}</td>
    </tr>`).join('') || '<tr><td colspan="4"><div class="k-empty">No repo matches.</div></td></tr>';
    el.querySelector('#rcount').textContent = `${shown.length} of ${rows.length} repos`;
  };
  el.innerHTML = `<div class="k-page wide">
    ${pageHead('Repositories', '<span id="rcount"></span>')}
    <div id="deployment-overview"></div>
    <div class="k-card"><div class="toolbar"><b>Branch conflicts</b><span class="spacer"></span>
      ${btn('Check branch conflicts', { ic: 'branch', sm: true, attrs: 'id="rconflicts"' })}</div>
      <div id="rconflicts-body" role="status">${conflictsBody(conflicts)}</div></div>
    <div class="k-card flush">
      <div class="toolbar">${searchBox('rfilter', 'Filter by repo, branch, ticket', filters.repos)}
        <label class="check"><input id="rall" type="checkbox" ${filters.reposAll ? 'checked' : ''}> Show all of REPOS.md</label></div>
      <div class="k-table-box stick"><table class="k-table">
        <thead><tr><th>Repo</th><th>Main clone</th><th>Worktrees</th><th>Sprint tickets</th></tr></thead>
        <tbody id="rrows"></tbody></table></div><div id="rmissing"></div></div>
    ${note('Default view hides repos with no sprint ticket, no worktree and a clean main clone, and lists repos that are not cloned here under the table. Create a worktree from a ticket\'s Repos tab.')}</div>`;
  mountOverview(el.querySelector('#deployment-overview'));
  el.querySelector('#rfilter').oninput = e => { filters.repos = e.target.value; paint(); };
  el.querySelector('#rall').onchange = e => { filters.reposAll = e.target.checked; paint(); };
  el.querySelector('#rconflicts').onclick = async ({ currentTarget: b }) => {
    const out = el.querySelector('#rconflicts-body');
    b.disabled = true;
    out.innerHTML = note('Checking…');
    try { out.innerHTML = conflictsBody(await get('/api/repos/conflicts')); } catch (err) { out.innerHTML = chip(err.message, 'danger', 'warn'); }
    finally { b.disabled = false; }
  };
  paint();
});

const tokCells = x => `<td class="num">${fmtTok(x.output)}</td><td class="num">${fmtTok(x.input + x.cacheWrite)}</td><td class="num">${fmtTok(x.cacheRead)}</td><td class="num"><b>${fmtTok(x.total)}</b></td>`;
const TOK_HEAD = '<th class="num">Output</th><th class="num">Input + cache write</th><th class="num">Cache read</th><th class="num">Total</th>';
const runsUsd = (runs, day = '') => Object.entries(runs).reduce((sum, [d, usd]) => (!day || d === day ? sum + usd : sum), 0);
const runsCell = usd => `<td class="num">${usd ? `≈ $${usd.toFixed(2)}` : '<span class="muted">—</span>'}</td>`;
const RUNS_HEAD = '<th class="num">Run cost</th>';
let usageDay = '';

const notSetUp = what => `<span class="muted" title="${esc(what)} is not set up or turned off">n/a</span>`;
const none = '<span class="muted">—</span>';
function firstBuildCell({ passed, of }) {
  if (!of) return none;
  if (of === 1) return passed ? chip('passed', 'ok') : chip('failed', 'danger');
  return chip(`${passed} of ${of} passed`, passed === of ? 'ok' : 'danger');
}
const fixRunsCell = ({ passed, failed, waiting }) => (passed + failed ? `${passed} of ${passed + failed}` : waiting ? '' : none) + (waiting ? ` <span class="muted">${passed + failed ? '+ ' : ''}${waiting} waiting</span>` : '');

function resultsCard(res) {
  const head = '<div class="toolbar"><b>Results per ticket</b><span class="muted small">whole sprint</span></div>';
  if (!res) return `<div class="k-card flush">${head}<div class="k-empty">Reading builds and pull requests…</div></div>`;
  if (res.error) return `<div class="k-card flush">${head}<div class="k-empty">${chip(res.error, 'danger', 'warn')}</div></div>`;
  const ci = res.ci ?? 'CI', host = res.codeHost ?? 'The code host';
  const rows = res.tickets.map(t => `<tr><td style="min-width:14em">${tLink(t.key)} ${esc(t.title)}${t.done ? ' <span class="muted">(done)</span>' : ''}</td>
    <td class="num">${t.sessions}</td><td class="num">${fmtTok(t.tokens)}</td><td class="small">${t.models.map(esc).join('<br>') || none}</td>
    <td>${t.builds ? firstBuildCell(t.builds.first) : notSetUp(ci)}</td><td class="num">${t.builds ? t.builds.failed : notSetUp(ci)}</td>
    <td class="num">${fixRunsCell(t.fixRuns)}</td><td class="num">${t.changesRequested ?? notSetUp(host)}</td></tr>`).join('');
  return `<div class="k-card flush">${head}<div class="k-table-box"><table class="k-table"><thead><tr><th>Ticket</th><th class="num">Sessions</th><th class="num">Tokens</th><th>Models</th>
    <th>First build of the branch</th><th class="num">Failed builds</th><th class="num">Fix runs: next build passed</th><th class="num">Changes requested</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="8"><div class="k-empty">No tickets on this board.</div></td></tr>'}</tbody></table></div></div>`;
}

export const usagePage = page('usage', async el => {
  const u = await get('/api/usage');
  let res = null;
  const today = new Date().toLocaleDateString('sv-SE'), budgets = u.tickets.some(t => t.budget.budgetUsd);
  const days = [...new Set([...Object.keys(u.usage), ...Object.keys(u.runs)])].sort().reverse();
  const tbl = (head, rows) => `<div class="k-table-box"><table class="k-table"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
  const paint = () => {
    const tableOpen = !!el.querySelector('#udays')?.open;
    const all = usageOf(u.usage, usageDay);
    const tickets = u.tickets.map(t => ({ ...t, x: usageOf(t.usage, usageDay), runs: runsUsd(t.runs, usageDay) })).filter(t => t.x.total || t.runs).sort((a, b) => b.x.total - a.x.total);
    const other = usageOf(u.other.usage, usageDay), otherRuns = runsUsd(u.other.runs, usageDay);
    const sessions = u.sessions.map(s => ({ ...s, x: usageOf(s.usage, usageDay) })).filter(s => s.x.total).sort((a, b) => b.x.total - a.x.total);
    const on = usageDay ? ` <span class="muted">on ${esc(usageDay)}</span>` : '';
    el.querySelector('#ubody').innerHTML = `
      <div class="kpis">
        <div class="kpi"><div class="v">${fmtTok(all.total)}</div><div class="l">tokens ${usageDay ? `on ${esc(usageDay)}` : kanban() ? `since ${esc(u.since)}` : 'this sprint'}</div></div>
        <div class="kpi"><div class="v">${fmtTok(all.output)}</div><div class="l">output tokens</div></div>
        <div class="kpi"><div class="v">${sessions.length}</div><div class="l">sessions</div></div>
      </div>
      <div class="k-card flush"><div class="toolbar"><b>Per day</b><span class="spacer"></span>
        ${usageDay ? `<button type="button" class="k-btn sm" data-day="">Whole sprint</button>` : '<span class="muted small">click a day to see its tickets and sessions</span>'}</div>
        ${days.length ? dayBars(u.usage, [u.since, days.at(-1)].sort()[0], today, usageDay) : ''}
        <details class="in-card"${tableOpen ? ' open' : ''} id="udays"><summary>As a table</summary>${tbl(`<th>Day</th>${TOK_HEAD}${RUNS_HEAD}`, days.map(d =>
          `<tr class="row" data-day="${d}" aria-selected="${d === usageDay}"><td class="mono" style="white-space:nowrap">${d === usageDay ? `<b>${esc(d)}</b>` : esc(d)}</td>${tokCells(usageOf(u.usage, d))}${runsCell(runsUsd(u.runs, d))}</tr>`).join('')
          || `<tr><td colspan="6"><div class="k-empty">No agent usage since ${esc(u.since)}.</div></td></tr>`)}</details></div>
      <div class="k-card flush"><div class="toolbar"><b>Per ticket</b>${on}</div>
        ${tbl(`<th>Ticket</th>${budgets ? '<th>Budget used, whole sprint</th>' : ''}<th class="num">Sessions</th>${TOK_HEAD}${RUNS_HEAD}`,
          tickets.map(t => `<tr><td>${tLink(t.key)} ${esc(t.title)}${t.done ? ' <span class="muted">(done)</span>' : ''}</td>${budgets ? `<td>${budgetBar(t.budget)}</td>` : ''}<td class="num">${t.sessions}</td>${tokCells(t.x)}${runsCell(t.runs)}</tr>`).join('')
          + (other.total || otherRuns ? `<tr><td class="muted">Not on the board (planning, HQ, other work)</td>${budgets ? `<td>${none}</td>` : ''}<td class="num">${u.other.sessions}</td>${tokCells(other)}${runsCell(otherRuns)}</tr>` : ''))}</div>
      ${resultsCard(res)}
      <div class="k-card flush"><div class="toolbar"><b>Per session</b>${on}</div>
        ${tbl(`<th>Session</th><th>Ticket</th>${TOK_HEAD}`, sessions.slice(0, 60).map(s => `<tr><td><b>${agentName(s)} · ${esc(sessionTitle(s))}</b><div class="muted mono xs">${esc(s.cwd ?? '')} · ${ago(s.lastAt)}</div></td>
          <td style="white-space:nowrap">${s.keys.map(k => (k.onBoard ? tLink(k.key) : `<span class="mono muted">${esc(k.key)}</span>`)).join('<br>') || '<span class="muted">—</span>'}</td>${tokCells(s.x)}</tr>`).join(''))}</div>
      ${note(`Tokens from the Claude Code, Codex and Copilot transcripts (CLI and desktop, subagents included) since ${esc(u.since)}.
        Copilot writes its tokens when a session ends.
        Cache reads are the conversation re-read on every turn and cost a fraction of fresh input; output and fresh input weigh most.
        A session linked to two tickets counts for both. Background runs have their own column: Claude Code reports a cost.
        A run of another agent, or one that was stopped or crashed, counts with its whole limit.`)}
      ${note(`Results are plain numbers, not a score. The first build of the branch is the oldest finished build CI still lists for the ticket branch;
        HQ cannot tell an agent's commits from yours. Fix runs are background runs that fixed a failed build, counted once the next build of the branch is known.
        Changes requested counts the reviews that asked for changes on the ticket's pull requests.`)}`;
  };
  el.innerHTML = `<div class="k-page wide">${pageHead('Agent usage', 'per day, ticket and session')}<div id="ubody" class="stack"></div></div>`;
  el.querySelector('#ubody').onclick = e => {
    const r = e.target.closest('[data-day]');
    if (!r) return;
    usageDay = r.dataset.day === usageDay ? '' : r.dataset.day;
    const refocus = holdFocus(el);
    paint();
    refocus();
  };
  paint();
  get('/api/usage/results').then(r => { res = r; paint(); }, err => { if (err !== STALE) { res = { error: err.message }; paint(); } });
});
