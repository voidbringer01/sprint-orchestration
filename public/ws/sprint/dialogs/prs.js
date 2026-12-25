import { agentPicker } from '../../../ui/agents.js';
import { state, esc, chip, btn, ext, get, post, dialog, toast, rerender, kn } from '../core.js';
import { fld, hint, fail } from './shared.js';
import { sessionDialog } from './session.js';
import { runDialog } from './runs.js';

export function reviewCleanupDialog(items) {
  const ok = items.filter(i => i.ok), skipped = items.filter(i => !i.ok);
  if (!items.length) { toast('Nothing to clean up'); return; }
  dialog({
    title: 'Clean up review worktrees', confirm: ok.length ? `Remove ${ok.length} worktree${ok.length > 1 ? 's' : ''}` : 'Close',
    body: `${ok.length ? `<p>Their pull requests are closed. Runs (local only; the saved reviews stay):</p>
      <pre class="cmd mono" style="max-height:240px;overflow:auto">${esc(ok.map(i => i.command).join('\n'))}</pre>
      ${hint('HQ asks the code host again first and leaves out a pull request that is open again. <code>git worktree remove</code> itself refuses a worktree with uncommitted files.')}` : ''}
      ${skipped.length ? `<p><b>Not cleaned up</b></p><ul class="flist">${skipped.map(i => `<li>${esc(i.name)} — ${esc(i.reason)}</li>`).join('')}</ul>` : ''}`,
    run: async () => {
      if (!ok.length) return true;
      const { results } = await post('/api/prs/cleanup', { names: ok.map(i => i.name) });
      const failed = results.filter(r => !r.ok);
      rerender();
      if (failed.length) throw new Error(`Removed ${results.length - failed.length}; not removed: ${failed.map(f => `${f.name} (${f.error})`).join('; ')}`);
      return `Removed ${results.length} review worktree${results.length > 1 ? 's' : ''}`;
    },
  });
}

export async function reviewPrDialog(p) {
  if (!p) return;
  let picker;
  try { picker = agentPicker(await get('/api/agents')); } catch (e) { fail(e); return; }
  const form = dialog({
    title: `Review with agent · ${p.repo} #${p.id}`, confirm: 'Start 2 sessions',
    body: `${picker.html}<p><b>${esc(p.title)}</b><br><span class="muted">${esc(p.author.name)} · <span class="mono">${esc(p.source)} → ${esc(p.destination)}</span></span></p>
      <p>Fetches both branches, checks the PR head out in <code>${esc(state.prs?.worktrees ?? 'the worktrees folder')}\\review-${esc(p.name)}</code> and opens two sessions there
        in Windows Terminal: <b>ponytail-review</b> and <b>code-review</b>, both on <code>origin/${esc(p.destination)}...HEAD</code>.
        Talk the findings through in each session. Nothing is posted to the pull request.</p>
      <label><input type="checkbox" name="paired" checked> Hold results until both verdicts arrive</label>
      ${fld('Optional case for the second reviewer only', '<textarea name="example" maxlength="1000"></textarea>')}
      <p class="hint">HQ withholds paired results. Both sessions share filesystem access. Keep sensitive examples out.</p>`,
    run: async f => {
      await post('/api/prs/review', { repo: p.repo, id: p.id, agent: picker.agent.id, paired: f.has('paired'), example: f.get('example') });
      return `Two review sessions for ${p.repo} #${p.id} opened in Windows Terminal`;
    },
  });
  picker.bind(form, a => { form.querySelector('[type=submit]').disabled = !a?.ready; });
}

/** The reviewer list of the dialog; `picked` = what you ticked or unticked yourself (uuid → checked). */
const reviewerList = (p, picked) => `${p.reviewers.map(r => `<label><input type="checkbox" name="reviewer" value="${esc(r.uuid)}" ${picked.get(r.uuid) ?? (r.isDefault || r.owns.length > 0) ? 'checked' : ''}>
    <span>${esc(r.name)} <span class="muted small">${esc([r.isDefault && 'default reviewer', r.owns.length && `owns ${r.owns.join(', ')}`].filter(Boolean).join(' · '))}</span></span></label>`).join('')
    || `<p class="muted small">Nobody to suggest. You can add people on ${esc(p.name)} afterwards.</p>`}`;
const reviewerNotes = p => [
  p.owners.length && hint(`Also own what this changes, but HQ cannot match them to a person on ${esc(p.name)}: ${p.owners.map(o => `<code>${esc(o.owner)}</code> (${esc(o.patterns.join(', '))})`).join(', ')}.`),
  ...p.reviewerProblems.map(x => `<p class="hint attn-text">${esc(x)}</p>`),
  p.reviewers.length && !p.knowsMe && hint(`${esc(p.name)} does not accept the author as a reviewer. Untick yourself if you are in the list.`),
].filter(Boolean).join('');

