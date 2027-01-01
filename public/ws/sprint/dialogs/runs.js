import { agentPicker } from '../../../ui/agents.js';
import { budgetLimits, budgetSteps, isOn } from '../../../shell/features.js';
import { isPrKey, ownPage } from '../../../shell/run-kind.js';
import { changesFiles, runCost } from '../runs.js';
import { runDialog as verifyTask } from '../tasks.js';
import { SEV } from '../prs.js';
import { requirementsHtml } from '../requirements.js';
import { state, esc, chip, btn, ext, get, post, dialog, toast, STALE, kn, tHref } from '../core.js';
import { fld, hint, fail, budgetNote } from './shared.js';
import { sessionDialog } from './session.js';
import { pendingReplies, openReply } from './replies.js';
import { guideDialog } from './guide.js';

/** Where a run is started and stopped; a run of a page has its own routes. */
const runPath = (key, kind) => (kind === 'guide' ? '/api/repos/guide/run' : kind === 'investigate' ? '/api/prod-errors/run' : kind === 'standup' ? `/api/${key}/run` : '/api/run');
const PR_RUN = '/api/prs/security';
const COMES_TO = { standup: 'The new wording comes to the page you started it from. Choose the Claude model in Settings → Agents.', guide: 'You read the answer on Repositories before anything is saved. Choose the Claude model in Settings → Agents.',
  investigate: 'The answer comes to this error on the Findings page. Choose the Claude model in Settings → Agents.' };

export function implementDialog(t) {
  const repos = t.repos.map((r, i) => ({ ...r, i })).filter(r => r.state.worktree);
  if (!repos.length) return fail(new Error('Create a ticket worktree in Repos first.'));
  const open = repo => runDialog(t, { kind: 'implement', repo });
  if (repos.length === 1) return open(repos[0].i);
  dialog({ title: 'Implement in the background', confirm: 'Preview run',
    body: fld('Worktree', '<select name="repo">' + repos.map(r => `<option value="${r.i}">${esc(r.name)} · ${esc(r.state.branch)}</option>`).join('') + '</select>'),
    run: f => { setTimeout(() => open(f.get('repo')), 0); },
  });
}

export async function budgetDialog(t) {
  let workspaces;
  try { ({ workspaces } = await get('/api/settings')); } catch (e) { return fail(e); }
  const own = workspaces.budgets?.[t.key] ?? {}, defaults = budgetLimits(workspaces);
  const fields = { ticketUsd: 'Ticket this sprint', ...budgetSteps };
  if (!isOn(state.ctx.settings, 'securityreview')) delete fields.security;
  dialog({
    title: 'Budgets · ' + t.key, confirm: 'Save budgets',
    body: hint('Amounts in USD. Leave a field empty to inherit the amount shown. The ticket total includes interactive sessions. Each step limit applies per background run.') +
      '<div class="dgrid two">' + Object.entries(fields).map(([id, label]) =>
        fld(label, '<input type="number" min="0" step="0.01" name="' + id + '" value="' + esc(own[id] ?? '') +
          '" placeholder="' + (defaults.stepUsd[id] ?? defaults.ticketUsd) + '">')).join('') + '</div>' +
      hint('Zero disables a step. A zero ticket budget uses the background-only limit. Automatic writes require approval in Automate steps. After changing automatic run limits, review and save the pipeline again.'),
    run: async f => {
      const hidden = Object.entries(own).filter(([id]) => !Object.hasOwn(fields, id));
      const limits = Object.fromEntries(Object.keys(fields).filter(id => f.get(id) !== '').map(id => [id, Number(f.get(id))]).concat(hidden));
      await post('/api/settings', { workspaces: { budgets: { [t.key]: Object.keys(limits).length ? limits : null } } });
      return 'Budgets saved for ' + t.key;
    },
  });
}

