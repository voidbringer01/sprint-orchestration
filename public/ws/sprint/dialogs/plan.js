import { isOn } from '../../../shell/features.js';
import { asksWrongResult } from '../criteria.js';
import { boundaryCases, readLimit } from '../boundary.js';
import { briefChange } from '../brief.js';
import { draftId, state, esc, inlineMd, get, post, dialog, toast, STATUSES, kn } from '../core.js';
import { fld, hint, fail } from './shared.js';

const statusNote = s => String(s ?? '').split(/\s+[—–-]\s+/).slice(1).join(' — ');

export function statusDialog(t, preset) {
  const current = t.plan?.status ?? '';
  dialog({
    title: `Set status · ${t.key}`, confirm: 'Save status',
    body: `${fld('Status', `<select name="status">${STATUSES.map(s => `<option ${s === (preset ?? current) ? 'selected' : ''}>${s}</option>`).join('')}</select>`)}
      ${fld('Note in the sprint README <span class="muted">(optional, after “—”)</span>', `<input name="note" value="${esc(statusNote(t.readmeStatus))}" maxlength="200">`)}
      ${hint(`Writes the <code>Status:</code> line of <code>${esc(t.planPath)}</code> and the ticket's row in the sprint README.${isOn(state.ctx.settings, 'tracker') ? ' The status in the issue tracker stays as it is.' : ''}`)}`,
    run: async f => {
      await post('/api/ticket/status', { key: kn(t.key), status: f.get('status'), note: f.get('note'), expect: t.plan ? current : null });
      return `${t.key} → ${f.get('status')}`;
    },
  });
}

/** From the board, which knows only a ticket's key; without a status the dialog starts at the current one. */
export async function moveDialog(key, status) {
  try { statusDialog(await get(`/api/ticket?key=${kn(key)}`), status); } catch (e) { fail(e); }
}

export function workflowMarkDialog(t, id, mark) {
  const s = id === 'release' ? { label: 'Release confirmation' } : t.workflow.steps.find(x => x.id === id);
  dialog({
    title: `${mark ? (mark === 'done' ? 'Mark done' : 'Skip') : 'Undo'} · ${s.label} · ${t.key}`, confirm: mark === 'skipped' ? 'Skip step' : mark ? 'Mark done' : 'Undo',
    body: `<p>${mark === 'done' ? `The workflow of ${esc(t.key)} counts <b>${esc(s.label)}</b> as done.`
      : mark ? `The workflow of ${esc(t.key)} skips <b>${esc(s.label)}</b>.` : `<b>${esc(s.label)}</b> counts as done again only when HQ sees it done.`}</p>
      ${id === 'testplan' && mark === 'skipped' ? '<label>Reason for deferring tests<input name="reason" maxlength="300"></label>' : ''}
      ${hint(`Writes <code>workflows/${esc(t.key)}.json</code> in the HQ folder. Nothing else changes.`)}`,
    run: async f => { await post('/api/workflow/mark', { key: kn(t.key), step: id, state: mark, reason: f.get('reason') }); return `${s.label}: ${mark ?? 'mark taken away'}`; },
  });
}

export function workflowRunDialog(t, id, index) {
  const s = t.workflow.steps.find(x => x.id === id), a = s.actions.find(x => x.index === index);
  dialog({
    title: `${a.label} · ${t.key}`, confirm: 'Run',
    body: `<p>${esc(a.shows || 'The step script does not say what it does.')}</p>
      ${hint(`A script of the <b>${esc(s.label)}</b> step, from <code>adapters/workflow/${esc(id)}.mjs</code> in the HQ folder. It runs inside HQ with HQ's rights.`)}`,
    run: async () => { const r = await post('/api/workflow/run', { key: kn(t.key), step: id, action: index }); return r.text; },
  });
}

export function answerDialog(key, q) {
  dialog({
    title: `${q.review ? 'Review answer' : 'Answer'} · ${key}`, confirm: 'Save answer',
    body: `<div class="quote" style="max-height:180px">${inlineMd(q.text)}</div>
      ${fld('Answer', `<textarea name="answer" rows="5" required maxlength="4000">${esc(state.answers.get(draftId(q)) || (q.review?.answer ?? ''))}</textarea>`)}
      ${q.review ? hint('The Goal or the Acceptance criteria changed since this answer; the History tab of the ticket shows how. Save it again if it still holds, or write the new one. Until then the question stays open.') : ''}
      ${hint(`${q.review ? 'Adds' : 'Ticks the question and adds'} <code>ANSWERED (${q.scope ? `scope ${esc(q.scope)}, ` : ''}${new Date().toLocaleDateString('sv-SE')}): …</code> under it in the plan.`)}`,
    run: async f => {
      await post('/api/ticket/answer', { key: kn(key), index: q.index, expect: q.text, scope: q.scope, answer: f.get('answer') });
      state.answers.delete(draftId(q));
      return 'Answer saved to the plan';
    },
  });
}