export async function createPrDialog(t, idx) {
  const key = kn(t.key);
  let p;
  try { p = await get(`/api/prs/create?key=${key}&repo=${idx}`); } catch (e) { return fail(e); }
  if (!p.configured) return fail(new Error(`${p.name} is not set up: Settings → Services.`));
  const left = [p.unpushed && `${p.unpushed} unpushed commit${p.unpushed > 1 ? 's' : ''}`, p.dirty && `${p.dirty} uncommitted change${p.dirty > 1 ? 's' : ''}`].filter(Boolean);
  const form = dialog({
    title: `Create pull request · ${p.repo}`, confirm: 'Create pull request',
    body: `${left.length ? `<p class="hint attn-text">Not in the pull request: ${left.join(' and ')} in your clone. Push first if ${p.unpushed + p.dirty > 1 ? 'they belong' : 'it belongs'} in it.</p>` : ''}
      <div class="dgrid two">${fld('From', `<input value="${esc(p.from)}" readonly>`)}
        ${fld('Into', `<input name="to" required list="pr-targets" autocomplete="off" value="${esc(p.to)}">`)}</div>
      <datalist id="pr-targets">${p.targets.map(b => `<option value="${esc(b)}">`).join('')}</datalist>
      ${fld('Title', `<input name="title" required maxlength="255" value="${esc(p.title)}">`)}
      ${fld('Description <span class="muted">(Markdown)</span>', `<textarea name="description" rows="12" maxlength="30000">${esc(p.description)}</textarea>`)}
      <div class="drow">${p.written ? hint(`Title and description are from <code>${esc(p.file)}</code>. Changes here are not saved to it.`)
        : `${btn('Write PR description', { ic: 'bot', sm: true, attrs: 'id="pr-write"' })}${btn('Draft in the background', { ic: 'pencil', sm: true, attrs: 'id="pr-draft"' })}${hint(`Nothing for this repo in <code>${esc(p.file)}</code> yet. An agent can write it from the plan and the branch.`)}`}</div>
      <fieldset class="pick-fields"><legend>Reviewers</legend><div id="pr-reviewers" class="pick-list"></div></fieldset>
      <div id="pr-notes" aria-live="polite"></div>
      ${hint(`Opened as you, for everyone who can see the repo; the reviewers are notified. Requires a token with write access.`)}`,
    run: async f => {
      const r = await post('/api/prs/create', { key, repo: idx, from: p.from, to: f.get('to'), title: f.get('title'), description: f.get('description'), reviewers: f.getAll('reviewer') });
      return `Created ${r.repo} #${r.id}`;
    },
  });
  const list = form.querySelector('#pr-reviewers'), picked = new Map();
  const showReviewers = d => { list.innerHTML = reviewerList(d, picked); form.querySelector('#pr-notes').innerHTML = reviewerNotes(d); };
  showReviewers(p);
  list.onchange = e => picked.set(e.target.value, e.target.checked);
  // Another target has another CODEOWNERS file and other changed files.
  form.elements.to.onchange = async e => {
    const to = e.target.value;
    if (!p.targets.includes(to)) return;
    try {
      const d = await state.ctx.api(`/api/prs/create?key=${key}&repo=${idx}&sprint=${state.n}&to=${encodeURIComponent(to)}`);
      if (form.isConnected && form.elements.to.value === to) showReviewers(d);
    } catch (x) { fail(x); }
  };
  form.querySelector('#pr-write')?.addEventListener('click', () => { form.querySelector('[value=cancel]').click(); sessionDialog(t, 'pr'); });
  form.querySelector('#pr-draft')?.addEventListener('click', () => { form.querySelector('[value=cancel]').click(); runDialog(t, { kind: 'describe', repo: idx }); });
}

const CHECK_CHIP = { passed: ['ok', 'ok', 'check'], failed: ['failed', 'attn', 'warn'], pending: ['not done yet', 'attn', 'history'], unknown: ['not known', 'attn', 'help'] };