const RUN_LOCAL = { triage: ' that the build did not have', suggest: ' that the pull request does not have', review: ', and the review includes that', security: ', and the review includes that', describe: '. Only what is committed goes into the description' };
/** A headless run for a ticket: shows the whole prompt and command before it starts. what = { kind: 'triage', 'review', 'security' or 'describe', repo: index }, { kind: 'security', repo: folder, pr } or { kind: 'suggest', repo: folder, pr, comment }. */
export async function runDialog(t, what) {
  const own = ownPage(what.kind), ofPr = what.kind === 'security' && what.pr != null, path = ofPr ? PR_RUN : runPath(t.key, what.kind);
  const key = kn(t.key), usd = n => `$${n.toFixed(2)}`;
  let r;
  try { r = await get(`${path}?key=${key}&${new URLSearchParams(what)}`); } catch (e) { return fail(e); }
  if (!r.configured) return fail(new Error('Turn on an agent and background runs in Settings → Agents.'));
  if (ofPr) t = { key: r.key };
  const write = changesFiles(what);
  const local = [r.unpushed && `${r.unpushed} unpushed commit${r.unpushed > 1 ? 's' : ''}`, r.dirty && `${r.dirty} uncommitted change${r.dirty > 1 ? 's' : ''}`].filter(Boolean);
  const picker = agentPicker(r);
  const form = dialog({
    title: r.about, confirm: 'Start in the background',
    body: `${picker.html}
      ${r.pause ? '<p class="hint attn-text" role="alert">Three attempts failed the same way on this revision. Pause and review the last run in Sessions, or add new evidence before retrying.</p>' : ''}
      ${!write && local.length ? `<p class="hint attn-text">The worktree has ${local.join(' and ')}${RUN_LOCAL[what.kind]}. The agent reads the files as they are now.</p>` : ''}
      ${r.outdated ? `<p class="hint attn-text">${what.kind === 'suggest' ? 'The pull request' : 'The branch on origin'} has commits that the worktree does not have. Pull them first, or the agent reads older files.</p>` : ''}
      ${what.kind === 'standup' ? fld('What should be different? <span class="muted">(optional, added to the prompt)</span>', '<input name="wish" maxlength="500" placeholder="Shorter, more casual">') : ''}
      ${fld('Prompt', `<textarea name="prompt" rows="12" required maxlength="40000">${esc(r.prompt)}</textarea>`)}
      <p class="hint muted" style="overflow-wrap:anywhere">Runs in <code>${esc(r.folder)}</code>, with the prompt as input:</p><pre class="cmd mono" style="word-break:normal" id="run-command"></pre>
      ${r.interrupted ? '<p>Previous head → current head → plan → tracker</p><p class="mono">' + esc(r.recovery) + '</p><label><input type="checkbox" required name="checkedWriter"> I checked the ticket, branch and interrupted process. It has stopped and another write is safe.</label>' : ''}
      ${hint(`Model · <span id="run-model"></span> · Up to ${usd(r.runUsd)} per run · ${own ? '' : `${usd(Math.max(0, r.ticketLimit - r.spentTicket))} left for ${esc(t.key)} · `}${usd(Math.max(0, r.dayUsd - r.spentToday))} left today`)}
      <p class="hint" id="provider-limit"></p><label hidden><input type="checkbox" name="checkedQuota" required disabled> I checked the provider limit and want to retry this run once.</label><p class="hint" id="run-range"></p>
      ${budgetNote(t.key, r.usage, 'Its sessions and background runs count together.')}
      ${r.confirmation ? `<p class="hint attn-text">${esc(r.blocked)} Projected maximum including this run · ${own ? '' : `${usd(r.spentTicket + r.runUsd)} of ${usd(r.ticketLimit)} for ${esc(t.key)} · `}${usd(r.spentToday + r.runUsd)} of ${usd(r.dayUsd)} today.</p>
        <label><input type="checkbox" name="checkedBudget" required> Allow this run to exceed the budget. Reserve up to ${usd(r.runUsd)} for this run only. Keep budget settings unchanged.</label>` : ''}
      <p class="hint attn-text" id="run-blocked"></p>
      ${hint(`${write ? 'Claude Code can change files in this folder. Review the diff before committing. Nothing is pushed or posted.' : 'The agent can only read files. It cannot change or post anything.'} <span id="run-stop"></span> ${own ? COMES_TO[what.kind] : isPrKey(t.key) ? 'The answer comes to the changes of this pull request and to Agents.' : `The answer comes to the Sessions tab of ${esc(t.key)}.`}`)}`,
    run: async f => {
      const started = await post(path, { key, ...what, asked: r.asked, confirmBudget: f.has('checkedBudget') && r.confirmation, confirmQuota: f.has('checkedQuota') && picker.agent.quotaRetry, recovery: r.recovery, confirmInterrupted: f.has('checkedWriter') && r.interrupted, folder: r.folder, branch: r.branch, before: r.before, agent: picker.agent.id, url: r.url, about: r.about, model: picker.agent.model, runUsd: r.runUsd,
        prompt: f.get('prompt') + (f.get('wish')?.trim() ? `\n\nAlso: ${f.get('wish').trim()}` : '') });
      if (what.kind === 'rework') pendingReplies.add(started.id);
      return `${r.about} started: HQ tells you when it is ready`;
    },
  });
  picker.bind(form, a => {
    form.querySelector('#run-command').textContent = a.command;
    form.querySelector('#provider-limit').textContent = a.quota || 'Provider quota unknown';
    const retry = form.elements.checkedQuota;
    retry.checked = false;
    retry.disabled = retry.parentElement.hidden = !a.quotaRetry;
    const estimates = a.id === 'claude' && r.ranges?.map(x =>
      x.kind + ' ' + usd(x.low) + '–' + usd(x.high) + ' (' + x.count + ' runs, ' + (x.fits ? 'within remaining budget' : 'may exceed budget') + ')');
    form.querySelector('#run-range').textContent = estimates?.length ? 'Recent costs · ' + estimates.join(' · ') + '. Launch still reserves the full limit.' : 'Cost estimate unknown';
    form.querySelector('#run-model').textContent = a.model || 'CLI default';
    const block = r.confirmation ? a.manualBlock : a.blocked;
    if (form.elements.checkedBudget) form.elements.checkedBudget.checked = false;
    form.querySelector('#run-blocked').textContent = block;
    form.querySelector('#run-stop').textContent = a.stopsAtLimit ? `It stops after ${r.minutes} minutes or at the run limit.`
      : `It stops after ${r.minutes} minutes. ${a.name} cannot stop at an amount and reports no cost, so the whole run limit counts.`;
    form.querySelector('[type=submit]').disabled = !a.ready || !!block;
  });
}