export function askDialog(t) {
  dialog({
    title: `Ask a question · ${t.key}`, confirm: 'Add question',
    body: `${fld('What is unclear?', '<textarea name="text" rows="3" required maxlength="800" placeholder="Export which orders: the page on screen or all that match?"></textarea>')}
      ${fld('Who to ask <span class="muted">(optional)</span>', '<input name="who" maxlength="80">')}
      ${hint(`Adds <code>- [ ] … Who to ask: …</code> to the Open questions of <code>${esc(t.planPath)}</code>. Nothing is sent to anyone.`)}`,
    run: async f => {
      const who = f.get('who').trim();
      await post('/api/ticket/question', { key: kn(t.key), text: f.get('text').trim() + (who ? ` Who to ask: ${who}.` : '') });
      return 'Question added to the plan';
    },
  });
}

const reopens = t => (t.plan.scope && t.plan.questions.some(q => !q.open && q.text.includes('ANSWERED (scope ')) ? ' It changes the scope, so the answered questions of this ticket come back for review.' : '');

const BRIEF_EDIT = {
  replace: 'Replaces the earlier text with the new one',
  remove: 'Removes the earlier text',
  add: 'Adds the new text and leaves every line that is there as it is',
};

export function briefDialog(t, source, id, action) {
  const c = source.changes.find(x => x.id === id), accept = action === 'accept';
  dialog({
    title: `${accept ? 'Accept into the plan' : 'Keep the plan'} · ${t.key}`, confirm: accept ? 'Change the plan' : 'Keep the plan',
    body: `${briefChange(c)}
      ${hint(accept ? `${BRIEF_EDIT[c.how]}, in <code>${esc(source.planPath)}</code>. Nothing else in the plan changes, so check that its criteria and steps still fit.${reopens(t)}`
        : 'The plan stays as it is. HQ hides this change on this ticket until the brief says something else.')}
      ${hint(`HQ notes the decision in <code>product/ideas/${esc(source.id)}.md</code>.`)}
      ${accept && c.checked && t.criteria.length ? hint('The check recorded under this line was made for the old text. It stays in the plan: check it again.') : ''}`,
    run: async () => {
      await post(`/api/product/source/${encodeURIComponent(t.key)}/${action}`, { id, how: c.how });
      return accept ? 'The plan has the change' : 'The plan stays as it is';
    },
  });
}

export function exclusionDialog(t, index) {
  const c = t.criteria[index], ask = asksWrongResult(c, t.done);
  dialog({
    title: `Must exclude · ${t.key}`, confirm: 'Add to the plan',
    body: `<div class="quote">${inlineMd(c.text)}</div>
      ${ask ? fld('Which wrong result would still meet this criterion?', '<input name="text" required maxlength="500" placeholder="e.g. 86 copies of the first order">')
        : fld('A result that meets this criterion must not contain', '<input name="text" required maxlength="500" placeholder="e.g. Hidden columns">')}
      ${hint(`Adds <code>- Must exclude: …</code> under the criterion in <code>${esc(t.planPath)}</code>. Agent sessions, test plans and reviews get the line.${reopens(t)}`)}`,
    run: async f => {
      await post('/api/ticket/exclusion', { key: kn(t.key), criterion: index, expect: c.text, text: f.get('text') });
      return 'Added to the plan';
    },
  });
}

export function exclusionCheckDialog(t, index, at) {
  const c = t.criteria[index], x = c.exclusions[at];
  dialog({
    title: `Check · ${t.key}`, confirm: 'Save check',
    body: `<div class="quote">${c.text ? `${inlineMd(c.text)}<br>` : ''}<b>Must exclude:</b> ${inlineMd(x.text)}</div>
      ${fld('Does the result contain it?', '<select name="result" required><option value="">Choose…</option><option value="violated">Yes, this is a violation</option><option value="clear">No, I checked and did not find it</option></select>')}
      ${fld('What you checked and what you saw', '<textarea name="note" rows="3" required maxlength="500"></textarea>')}
      ${hint(`HQ does not check the result itself. This adds <code>- VIOLATED (by hand, date): …</code> or <code>- CLEAR (by hand, date): …</code> under the line in <code>${esc(t.planPath)}</code>. The last check counts.`)}`,
    run: async f => {
      await post('/api/ticket/exclusion/check', { key: kn(t.key), criterion: index, exclusion: at, expect: { criterion: c.text, exclusion: x.text }, result: f.get('result'), note: f.get('note') });
      return 'Check saved to the plan';
    },
  });
}

