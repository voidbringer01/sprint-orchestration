import { state, esc, chip, icon, btn, md, inlineMd, ago, get, page, searchBox, seg, pageHead, emptyCard, fmtTok, ext } from './core.js';
import { jenkinsPill } from './render.js';

const PR_WHO = { reviewer: 'Review requested from me', mine: 'Mine', all: 'All open' };
const SEV = { blocker: 'danger', major: 'attn', minor: '' };
const REVIEWER_STATE = { approved: ['approved', 'ok'], changes_requested: ['changes requested', 'danger'] };
const prFilter = { who: null, q: '' };

const findingChips = r => (r.findings
  ? Object.entries(r.bySeverity ?? {}).sort(([a], [b]) => Object.keys(SEV).indexOf(a) - Object.keys(SEV).indexOf(b)).map(([s, n]) => chip(`${n} ${s}`, SEV[s] ?? '')).join('')
  : chip('no findings', 'ok', 'check'));
const reviewHref = (repo, id) => `#/sprint/prs/${encodeURIComponent(repo)}/${id}`;
const decisionButtons = (name = '') => [['approve', 'Approve', 'check'], ['request-changes', 'Request changes', 'warn'], ['decline', 'Decline', '']]
  .map(([decision, label, ic]) => btn(label, { act: 'pr-decide', ic, sm: true, attrs: `data-decision="${decision}"${name ? ` data-name="${esc(name)}"` : ''}` })).join('');