export function stopRunDialog(r) {
  if (!r || r.finishedAt) return;
  dialog({
    title: 'Stop background run?', confirm: 'Stop run', cancel: 'Keep running',
    body: `<p>${esc(r.about)}</p>
      ${hint('HQ will mark this run as failed. Because the actual cost is unknown, the full run limit counts toward your budgets.')}`,
    run: async () => {
      const pr = isPrKey(r.key);
      await post(`${pr ? PR_RUN : runPath(r.key, r.kind)}/stop`, { key: pr ? r.key : kn(r.key), id: r.id, sprint: null });
      return 'Background run stopped';
    },
  });
}

const runNote = r => hint(changesFiles(r) ? 'This run could change files. Review the worktree before committing.' : `From reading the files at ${r.commit ? `commit <code>${esc(r.commit.slice(0, 12))}</code>` : 'that time'}, without running anything. Nothing was changed. ${r.url ? ext(r.url, r.pr ? 'Open the pull request' : 'Open the build') : ''}`);

function findingsDialog(r) {
  const { summary, findings } = r.review, session = findings.length > 0 && !isPrKey(r.key);
  const form = dialog({
    title: r.about, confirm: session ? 'Fix in session' : 'Copy answer', cancel: 'Close',
    body: `<p>${esc(summary)}</p>${requirementsHtml(r.review)}
      ${findings.length ? `<div class="pick-list" style="max-height:50vh">${findings.map((f, i) => `<label><input type="checkbox" name="finding" value="${i}" checked><span>${chip(f.severity, SEV[f.severity])} ${f.category ? esc(f.category) : ''}
        <span class="mono xs">${esc(f.file)}${f.line == null ? '' : `:${f.line}`}</span><br>${esc(f.issue).replaceAll('\n', '<br>')}${f.suggested_fix ? `<br><span class="muted">Fix: ${esc(f.suggested_fix)}</span>` : ''}</span></label>`).join('')}</div>
        ${session ? hint('Opens the session dialog with the ticked findings in its prompt. Nothing starts before you confirm there.') : ''}
        ${isOn(state.ctx.settings, 'findings') ? `${btn('Save ticked for later', { attrs: 'id="save-findings"', sm: true })}${hint('Keeps them in the findings inbox (<code>findings/</code> in the HQ folder). The ticket does not change.')}` : ''}` : `<p>${chip('no findings', 'ok', 'check')}</p>`}
      ${runNote(r)}`,
    run: async f => {
      if (!session) { await navigator.clipboard.writeText(r.result); return 'Answer copied'; }
      const picked = f.getAll('finding').join(',');
      setTimeout(() => sessionDialog({ key: r.key }, 'review', `&run=${encodeURIComponent(r.id)}&findings=${picked}`), 0);
    },
  });
  const later = form.querySelector('#save-findings');
  if (findings.length) form.addEventListener('change', () => {
    const none = !form.querySelector('[name=finding]:checked');
    form.querySelector('[type=submit]').disabled = session && none;
    if (later) later.disabled = none;
  });
  if (later) later.onclick = async () => {
    later.disabled = true;
    try {
      const { saved, repeats } = await post('/api/findings/run', { key: isPrKey(r.key) ? r.key : kn(r.key), run: r.id, picked: new FormData(form).getAll('finding').map(Number) });
      toast(`Saved ${saved} for later${repeats ? `, ${repeats} already there` : ''}`);
    } catch (e) { later.disabled = false; fail(e); }
  };
}