export const option = (value, label, selected) => `<option value="${value}" ${value === selected ? 'selected' : ''}>${label}</option>`;

export function boundaryDialog(t, index) {
  const c = t.criteria[index], read = readLimit(c.text), limit = read ?? {};
  let view;
  const form = dialog({
    title: `Boundary cases · ${t.key}`, confirm: 'Add confirmed cases',
    body: `<div class="quote">${inlineMd(c.text)}</div>
      ${hint(read ? 'HQ read this limit from the words of the criterion. Check it.' : 'HQ cannot read one clear limit from this criterion, so enter it. If you are not sure either, ask a question in the plan first.')}
      <div id="bc-limit"><div class="dgrid two">
        ${fld('What it limits', `<select name="kind">${option('', 'Choose…', limit.kind ?? '')}${option('page', 'Page size', limit.kind)}${option('count', 'A count', limit.kind)}${option('dates', 'A date range', limit.kind)}</select>`)}
        ${fld('Of what', '<input name="what" maxlength="60" placeholder="e.g. matches, rows, orders">')}</div>
        <div data-kind="page">${fld('Page size', `<input name="size" type="number" min="1" step="1" value="${esc(limit.size ?? '')}">`)}</div>
        <div class="dgrid two" data-kind="count">${fld('Smallest number allowed <span class="muted">(empty: not stated)</span>', `<input name="min" type="number" min="0" step="1" value="${esc(limit.min ?? '')}">`)}
          ${fld('Largest number allowed <span class="muted">(empty: not stated)</span>', `<input name="max" type="number" min="0" step="1" value="${esc(limit.max ?? '')}">`)}</div>
        <div data-kind="dates"><div class="dgrid two">${fld('First date, included', `<input name="from" type="date" value="${esc(limit.from ?? '')}">`)}${fld('Last date', `<input name="to" type="date" value="${esc(limit.to ?? '')}">`)}</div>
          ${fld('Does the last date belong to the range?', `<select name="end">${option('', 'Choose…')}${option('included', 'Yes, the whole day')}${option('not included', 'No, it ends when that date starts')}</select>`)}
          ${hint('The times are in the time zone the app uses. HQ does not know it, so it suggests no cases for clock changes.')}</div></div>
      <div id="bc-cases"></div>
      ${hint(`Adds the ticked cases with your expected results, as ⏳ not run yet, to <code>${esc(t.testPlanPath)}</code>${t.testPlan ? '' : ', which HQ creates'}: a <b>Boundary cases</b> table under <b>Test cases</b>. The plan does not change.`)}`,
    run: async f => {
      if (view.error) throw new Error(view.error);
      const cases = f.getAll('ok').map(i => ({ name: view.cases[i].name, expected: f.get(`expected-${i}`).trim() }));
      if (!cases.length) throw new Error('Tick each case whose expected result you confirm.');
      const blank = cases.find(x => !x.expected);
      if (blank) throw new Error(`Enter what should happen: ${blank.name}.`);
      await post('/api/ticket/boundary', { key: kn(t.key), criterion: index, expect: c.text, cases });
      return `${cases.length} case${cases.length === 1 ? '' : 's'} added to the test plan, not run yet`;
    },
  });
  const limits = form.querySelector('#bc-limit');
  function paint() {
    const kind = form.elements.kind.value;
    limits.querySelectorAll('[data-kind]').forEach(el => {
      el.hidden = el.dataset.kind !== kind;
      el.querySelectorAll('input, select').forEach(x => { x.disabled = el.hidden; });
    });
    view = boundaryCases(Object.fromEntries(new FormData(form)));
    form.querySelector('#bc-cases').innerHTML = view.error ? hint(view.error) : `${hint('Change the expected results where needed, then tick each one you confirm. Cases without a tick are left out.')}
      ${view.cases.map((x, i) => `<div class="bc-case"><label class="check"><input type="checkbox" name="ok" value="${i}"> <span>${esc(x.name)}</span></label>
        ${fld(`Expected ${x.suggested ? '· suggested by HQ, not confirmed' : '· the criterion does not say'}`, `<input name="expected-${i}" maxlength="500" value="${esc(x.suggested)}" placeholder="${esc(x.ask)}">`)}</div>`).join('')}`;
  }
  limits.addEventListener('input', paint);
  paint();
}

