import { state, esc, chip, icon, btn, md, inlineMd, ago, get, page, searchBox, seg, pageHead, emptyCard, fmtTok, ext, tHref, backLink, toast, STALE } from './core.js';
import { jenkinsPill } from './render.js';
import { reportsButton, bindReports } from './insights.js';
import { documentation } from './documentation.js';
import { mountDecisions } from './review-decisions.js';
import { isOn } from '../../shell/features.js';
import { animate } from '../../ui/kit.js';

const PR_WHO = { reviewer: 'Review requested from me', mine: 'Mine', all: 'All open' };
export const SEV = { blocker: 'danger', major: 'attn', minor: '' };
const REVIEWER_STATE = { approved: ['approved', 'ok'], changes_requested: ['changes requested', 'danger'] };
const prFilter = { who: null, q: '' };

const findingChips = r => (r.findings
  ? Object.entries(r.bySeverity ?? {}).sort(([a], [b]) => Object.keys(SEV).indexOf(a) - Object.keys(SEV).indexOf(b)).map(([s, n]) => chip(`${n} ${s}`, SEV[s] ?? '')).join('')
  : chip('no findings', 'ok', 'check'));
const PRS = { label: 'Pull requests', href: '#/sprint/prs' };
const reviewHref = (repo, id) => `#/sprint/prs/${encodeURIComponent(repo)}/${id}`;
const changesHref = (repo, id) => `${reviewHref(repo, id)}/changes`;
const needsBitbucket = () => emptyCard('Needs a code host: turn on Bitbucket or GitHub and add a token in <a href="#/settings/services">Settings → Services</a>.');
const decisionButtons = (name = '') => [['approve', 'Approve', 'check'], ['request-changes', 'Request changes', 'warn'], ['decline', 'Decline', '']]
  .map(([decision, label, ic]) => btn(label, { act: 'pr-decide', ic, sm: true, attrs: `data-decision="${decision}"${name ? ` data-name="${esc(name)}"` : ''}` })).join('');
const moreMenu = (id, items, label) => `${btn('More', { sm: true, attrs: `popovertarget="${esc(id)}" aria-label="${esc(label)}"` })}<div class="k-menu" id="${esc(id)}" popover>${items}</div>`;