async function prTextDialog(r) {
  let now;
  try { now = await state.ctx.api(`/api/prs/text?key=${kn(r.key)}&repo=${encodeURIComponent(r.repo)}`); } catch (e) { return fail(e); }
  dialog({
    title: r.about, confirm: 'Save', cancel: 'Close',
    body: `${fld('Title', `<input name="title" required maxlength="255" value="${esc(r.pr?.title ?? '')}">`)}
      ${fld('Description <span class="muted">(Markdown)</span>', `<textarea name="description" rows="14" maxlength="30000">${esc(r.pr?.description ?? r.result)}</textarea>`)}
      ${hint(`Writes the part of <b>${esc(now.folder)}</b> in <code>${esc(now.file)}</code>; <b>Create PR</b> starts with it. The parts of other repos stay.`)}
      ${now.text ? `<details><summary class="attn-text">Replaces the text that is there now</summary><div class="quote mono">${esc(`${now.text.title ?? ''}\n\n${now.text.description}`.trim())}</div></details>` : ''}
      ${runNote(r)}`,
    run: async f => {
      await post('/api/prs/text', { sprint: null, key: kn(r.key), repo: r.repo, title: f.get('title'), description: f.get('description'), expect: now.text });
      return `Saved to ${now.file}`;
    },
  });
}