export async function handoverDialog(t) {
  let h;
  try { h = await get(`/api/handover?key=${kn(t.key)}`); } catch (e) { return fail(e); }
  dialog({
    title: `Handover · ${t.key}`, confirm: 'Copy Markdown', cancel: 'Close',
    body: `<div class="quote mono" style="max-height:60vh" tabindex="0">${esc(h.markdown)}</div>
      ${hint('Written from the plan, git, the code host and CI as they are now. Nothing was posted or saved.')}`,
    run: async () => { await navigator.clipboard.writeText(h.markdown); return 'Handover copied'; },
  });
}

export function decisionDialog(t, repos, learned) {
  const writable = (repos ?? []).filter(r => r.writable);
  if (!writable.length) return;
  const form = dialog({
    title: `${learned ? 'Learned note' : 'Decision'} · ${t.key}`, confirm: learned ? 'Add note' : 'Add decision',
    body: `${fld('Repo', `<select name="repo">${writable.map(r => `<option value="${esc(r.repo)}">${esc(r.repo)}</option>`).join('')}</select>`)}
      ${learned
        ? fld('What was learned <span class="muted">(one line, the way it should read in CLAUDE.md)</span>', '<input name="decision" required maxlength="300">')
        : `${fld('Decision', '<input name="decision" required maxlength="300">')}
          ${fld('Why', '<textarea name="why" rows="3" maxlength="2000"></textarea>')}
          ${fld('Alternatives <span class="muted">(what you did not choose)</span>', '<textarea name="alternatives" rows="2" maxlength="2000"></textarea>')}`}
      ${!learned && isOn(state.ctx.settings, 'decisionaudit') ? fld('Owner (optional)', '<input name="owner" maxlength="120">') +
        fld('Revisit on (blank for permanent)', '<input type="date" name="revisit">') +
        fld('Replaces decision ID (optional)', '<input name="replaces">') : ''}
      ${hint(`Appends to <code id="dec-file">${esc(writable[0].file)}</code> in the ticket's worktree. It is not committed: it goes into the branch with your next commit.`)}`,
    run: async f => {
      await post('/api/decisions', { key: kn(t.key), repo: f.get('repo'), learned, owner: f.get('owner'), revisit: f.get('revisit'), replaces: f.get('replaces'), decision: f.get('decision'), why: f.get('why'), alternatives: f.get('alternatives') });
      return learned ? 'Learned note added' : 'Decision added';
    },
  });
  form.elements.repo.addEventListener('change', e => { form.querySelector('#dec-file').textContent = writable.find(r => r.repo === e.target.value).file; });
}

export async function learnedDialog() {
  let l;
  try { l = await get('/api/learned'); } catch (e) { return fail(e); }
  if (!l.notes.length) return toast(`No new learned notes in sprint ${state.n}: every one is already in CLAUDE.md.`);
  const form = dialog({
    title: 'Learned notes to CLAUDE.md', confirm: 'Add to CLAUDE.md',
    body: `<div class="quote mono" style="max-height:50vh" tabindex="0">${l.heading ? `<div>+ ${esc('## Learned')}</div><div>+</div>` : ''}${l.notes.map(n =>
      `<label style="display:flex;gap:8px;align-items:baseline"><input type="checkbox" name="texts" value="${esc(n.text)}" checked><span>+ - ${esc(n.text)} <span class="muted">(${esc(n.key)}, ${esc(n.repo)})</span></span></label>`).join('')}</div>
      ${hint(`Adds the ticked lines under <code>## Learned</code> in <code>${esc(l.path)}</code>${l.heading ? ', a new section at the end' : ''}. Sessions started in the workspace read that file.`)}`,
    run: async f => {
      const r = await post('/api/learned', { texts: f.getAll('texts') });
      return `Added ${r.added} note${r.added === 1 ? '' : 's'} to CLAUDE.md`;
    },
  });
  form.addEventListener('change', () => { form.querySelector('[type=submit]').disabled = !form.querySelector('[name=texts]:checked'); });
}