async function list(el) {
  if (!el.querySelector('#prcount')) el.innerHTML = `<div class="k-page"><p class="muted" role="status">Asking the code host for the open PRs of every repo in REPOS.md…</p></div>`;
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
      return `<tr>
        <td><b>${esc(p.repo)}</b> ${ext(p.url, `#${p.id} ${icon('ext', 'sm')}`)}<div><a href="${changesHref(p.repo, p.id)}">${esc(p.title)}</a></div>
          <div class="muted mono xs">${esc(p.source)} → ${esc(p.destination)}</div>
          ${d.insights ? reportsButton(p.repo, p.id) : ''}
          ${p.jenkins ? `<div>${jenkinsPill({ jenkins: p.jenkins, links: { branch: `/branch/${p.source}` } }, d.jenkins)}</div>` : ''}</td>
        <td style="white-space:nowrap">${esc(p.author.name)}${p.mine ? ` ${chip('you')}` : ''}<div class="muted small">updated ${ago(p.updated)}</div></td>
        <td><div class="chips">${p.reviewers.map(r => chip(`${r.name}${REVIEWER_STATE[r.state] ? ` · ${REVIEWER_STATE[r.state][0]}` : ''}`, REVIEWER_STATE[r.state]?.[1] ?? (d.me && r.uuid === d.me.uuid ? 'attn' : ''))).join('') || '<span class="muted">—</span>'}</div>
          ${p.comments ? `<a class="small" href="${changesHref(p.repo, p.id)}">${p.comments} comment${p.comments > 1 ? 's' : ''}</a>` : ''}</td>
        <td>${p.review ? `<a href="${reviewHref(p.repo, p.id)}"><div class="chips">${findingChips(p.review)}</div></a>
            <div class="muted small">reviewed ${ago(p.review.reviewedAt)}${p.review.stale ? ' · <b class="attn-text">revision changed or unknown</b>' : ''}</div>` : ''}</td>
        <td class="acts"><div class="k-row">${btn(p.review ? 'Review again' : 'Review with agent', { act: 'review-pr', ic: 'bot', sm: true, tone: p.review && !p.review.stale ? '' : 'amber', attrs: `data-name="${esc(p.name)}"` })}
          ${moreMenu(`pr-${p.name}`, `${decisionButtons(p.name)}${p.mine ? btn('Merge', { act: 'pr-merge', ic: 'branch', sm: true, attrs: `data-repo="${esc(p.repo)}" data-id="${p.id}"` }) : ''}`, `More actions for ${p.repo} #${p.id}`)}</div></td>
      </tr>`;
    }).join('') || `<tr><td colspan="5"><div class="k-empty">${prFilter.who === 'reviewer' ? 'No open PR waits for your review.' : 'No open PR matches.'}</div></td></tr>`;
    el.querySelector('#prcount').textContent = `${shown.length} of ${d.prs.length} open`;
    bindReports(el);
  };
  const who = !d.configured ? '' : d.me
    ? `You are <b>${esc(d.me.name)}</b> ${d.me.how === 'token' ? '(from the token)' : '(guessed from the PRs on your sprint ticket branches; add the <code>read:user:bitbucket</code> scope to the token to be sure)'}.`
    : `Could not tell which ${esc(d.host ?? 'Bitbucket')} user you are — ${d.host === 'GitHub' ? 'check the token in Settings' : 'add the <code>read:user:bitbucket</code> scope to the token'}. Showing every open PR.`;
  el.innerHTML = `<div class="k-page wide">
    ${pageHead('Pull requests', '<span id="prcount"></span>')}
    ${!d.configured ? needsBitbucket() : `
    <div class="k-card flush">
      <div class="toolbar">${searchBox('prfilter', 'Filter by repo, title, author, branch', prFilter.q)}
        ${seg('who', d.me ? PR_WHO : { all: PR_WHO.all }, prFilter.who)}</div>
      <div class="k-table-box"><table class="k-table">
        <thead><tr><th>Pull request</th><th>Author</th><th>Reviewers</th><th>Agent review</th><th><span class="sr-only">Actions</span></th></tr></thead>
        <tbody id="prrows"></tbody></table></div></div>
    <p class="muted small">${who} Open PRs of every ${esc(d.host ?? 'Bitbucket')} repo in REPOS.md, newest activity first (asked every 5 min while a page is open; Rescan on the Sync page asks now).
      “Review with agent” opens two sessions of the agent you choose on the PR (ponytail-review and code-review) in <code>${esc(d.worktrees)}\\review-&lt;repo&gt;-PR&lt;id&gt;</code>; nothing is posted.
      ${d.leftovers.length ? `<br>${d.leftovers.length} review worktree${d.leftovers.length > 1 ? 's are' : ' is'} left from pull requests that are closed now. ${btn('Clean up', { act: 'review-cleanup', ic: 'folder', sm: true })}` : ''}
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

const lineHref = (repo, id, file, line) => `${changesHref(repo, id)}/${encodeURIComponent(line == null ? file : `${file}:${line}`)}`;

/** Findings per file, in the order they come: the file with the worst one first. */
export function byFile(findings) {
  const files = new Map();
  for (const f of findings) files.set(f.file ?? '', [...files.get(f.file ?? '') ?? [], f]);
  return [...files];
}

/** Shows the line a finding links to, or its file when the diff does not have the line. */
function showLine(el, files, at) {
  const [, path, line] = /^(.*?)(?::(\d+))?$/.exec(at), i = files.findIndex(f => f.path === path);
  const head = i >= 0 && el.querySelector(`#f-pr-${i}`);
  if (!head) { toast(`${path} is not in this diff.`); return; }
  const n = files[i].lines.findIndex(l => l.new === Number(line));
  let target = head;
  for (let k = -1; n >= 0 && k < n;) { target = target.nextElementSibling; if (target.matches('.l')) k++; }
  target.scrollIntoView({ block: n >= 0 ? 'center' : 'start' });
  animate(target, [{ boxShadow: 'inset 0 0 0 2px var(--accent)' }, { boxShadow: 'inset 0 0 0 2px transparent' }], 2500);
}

async function review(el, repo, id) {
  const folder = decodeURIComponent(repo);
  state.ctx.setTitle(`${folder} #${id}`, [PRS]);
  const r = await get(`/api/prs/review?repo=${repo}&id=${id}`);
  if (r.pending) {
    el.innerHTML = emptyCard('Waiting for both independent reviews. Check the two local sessions if one has stopped.');
    return;
  }
  const m = r.meta ?? {}, f = [...(r.review?.findings ?? [])].sort((a, b) => Object.keys(SEV).indexOf(a.severity) - Object.keys(SEV).indexOf(b.severity));
  const tok = m.usage ? (m.usage.input_tokens ?? 0) + (m.usage.output_tokens ?? 0) + (m.usage.cache_read_input_tokens ?? 0) + (m.usage.cache_creation_input_tokens ?? 0) : 0;
  state.current.review = { repo: m.repo ?? folder, id: Number(id), name: `${m.repo}-PR${id}`, findings: f.length, comment: r.comment, title: m.title,
    author: { name: m.author ?? '' }, source: m.source, destination: m.destination, commit: m.commit };
  el.innerHTML = `<div class="k-page wide">
    ${backLink(PRS.href, PRS.label)}
    <div class="k-card"><div class="t-head">
      <div><div class="k">${esc(m.repo)} #${esc(m.id)}</div><h1>${esc(m.title ?? '')}</h1>
        <div class="meta">${chip(`${m.author ?? '?'}`)}${chip(`${m.source} → ${m.destination}`, '', 'branch')}${chip(`commit ${String(m.commit ?? '').slice(0, 12)}`)}
          ${chip(`rules: ${m.rules ?? '?'}`)}${tok ? chip(`${fmtTok(tok)} tokens · ${Math.round((m.durationMs ?? 0) / 1000)} s`, '', 'bot') : ''}</div>
        <div class="muted small" style="margin-top:8px">Reviewed ${ago(m.reviewedAt)} · <span class="mono">reviews/${esc(state.current.review.name)}.*.json</span></div></div>
      <div class="t-actions">
        <a class="k-btn sm" href="${changesHref(folder, id)}">${icon('branch', 'sm')}Changes and comments</a>
        ${btn(`Post to ${state.prs?.host ?? 'the pull request'}…`, { act: 'post-review', ic: 'message', tone: 'primary', sm: true })}
        ${moreMenu('review-menu', `${decisionButtons()}${btn('Review again', { act: 'review-again', ic: 'bot' })}${m.url ? `<a class="k-btn" href="${esc(m.url)}" target="_blank" rel="noopener">${icon('ext', 'sm')}Open pull request</a>` : ''}`, 'More actions')}</div>
    </div></div>
    <div class="k-card"><h3 class="sec" style="margin-top:0">Summary</h3>${md(r.review?.summary ?? '')}</div>
    ${byFile(f).map(([file, list]) => `<section class="k-card"><h2 class="mono finding-file">${file ? `<a href="${lineHref(folder, id, file)}">${esc(file)}</a>` : 'Whole pull request'}</h2>
      ${list.map(x => `<div class="q"><span class="st">${chip(x.severity, SEV[x.severity] ?? '')}</span>
        <div class="txt"><div class="small muted">${x.line != null && file ? `<a class="mono" href="${lineHref(folder, id, file, x.line)}">line ${esc(x.line)}</a> · ` : ''}${esc(x.category)}</div>
          ${inlineMd(x.issue)}${x.suggested_fix ? `<div class="small"><span class="muted">Fix:</span> ${inlineMd(x.suggested_fix)}</div>` : ''}</div></div>`).join('')}</section>`).join('') || emptyCard('No findings.')}</div>`;
}

const LINE = { hunk: ['lh', ''], add: ['la', '+'], del: ['ld', '-'], ctx: ['', ' '], note: ['lh', ''] };
const STATUS = { added: ['new', 'ok'], removed: ['deleted', 'danger'], renamed: ['renamed', 'info'], copied: ['copied', 'info'] };
const plural = (n, word) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`;

const threadBox = (t, where = '') => `<div class="thread">${where ? `<div class="muted small">${where}</div>` : ''}${t.comments.map(c =>
  `<div class="cm"><b>${esc(c.author)}</b> <span class="muted small">${ago(c.at)}</span><div class="text">${esc(c.text)}</div></div>`).join('')}
  <div class="chips">${btn('Reply', { act: 'pr-reply', ic: 'message', sm: true, attrs: `data-id="${esc(t.id)}"` })}
    ${isOn(state.ctx.settings, 'findings') ? btn('Save for later', { act: 'pr-later', sm: true, attrs: `data-id="${esc(t.id)}" title="Keeps this thread in the findings inbox. Nothing is sent to the code host."` }) : ''}
    ${state.current.changes.ticket ? btn('Suggest fix · Agent', { act: 'pr-suggest', ic: 'search', sm: true, attrs: `data-id="${esc(t.id)}" title="An agent reads the code in the background and suggests a change and a reply"` })
      + btn('Start session', { act: 'pr-session', ic: 'bot', sm: true, attrs: `data-id="${esc(t.id)}"` }) : ''}</div></div>`;
const codeLine = ({ kind, text, old, new: now }) => `<span class="l ${LINE[kind][0]}"><i>${old ?? ''}</i><i>${now ?? ''}</i>${LINE[kind][1]}${esc(text)}</span>`;

const reminderNote = r => `<div class="reminder-note">${icon('history', 'sm')} <b>Earlier review:</b> ${esc(r.title)}
  ${r.url && /^https?:\/\//i.test(r.url) ? ext(r.url, `original discussion ${icon('ext', 'sm')}`) : ''}<span class="muted small"> · ${esc(r.remind.paths.join(' '))}</span></div>`;

function fileDiff(f, i, name, reminders) {
  const at = new Map();
  for (const t of f.threads) if (t.at !== null && !f.hidden) at.set(t.at, (at.get(t.at) ?? '') + threadBox(t));
  const under = f.threads.filter(t => t.at === null || f.hidden).map(t =>
    threadBox(t, t.line ? `Line ${t.line}${t.side === 'old' ? ' before the change' : ''}${t.outdated ? ' in an older version' : t.at === null ? ', not in this diff' : ''}` : 'On the whole file')).join('');
  const [word, tone] = STATUS[f.status] ?? [];
  const none = f.hidden ? `${plural(f.hidden, 'line')}, too long to show here: open it on ${esc(name)}.` : f.binary ? 'Binary file.' : 'No changed lines.';
  return `<div class="fh" id="f-pr-${i}">${esc(f.oldPath !== f.path ? `${f.oldPath} → ${f.path}` : f.path)} ${word ? chip(word, tone) : ''}
      <span class="add">+${f.add}</span> <span class="del">−${f.del}</span></div>${reminders.filter(r => r.files.includes(f.path)).map(reminderNote).join('')}${under}
    ${f.lines.length ? f.lines.map((l, n) => codeLine(l) + (at.get(n) ?? '')).join('') : `<div class="muted small nolines">${none}</div>`}`;
}

async function changes(el, repo, id, fresh = false, full = false, at = '') {
  const folder = decodeURIComponent(repo), api = `/api/prs/changes?repo=${repo}&id=${id}${fresh ? '&fresh=1' : ''}`;
  state.ctx.setTitle(`${folder} #${id}`, [PRS]);
  if (el.querySelector('#prchanges')?.dataset.pr !== `${repo}/${id}`) el.innerHTML = `<div class="k-page"><p class="muted" role="status">Loading the changes and comments of ${esc(folder)} #${esc(id)}…</p></div>`;
  const key = 'hq-review:' + JSON.stringify([state.ctx.settings?.profile, folder, id]);
  const checkpoints = isOn(state.ctx.settings, 'diffnotes');
  let since;
  try { if (checkpoints && !full) since = localStorage.getItem(key); } catch { /* storage disabled */ }
  const first = !el.querySelector('#prchanges');
  const d = await get(api + (since ? '&since=' + encodeURIComponent(since) : ''));
  if (!d.configured) { el.innerHTML = `<div class="k-page">${pageHead(`${folder} #${id}`)}${needsBitbucket()}</div>`; return; }
  const docs = checkpoints ? documentation(d.files, d.reviewedCommit, d.pr.commit, since) : '';
  const p = d.pr, all = [...d.general, ...d.files.flatMap(f => f.threads)], threads = all.length;
  const live = (d.reminders ?? []).filter(r => !r.expired), expired = (d.reminders ?? []).filter(r => r.expired);
  state.current.changes = { name: d.name, ticket: d.ticket, repo: folder, id: p.id, threads: all };
  const nav = d.files.map((f, i) => `<button type="button" data-jump="f-pr-${i}"><span class="add">+${f.add}</span> <span class="del">−${f.del}</span> ${esc(f.path)}
    ${f.threads.length ? chip(plural(f.threads.length, 'thread'), 'attn', 'message') : ''}${live.some(r => r.files.includes(f.path)) ? chip('reminder', 'info', 'history') : ''}</button>`).join('');
  el.innerHTML = `<div class="k-page wide" id="prchanges" data-pr="${esc(`${repo}/${id}`)}">
    <div class="k-row">${backLink(PRS.href, PRS.label)}${d.ticket ? backLink(tHref(d.ticket), d.ticket) : ''}</div>
    <div class="k-card"><div class="t-head">
      <div><div class="k">${esc(folder)} #${p.id}</div><h1>${esc(p.title)}</h1>
        <div class="meta">${chip(p.author.name)}${chip(`${p.source} → ${p.destination}`, '', 'branch')}${p.commit ? chip(`commit ${p.commit.slice(0, 12)}`) : ''}
          ${chip(plural(d.files.length, 'file'))}${chip(plural(threads, 'open thread'), threads ? 'attn' : '', 'message')}</div></div>
      <div class="t-actions">${p.url ? `<a class="k-btn" href="${esc(p.url)}" target="_blank" rel="noopener">Open on ${esc(d.name)} ${icon('ext', 'sm')}</a>` : ''}
        ${d.reviewed ? `<a class="k-btn" href="${reviewHref(folder, id)}">${icon('bot')}Agent review</a>` : ''}
        ${isOn(state.ctx.settings, 'reminders') ? btn('Remember a resolved thread', { act: 'pr-remember', attrs: 'title="Keeps a resolved thread as a reminder for later reviews of these paths. Nothing is sent to the code host."' }) : ''}
        ${btn('Ask again', { ic: 'history', attrs: `id="prfresh" title="Asks ${esc(d.name)} for the changes and comments now. They are up to 5 minutes old otherwise."` })}</div>
    </div></div>
    ${checkpoints && p.commit ? `<div class="k-card k-row">${d.since ? 'Changes since ' + esc(d.since.slice(0, 10)) : 'Full pull request'}
      ${d.hasDiff && !d.files.some(f => f.hidden) ? '<button id="prsave" class="k-btn sm">Save reviewed commit</button>' : 'Checkpoint unavailable for incomplete diff'}
      <button id="prscope" class="k-btn sm">${full ? 'Use checkpoint' : 'Show full diff'}</button></div>` : ''}
    ${docs ? '<div class="k-card attn-text">' + esc(docs) + '</div>' : ''}
    ${d.problems.map(x => `<div class="k-card err" role="alert">${icon('warn')}${esc(x)}</div>`).join('')}
    ${expired.length ? `<div class="k-card"><h3 class="sec">${icon('history')} Earlier review reminders that no longer apply</h3>${expired.map(r =>
      `<p>${esc(r.title)}: ${esc(r.expired)}. ${r.url && /^https?:\/\//i.test(r.url) ? ext(r.url, 'Original discussion') : ''}</p>`).join('')}</div>` : ''}
    ${d.general.length ? `<div class="k-card"><h3 class="sec">${icon('message')} Comments that are not in the code below</h3>${d.general.map(t =>
      threadBox(t, t.path ? `<span class="mono">${esc(t.path)}${t.line ? `:${t.line}` : ''}</span>` : '')).join('')}</div>` : ''}
    ${d.files.length ? `<div class="diffwrap"><nav class="k-card files" aria-label="Changed files">${nav}</nav>
      <div class="k-card flush patch numbered">${d.files.map((f, i) => fileDiff(f, i, d.name, live)).join('')}</div></div>` : d.hasDiff ? emptyCard(d.since ? 'No changes since the checkpoint.' : 'This pull request changes no files.') : ''}</div>`;
  if (at && first) setTimeout(() => el.isConnected && showLine(el, d.files, at)); // after the shell has put the page in view
  if (checkpoints) mountDecisions(el.querySelector('#prchanges'), d, all);
  el.querySelector('#prsave')?.addEventListener('click', () => {
    if (!window.confirm('Save this reviewed commit in this browser for the next review?')) return;
    try { localStorage.setItem(key, p.commit); toast('Review checkpoint saved'); }
    catch { toast('Browser storage is unavailable.', 'error'); }
  });
  el.querySelector('#prscope')?.addEventListener('click', () => changes(el, repo, id, false, !full).catch(e => {
    if (e !== STALE) toast(e.message, 'error');
  }));
  el.querySelector('#prfresh').onclick = async ({ currentTarget: again }) => {
    again.disabled = true;
    try { await changes(el, repo, id, true, full); } catch (x) { if (x !== STALE) { again.disabled = false; toast(x.message, 'error'); } }
  };
}

export const prsPage = page('prs', (el, [repo, id, tab, at] = []) => (!repo || !id ? list(el) : tab === 'changes' ? changes(el, repo, id, false, !!at, at && decodeURIComponent(at)) : review(el, repo, id)));