export function runResultDialog(r) {
  if (!r) return;
  if (r.kind === 'guide' && r.ok) return guideDialog(r.repo);
  if (r.review) return findingsDialog(r);
  if (r.kind === 'describe') return prTextDialog(r);
  const next = r.canWrite ? (r.kind === 'triage' ? 'Fix it in the background' : 'Apply in the background') : r.kind === 'rework' && r.ok && r.changed?.length ? 'Review reply' : '';
  const form = dialog({
    title: r.about, confirm: 'Copy answer', cancel: 'Close',
    body: `<div class="quote${r.kind === 'suggest' ? ' mono' : ''}" style="max-height:60vh" tabindex="0">${esc(r.result || r.error)}</div>
      ${r.comparison || r.delegation ? `<p>${runCost(r)} · <a href="${tHref(r.key, 'repos')}" id="see-changes">${r.delegation ? 'Delegated work' : 'Review comparison'}</a></p>` :
        changesFiles(r) ? `<p>Cost ${runCost(r)} · <a href="${tHref(r.key, 'changes')}" id="see-changes">See the changes</a></p>
        <pre class="cmd">${esc(r.changed?.join('\n') ?? 'Status unavailable') || 'No files changed'}</pre>` : ''}
      ${r.repairTree && r.ok ? '<p>Review, commit and push the exact repair yourself. Check for the same CI job on that commit. Starting a new build requires confirmation.</p><button type="button" id="verify-ci" class="k-btn">Check original CI job again</button><p role="status" id="ci-result"></p>' : ''}
      ${r.repairOf && r.ok ? '<button type="button" id="verify-repair" class="k-btn">Run a separate local task</button>' : ''}
      ${next ? `<button type="button" id="follow-run" class="k-btn">${next}</button>` : ''}
      ${['review', 'security'].includes(r.kind) && r.ok ? '<p class="hint attn-text">The answer is not the list of findings that was asked for, so HQ shows it as it is.</p>' : ''}
      ${runNote(r)}`,
    run: async () => { await navigator.clipboard.writeText(r.result || r.error); return 'Answer copied'; },
  });
  const close = () => form.querySelector('[value=cancel]').click();
  form.querySelector('#see-changes')?.addEventListener('click', close);
  form.querySelector('#verify-ci')?.addEventListener('click', async () => {
    try {
      const check = confirmSha => post('/api/run/recheck', { key: kn(r.key), id: r.id, confirmSha });
      let result = await check();
      if (result.candidate && window.confirm('Start the original CI job once? This can consume CI minutes.\n' + r.job + ' · ' + (r.workflow ?? r.build) + '\n' + r.branch + ' · ' + result.candidate))
        result = await check(result.candidate);
      form.querySelector('#ci-result').textContent = result.verdict
        ? 'Build #' + result.build + ' at ' + result.sha + ' · ' + (result.verdict === 'green' ? 'passed' : 'failed again. Stop and investigate.')
        : result.requested ? 'Rerun reserved for ' + result.requested + '. Check CI before taking further action.'
          : 'No matching completed check yet. Check the clean branch, repaired files, push and CI status.';
    } catch (e) { fail(e); }
  });
  form.querySelector('#verify-repair')?.addEventListener('click', async () => {
    try {
      const { repos } = await get('/api/tasks?key=' + kn(r.key));
      const row = repos.find(x => x.name === r.repo && x.branch === r.branch && x.head === r.before);
      if (!row?.choices.length) return fail(new Error('No matching task or the branch changed. Check Repos before verifying.'));
      const rows = row.receipts ?? [];
      if (rows.some(x => x.repair === r.id)) return fail(new Error('Verification already attempted. See Repos for the result.'));
      const failed = rows.find(x => x.state === 'failed' && x.task !== 'audit' && x.commandId && x.head === r.before &&
        x.ended <= Date.parse(r.startedAt) && rows.find(y => y.task === x.task && y.head === x.head)?.id === x.id);
      if (failed) {
        row.choices = row.choices.filter(c => c.id === failed.task);
        if (!row.choices.length) return fail(new Error('The original check is unavailable.'));
        row.retry = { retryOf: failed.id, repair: r.id };
      }
      const preferred = failed?.task ?? row.required?.find(c => c.state !== 'passed')?.task;
      row.choices.sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred));
      close();
      if (await verifyTask(r.key, row)) location.hash = tHref(r.key, 'repos');
    } catch (e) { if (e !== STALE) fail(e); }
  });
  form.querySelector('#follow-run')?.addEventListener('click', () => {
    close();
    if (r.kind === 'rework') openReply(r);
    else runDialog(r, { kind: r.kind === 'triage' ? 'fixbuild' : 'rework', from: r.id });
  });
}
