import { esc, chip, icon, ext, ago, STAGES, STAGE_HELP } from './core.js';

export const DOT = { SUCCESS: 'ok', FAILURE: 'danger', UNSTABLE: 'danger', ABORTED: '', RUNNING: 'attn',
  SUCCESSFUL: 'ok', FAILED: 'danger', STOPPED: 'danger', INPROGRESS: 'attn' };
export const WORD = { SUCCESS: 'passed', FAILURE: 'failed', UNSTABLE: 'unstable', ABORTED: 'aborted', RUNNING: 'running',
  SUCCESSFUL: 'passed', FAILED: 'failed', STOPPED: 'stopped', INPROGRESS: 'running' };
const PR_STATE = { OPEN: ['open', 'ok'], MERGED: ['merged', ''], DECLINED: ['declined', 'danger'], SUPERSEDED: ['superseded', ''] };

export const stageLabel = s => `<span class="stage" title="${esc(STAGE_HELP[s])}"><i class="sw s-${s}"></i>${esc(s)}</span>`;
export const stepper = s => `<div class="stepper" aria-hidden="true">${STAGES.slice(1).map((x, i) =>
  `<i class="${STAGES.indexOf(s) > i ? 's-' + s : ''}"></i>`).join('')}</div>`;
export const legend = () => `<div class="legend" aria-label="Stage legend">${STAGES.map(s =>
  `<span title="${esc(STAGE_HELP[s])}"><i class="sw s-${s}"></i>${s}</span>`).join('')}</div>`;

export function stageBar(repos, summary = '') {
  if (!repos.length) return '<span class="muted">—</span>';
  const count = Object.fromEntries([...STAGES, 'error'].map(s => [s, repos.filter(r => r.stage === s).length]));
  const order = ['merged', 'pushed', 'commits', 'branch', 'planned', 'error'].filter(s => count[s]);
  const tip = repos.map(r => `${r.name}: ${r.stage}${r.dirty ? ` (${r.dirty} uncommitted)` : ''}${r.planned ? '' : ' — not in plan'}`).join('\n');
  return `<div title="${esc(tip)}">
    <div class="sbar" role="img" aria-label="${esc(order.map(s => `${count[s]} ${s}`).join(', '))}">${order.map(s =>
      `<i class="s-${s}" style="width:${(count[s] / repos.length) * 100}%"></i>`).join('')}</div>
    <div class="ssum">${order.map(s => `${count[s]} ${s}`).join(' · ')}${summary ? ' · ' + esc(summary) : ''}</div></div>`;
}

export function remoteStatuses(repos) {
  const prs = repos.flatMap(r => r.prs ?? []), ci = repos.map(r => r.ci).filter(Boolean);
  const n = (list, ...st) => list.filter(x => st.includes(x)).length;
  const [open, merged, failed, running, passed] = [n(prs, 'OPEN'), n(prs, 'MERGED'), n(ci, 'FAILED', 'STOPPED'), n(ci, 'INPROGRESS'), n(ci, 'SUCCESSFUL')];
  const rv = repos.map(r => r.review).filter(Boolean);
  const comments = rv.reduce((a, r) => a + (r.comments ?? 0), 0);
  const summary = [[open, 'open'], [merged, 'merged']].flatMap(([count, state]) =>
    count ? [`${count} PR${count > 1 ? 's' : ''} ${state}`] : []).join(' · ');
  return { summary, badges: {
    open: open && chip(`${open} PR${open > 1 ? 's' : ''} open`, 'ok', 'branch'),
    merged: merged && chip(`${merged} PR${merged > 1 ? 's' : ''} merged`, '', 'branch'),
    failed: failed && chip(`CI: ${failed} failed`, 'danger', 'warn'),
    running: running && chip(`CI: ${running} running`, 'attn', 'history'),
    passed: passed && !failed && chip(`CI: ${passed} passed`, 'ok', 'check'),
    changes: rv.some(r => r.changes) && chip('changes requested', 'danger', 'warn'),
    conflicts: rv.some(r => r.conflicts) && chip('merge conflicts', 'danger', 'warn'),
    comments: comments && chip(`${comments} PR comment${comments > 1 ? 's' : ''}`, 'attn', 'message'),
  } };
}

export function remoteChips(repos) {
  const out = Object.values(remoteStatuses(repos).badges).filter(Boolean);
  return out.length ? `<div class="chips">${out.join('')}</div>` : '';
}

function reviewChips(p) {
  return [
    p.approvals?.length ? `<span title="${esc(`Approved by ${p.approvals.join(', ')}`)}">${chip(`${p.approvals.length} approved`, 'ok', 'check')}</span>` : '',
    p.changesRequested?.length ? `<span title="${esc(`Changes requested by ${p.changesRequested.join(', ')}`)}">${chip('changes requested', 'danger', 'warn')}</span>` : '',
    p.comments ? chip(`${p.comments} comment${p.comments > 1 ? 's' : ''}`, 'attn', 'message') : '',
    p.conflicts ? chip(`${p.conflicts} merge conflict${p.conflicts > 1 ? 's' : ''}`, 'danger', 'warn') : '',
    !p.approvals?.length && !p.changesRequested?.length && !p.comments ? chip(`no review yet${p.reviewers?.length ? ` · ${p.reviewers.length} reviewers` : ''}`) : '',
  ].join('');
}