async function list(el) {
  if (!el.querySelector('#prcount')) el.innerHTML = `<div class="k-page"><p class="muted" role="status">Asking Bitbucket for the open PRs of every repo in REPOS.md…</p></div>`;
  const d = state.prs = await get('/api/prs');
  prFilter.who ??= d.me ? 'reviewer' : 'all';
  if (!d.me && prFilter.who !== 'all') prFilter.who = 'all';
  const open = new Set(d.prs.map(p => p.name));
  const past = d.reviews.filter(r => !open.has(r.name));
  const paint = () => {
    const f = prFilter.q.toLowerCase();
    const shown = d.prs.filter(p => (prFilter.who === 'all' || p[prFilter.who])
      && (!f || [p.repo, p.title, p.author.name, p.source, p.destination, `#${p.id}`].join(' ').toLowerCase().includes(f)));
    el.querySelector('#prrows').innerHTML = shown.map(p => {
      const running = p.job && !p.job.finishedAt, failed = p.job?.finishedAt && !p.job.ok;
      return `<tr>
        <td><b>${esc(p.repo)}</b> ${ext(p.url, `#${p.id} ${icon('ext', 'sm')}`)}<div>${esc(p.title)}</div>
          <div class="muted mono xs">${esc(p.source)} → ${esc(p.destination)}</div>
          ${p.jenkins ? `<div>${jenkinsPill({ jenkins: p.jenkins, links: { branch: `/branch/${p.source}` } }, d.jenkins)}</div>` : ''}</td>
        <td style="white-space:nowrap">${esc(p.author.name)}${p.mine ? ` ${chip('you')}` : ''}<div class="muted small">updated ${ago(p.updated)}</div></td>
        <td><div class="chips">${p.reviewers.map(r => chip(`${r.name}${REVIEWER_STATE[r.state] ? ` · ${REVIEWER_STATE[r.state][0]}` : ''}`, REVIEWER_STATE[r.state]?.[1] ?? (d.me && r.uuid === d.me.uuid ? 'attn' : ''))).join('') || '<span class="muted">—</span>'}</div>
          ${p.comments ? `<div class="muted small">${p.comments} comment${p.comments > 1 ? 's' : ''}</div>` : ''}</td>
        <td>${running ? chip(`reviewing… ${ago(new Date(p.job.startedAt).toISOString()).replace(' ago', '')}`, 'attn', 'bot')
          : failed ? `<span title="${esc(p.job.output.slice(-600))}">${chip('review failed', 'danger', 'warn')}</span>` : ''}
          ${p.review ? `<a href="${reviewHref(p.repo, p.id)}"><div class="chips">${findingChips(p.review)}</div></a>
            <div class="muted small">reviewed ${ago(p.review.reviewedAt)}${p.review.stale ? ' · <b class="attn-text">new commits since</b>' : ''}</div>` : ''}</td>
        <td class="acts">${running ? '' : btn(p.review ? 'Review again' : 'Review with Claude', { act: 'review-pr', ic: 'bot', sm: true, tone: p.review && !p.review.stale ? '' : 'amber', attrs: `data-name="${esc(p.name)}"` })}
          <div class="chips" style="margin-top:6px">${decisionButtons(p.name)}${p.mine ? btn('Merge', { act: 'pr-merge', ic: 'branch', sm: true, attrs: `data-repo="${esc(p.repo)}" data-id="${p.id}"` }) : ''}</div></td>
      </tr>`;
    }).join('') || `<tr><td colspan="5"><div class="k-empty">${prFilter.who === 'reviewer' ? 'No open PR waits for your review.' : 'No open PR matches.'}</div></td></tr>`;
    el.querySelector('#prcount').textContent = `${shown.length} of ${d.prs.length} open`;
  };
  const who = !d.configured ? '' : d.me
    ? `You are <b>${esc(d.me.name)}</b> ${d.me.how === 'token' ? '(from the token)' : '(guessed from the PRs on your sprint ticket branches; add the <code>read:user:bitbucket</code> scope to the token to be sure)'}.`
    : 'Could not tell which Bitbucket user you are — add the <code>read:user:bitbucket</code> scope to the token. Showing every open PR.';
  el.innerHTML = `<div class="k-page wide">
    ${pageHead('Pull requests', '<span id="prcount"></span>')}
    ${!d.configured ? emptyCard('Needs Bitbucket: turn it on and add a token in <a href="#/settings">Settings → Services → Bitbucket</a>.') : `
    <div class="k-card flush">
      <div class="toolbar">${searchBox('prfilter', 'Filter by repo, title, author, branch', prFilter.q)}
        ${seg('who', d.me ? PR_WHO : { all: PR_WHO.all }, prFilter.who)}</div>
      <div class="k-table-box"><table class="k-table">
        <thead><tr><th>Pull request</th><th>Author</th><th>Reviewers</th><th>Claude review</th><th><span class="sr-only">Actions</span></th></tr></thead>
        <tbody id="prrows"></tbody></table></div></div>
    <p class="muted small">${who} Open PRs of every Bitbucket repo in REPOS.md, newest activity first (asked every 5 min while a page is open; Rescan on the Sync page asks now).
      “Review with Claude” opens two Claude sessions on the PR (ponytail-review and code-review) in <code>_worktrees\\review-&lt;repo&gt;-PR&lt;id&gt;</code>; nothing is posted.
      ${d.errors.length ? `<br>${chip(`${d.errors.length} repo(s) failed`, 'danger', 'warn')} ${esc(d.errors.map(e => `${e.repo}: ${e.error}`).join('; ').slice(0, 300))}` : ''}</p>`}
    ${past.length ? `<div class="k-card flush"><div class="toolbar"><b>Earlier reviews</b> <span class="muted">PRs that are no longer open</span></div>
      <div class="k-table-box"><table class="k-table"><tbody>${past.map(r => `<tr><td><a href="${reviewHref(r.repo, r.id)}"><b>${esc(r.repo)}</b> #${esc(r.id)}</a> ${esc(r.title ?? '')}</td>
        <td><div class="chips">${findingChips(r)}</div></td><td class="muted">${ago(r.reviewedAt)}</td></tr>`).join('')}</tbody></table></div></div>` : ''}</div>`;
  if (!d.configured) return;
  el.querySelector('#prfilter').oninput = e => { prFilter.q = e.target.value; paint(); };
  el.querySelectorAll('[data-seg="who"]').forEach(b => b.onclick = () => {
    prFilter.who = b.dataset.v;
    el.querySelectorAll('[data-seg="who"]').forEach(x => x.setAttribute('aria-pressed', x === b));
    paint();
  });
  paint();
}

async function review(el, repo, id) {
  state.ctx.setTitle?.(`${decodeURIComponent(repo)} #${id}`);
  const r = await get(`/api/prs/review?repo=${repo}&id=${id}`);
  const m = r.meta ?? {}, f = [...(r.review?.findings ?? [])].sort((a, b) => Object.keys(SEV).indexOf(a.severity) - Object.keys(SEV).indexOf(b.severity));
  const tok = m.usage ? (m.usage.input_tokens ?? 0) + (m.usage.output_tokens ?? 0) + (m.usage.cache_read_input_tokens ?? 0) + (m.usage.cache_creation_input_tokens ?? 0) : 0;
  state.current.review = { repo: m.repo ?? decodeURIComponent(repo), id: Number(id), name: `${m.repo}-PR${id}`, findings: f.length, title: m.title,
    author: { name: m.author ?? '' }, source: m.source, destination: m.destination };
  el.innerHTML = `<div class="k-page wide">
    <a class="back" href="#/sprint/prs">${icon('back', 'sm')}Pull requests</a>
    <div class="k-card"><div class="t-head">
      <div><div class="k">${esc(m.repo)} #${esc(m.id)}</div><h1>${esc(m.title ?? '')}</h1>
        <div class="meta">${chip(`${m.author ?? '?'}`)}${chip(`${m.source} → ${m.destination}`, '', 'branch')}${chip(`commit ${String(m.commit ?? '').slice(0, 12)}`)}
          ${chip(`rules: ${m.rules ?? '?'}`)}${tok ? chip(`${fmtTok(tok)} tokens · ${Math.round((m.durationMs ?? 0) / 1000)} s`, '', 'bot') : ''}</div>
        <div class="muted small" style="margin-top:8px">Reviewed ${ago(m.reviewedAt)} · <span class="mono">reviews/${esc(state.current.review.name)}.*.json</span></div></div>
      <div class="t-actions">${m.url ? `<a class="k-btn" href="${esc(m.url)}" target="_blank" rel="noopener">Open PR ${icon('ext', 'sm')}</a>` : ''}
        ${btn('Review again', { act: 'review-again', ic: 'bot' })}
        ${btn('Post to Bitbucket…', { act: 'post-review', ic: 'message', tone: 'primary' })}${decisionButtons()}</div>
    </div></div>
    <div class="k-card"><h3 class="sec" style="margin-top:0">Summary</h3>${md(r.review?.summary ?? '')}</div>
    <div class="k-card flush"><div class="k-table-box"><table class="k-table">
      <thead><tr><th>Severity</th><th>Category</th><th>File:line</th><th>Issue</th><th>Fix</th></tr></thead>
      <tbody>${f.map(x => `<tr><td>${chip(x.severity, SEV[x.severity] ?? '')}</td><td>${esc(x.category)}</td>
        <td class="mono xs" style="word-break:break-all">${esc(x.file)}${x.line != null ? `:${x.line}` : ''}</td>
        <td>${inlineMd(x.issue)}</td><td>${inlineMd(x.suggested_fix)}</td></tr>`).join('') || '<tr><td colspan="5"><div class="k-empty">No findings.</div></td></tr>'}</tbody></table></div></div></div>`;
}

export const prsPage = page('prs', (el, [repo, id] = []) => (repo && id ? review(el, repo, id) : list(el)));