export async function mergePrDialog(repo, id) {
  let p;
  try { p = await get(`/api/prs/merge?repo=${encodeURIComponent(repo)}&id=${id}`); } catch (e) { return fail(e); }
  const blocked = p.checks.some(c => c.blocking), open = p.checks.filter(c => c.state !== 'passed').map(c => c.text);
  const n = state => p.builds.filter(b => b.state === state).length;
  const builds = [n('FAILED') + n('STOPPED') && chip(`${n('FAILED') + n('STOPPED')} failed`, 'danger', 'warn'), n('INPROGRESS') && chip(`${n('INPROGRESS')} running`, 'attn', 'history'),
    n('SUCCESSFUL') && chip(`${n('SUCCESSFUL')} passed`, 'ok', 'check')].filter(Boolean).join('') || (p.statusError ? '' : chip('none'));
  const form = dialog({
    title: `Merge · ${repo} #${id}`, confirm: open.length && !blocked ? 'Merge anyway' : 'Merge', danger: open.length > 0,
    body: `<p>${ext(p.url, `<b>${esc(p.title)}</b>`)}<br><span class="muted mono">${esc(p.source)} → ${esc(p.destination)}</span></p>
      ${blocked ? `<p class="hint attn-text" role="alert">${esc(p.name)} does not allow this merge yet: see the checks marked “blocks”.</p>`
        : open.length ? `<p class="hint attn-text" role="alert">Not every check has passed. ${esc(p.name)} only warns about it and would merge.</p>` : ''}
      <ul class="flist">${p.checks.map(c => { const [word, tone, ic] = CHECK_CHIP[c.state]; return `<li>${chip(c.blocking ? `blocks · ${word}` : word, c.blocking ? 'danger' : tone, ic)} ${esc(c.text)}</li>`; }).join('')}</ul>
      <p class="chips">Approved by: ${p.approvals.map(a => chip(a, 'ok', 'check')).join('') || chip('nobody')}${p.changesRequested.map(a => chip(`${a} requested changes`, 'danger', 'warn')).join('')}</p>
      <p class="chips">Builds: ${builds}</p>
      ${p.statusError ? `<p class="hint attn-text">Could not read all approvals and builds: ${esc(p.statusError)}</p>` : ''}
      ${p.strategies.length ? fld('Strategy', `<select name="strategy">${p.strategies.map(s => `<option value="${esc(s.id)}">${esc(s.label)}</option>`).join('')}</select>`)
        : hint(`${esc(p.name)} did not say which strategies ${esc(p.destination)} allows, so it uses its default.`)}
      ${fld(`Commit message <span class="muted">(empty: ${esc(p.name)} writes one; not used when the strategy makes no commit)</span>`, '<textarea name="message" rows="3" maxlength="20000"></textarea>')}
      ${hint(`Merges into <code>${esc(p.destination)}</code> as you. HQ cannot undo it. The branch stays on ${esc(p.name)}. Requires a token with write access.`)}`,
    run: async f => {
      const r = await post('/api/prs/merge', { repo, id, version: p.version, accepted: open, strategy: f.get('strategy') ?? '', message: f.get('message') });
      return r.state === 'QUEUED' ? `${p.name} accepted the merge of ${repo} #${id} and does it later` : `Merged ${repo} #${id} into ${r.to}`;
    },
  });
  form.querySelector('[type=submit]').disabled = blocked;
}

const PR_DECISION = {
  approve: ['Approve', 'Approves the pull request'],
  'request-changes': ['Request changes', 'Marks the pull request <b>changes requested</b>'],
  decline: ['Decline', 'Closes the pull request'],
};

export function decidePrDialog(p, decision) {
  if (!p || !PR_DECISION[decision]) return;
  const [label, what] = PR_DECISION[decision];
  dialog({
    title: `${label} · ${p.repo} #${p.id}`, confirm: label, danger: decision === 'decline',
    body: `<p><b>${esc(p.title ?? '')}</b><br><span class="muted">${esc(p.author?.name ?? '')} · <span class="mono">${esc(p.source ?? '')} → ${esc(p.destination ?? '')}</span></span></p>
      <p>${what} as the signed-in user on the code host.</p>
      ${decision === 'approve' ? '<p>Revision <code>' + esc(p.commit ?? 'unknown') + '</code></p>' : ''}
      ${hint('Requires a token with write access.')}`,
    run: async () => { await post('/api/prs/decide', { repo: p.repo, id: p.id, decision, commit: p.commit }); return `${label}: ${p.repo} #${p.id}`; },
  });
}

export function postReviewDialog(rv) {
  dialog({
    title: `Post review · ${rv.repo} #${rv.id}`, confirm: 'Post comment',
    body: `<p>Posts this as <b>one comment</b> on the pull request, as you, for everyone who can see it:</p>
      <div class="quote mono" style="max-height:40vh;white-space:pre-wrap" tabindex="0">${esc(rv.comment)}</div>
      ${hint(`Requires a token with write access. Remove findings you disagree with first by editing <code>reviews\\${esc(rv.name)}.*.json</code>, or post nothing and write your own comment.`)}`,
    run: async () => { const r = await post('/api/prs/post', { repo: rv.repo, id: rv.id, text: rv.comment }); if (r.url) open(r.url, '_blank', 'noopener'); return `Review posted to ${state.prs?.host ?? 'Bitbucket'}`; },
  });
}