export function prPart(rm, configured) {
  if (rm.status?.error) return chip(rm.status.error, 'danger', 'warn');
  const prs = (rm.status?.prs ?? []).slice(0, 1).map(p => `<span class="chips inline">${ext(p.url,
      `<span title="${esc(`${p.title}${p.reviewers?.length ? `\nReviewers: ${p.reviewers.join(', ')}` : ''}`)}">${chip(`PR #${p.id} ${PR_STATE[p.state]?.[0] ?? p.state}`, PR_STATE[p.state]?.[1] ?? '', 'branch')}</span>`)}
    ${p.state === 'OPEN' ? reviewChips(p) : ''}</span>`);
  return prs.join('') || ext(rm.links.newPr, chip(rm.status ? 'no PR — create one' : 'Create PR', '', 'branch'))
    + (rm.status || configured ? '' : '<span class="muted small" title="Settings → Services → Code host"> PR status needs a code host token (Settings)</span>');
}

const pill = (href, dot, text, title) => `<${href ? `a href="${esc(href)}" target="_blank" rel="noopener"` : 'span'} class="jenkins" title="${esc(title)}">
  <i class="dot ${dot}" role="img" aria-label="${esc(text)}"></i>${icon('jenkins')}<span>${esc(text)}</span></${href ? 'a' : 'span'}>`;

export function jenkinsPill(rm, configured) {
  const j = rm.jenkins, l = j?.last, b = rm.status?.builds?.[0];
  if (l?.number) return pill(l.url ?? j.job, DOT[l.state] ?? '', `#${l.number} ${WORD[l.state] ?? l.state}`, `${l.name ?? 'CI'} #${l.number}: ${WORD[l.state] ?? l.state} ${ago(l.at)} — opens the build`);
  if (b) {
    const label = `${String(b.name || 'build').split('/').pop()}${b.on === 'merge' ? ' (after merge)' : b.on === 'pr' ? ' (PR)' : ''}`;
    return pill(b.url, DOT[b.state] ?? '', label, `CI ${b.name}: ${WORD[b.state] ?? b.state} ${ago(b.at)}`);
  }
  if (j) return pill(j.job, '', l?.error ? 'status error' : l?.none ? 'no build yet' : 'branch job',
    l?.error ?? (l?.none ? 'CI has no build of this branch yet' : configured ? 'CI branch job' : 'CI branch job — build status needs credentials (Settings → Builds)'));
  return pill(null, '', 'no pipeline', 'No CI job set for this repo (Settings → Builds)');
}

export function remoteCell(r, t) {
  const rm = r.remote;
  if (!rm) return `<span class="muted" title="${r.state.branch ? `branch not pushed, or origin is not on ${t.codeHost ?? 'Bitbucket'}` : 'no branch yet'}">—</span>`;
  return `<div>${jenkinsPill(rm, t.jenkins)}</div><div class="chips">${prPart(rm, t.bitbucket)}</div>
    <div class="small" style="margin-top:6px">${ext(rm.links.branch, `Branch on ${esc(t.codeHost ?? 'Bitbucket')} ${icon('ext', 'sm')}`)}</div>`;
}

export const remoteInline = (r, t) => (r.remote ? `${jenkinsPill(r.remote, t.jenkins)}${prPart(r.remote, t.bitbucket)}` : '');

export function renderPatch(patch, label, files, annotate = false) {
  let fileNo = -1;
  let before = 0, after = 0;
  return patch.split('\n').map(line => {
    if (line.startsWith('diff --git')) {
      fileNo++;
      before = after = 0;
      return `<div class="fh" id="f-${label}-${fileNo}">${esc(files[fileNo]?.file ?? line.replace(/^diff --git a\/(\S+) b\/.*/, '$1'))}</div>`;
    }
    if (!before && !after && /^(index |--- |\+\+\+ |new file|deleted file|similarity|rename )/.test(line)) return '';
    const cls = line.startsWith('@@') ? 'lh' : line.startsWith('+') ? 'la' : line.startsWith('-') ? 'ld' : '';
    const range = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (range) { before = Number(range[1]); after = Number(range[2]); }
    else if (annotate && (before || after) && /^[ +\-]/.test(line) && files[fileNo]) {
      const number = cls === 'ld' ? before : after;
      if (cls !== 'la') before++;
      if (cls !== 'ld') after++;
      return `<span class="l ${cls}"><button type="button" class="k-btn sm" title="Add a line note" data-note-file="${esc(files[fileNo].file)}" data-part="${label}" data-side="${cls === 'ld' ? 'old' : 'new'}" data-line="${number}">${number} +</button> ${esc(line)}</span>`;
    }
    return `<span class="l ${cls}">${esc(line) || ' '}</span>`;
  }).join('');
}
