import { agentPicker } from '../../../ui/agents.js';
import { localWorkFields, localWorkForm } from '../../../ui/local-work.js';
import { issuePicker } from '../issue-picker.js';
import { state, esc, icon, chip, get, post, dialog, toast, copyButton, tHref, pkey } from '../core.js';
import { fld, hint, copyBtn, fail } from './shared.js';

function livePrompt(form, names, query) {
  const ta = form.elements.prompt;
  let edited = false, timer;
  ta.addEventListener('input', () => { edited = true; });
  const refresh = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const r = await fetch(query()).then(x => x.json()).catch(() => null);
      if (!r || r.error) return;
      names.after?.(r);
      if (!edited) ta.value = r.prompt;
    }, 250);
  };
  for (const n of names.fields) form.elements[n].addEventListener('input', refresh);
  return ta;
}

export async function newWorkDialog() {
  let repos;
  try { ({ repos } = await get('/api/settings/repos')); } catch (e) { return fail(e); }
  const first = !state.n;
  dialog({
    title: 'New work', confirm: 'Create work',
    body: localWorkForm(state.ctx.settings, repos, first),
    run: async f => {
      const { key, n } = await post('/api/local-work', await localWorkFields(state.ctx, f, state.n));
      if (first) state.ctx.emit('select-sprint', n);
      state.newWork = { key, task: f.get('task') };
      location.hash = tHref(key);
      return `Created ${key}`;
    },
  });
}

const startLabel = a => (a?.ready ? `Start ${a.name}` : 'Copy prompt');
const PLAN_START = { claude: 'in plan mode', codex: 'with a read-only sandbox: approve its writes there', copilot: 'where you approve each write' };
/** Binds the agent choice of a planning dialog: its button and what starts. Importing issues needs no agent and keeps its own button text. */
function planAgent(form, choice, hq) {
  choice.bind(form, a => {
    if (!form.querySelector('[data-prompt]').disabled) form.querySelector('[type=submit]').textContent = startLabel(a);
    form.querySelector('[data-plan-hint]').textContent = a?.ready ? `Opens ${a.name} in Windows Terminal in the workspace folder, ${PLAN_START[a.id]}.`
      : `No agent to start here, so paste the prompt into a new agent session in ${hq}, in its plan mode if it has one.`;
  });
}

export async function newSprintDialog() {
  let s;
  try { s = await get('/api/newsprint'); } catch (e) { return fail(e); }
  const agentChoice = agentPicker(s);
  const form = dialog({
    title: s.issueRepo ? 'Plan a new sprint' : 'Plan a new sprint with an agent', confirm: startLabel(agentChoice.agent),
    body: `<div class="dgrid three">
        ${fld('Sprint', `<input name="num" type="number" min="1" value="${s.n}" required>`)}
        ${fld('Start', `<input name="start" type="date" value="${s.start}" required>`)}
        ${fld('End', `<input name="end" type="date" value="${s.end}" required>`)}</div>
      <fieldset data-prompt style="border:0;margin:0;padding:0;min-width:0">
      ${agentChoice.html}
      ${trackerSprintField(s)}
      ${fld(s.remoteSprints === false ? 'Tickets for this local sprint' : `Tickets <span class="muted">(optional — empty: every ticket assigned to you in that ${esc(s.tracker)} sprint)</span>`, `<input name="keys" placeholder="${pkey()}-123, 124 …">`)}
      <input type="hidden" name="trackerSprint" value="">
      ${fld('Extra instructions <span class="muted">(optional)</span>', '<input name="notes" maxlength="2000" placeholder="e.g. skip 4061, it moves to the next sprint">')}
      <p class="hint attn-text" id="ns-exists" ${s.exists ? '' : 'hidden'}>${icon('warn', 'sm')} <code>sprint-${s.n}</code> already exists — the agent will add to it.</p>
      ${fld('Prompt <span class="muted">(edit freely; your edits stop the fields above from rewriting it)</span>', `<textarea name="prompt" rows="9" required maxlength="8000">${esc(s.prompt)}</textarea>`)}
      <div class="drow">${copyBtn('ns-copy')}
        <p class="hint muted" data-plan-hint></p></div>
        ${hint(`It researches first (${esc(s.tracker)}, the code of each repo) and shows you the board and plans to approve before writing. See the prompt for how the agent reads the tickets.`)}</fieldset>`,
    run: async f => {
      const imported = await picker?.(f);
      if (imported) return imported;
      if (!agentChoice.agent?.ready) { await navigator.clipboard.writeText(f.get('prompt')); return `Prompt copied — paste it into an agent session in ${s.hq}`; }
      await post('/api/newsprint', { agent: agentChoice.agent.id, num: Number(f.get('num')), prompt: f.get('prompt') });
      return `Sprint ${f.get('num')} planning session opened in Windows Terminal`;
    },
  });
  planAgent(form, agentChoice, s.hq);
  const picker = issuePicker(form, s, true);
  const fields = ['num', 'start', 'end', 'keys', 'notes', 'trackerSprint'];
  const pick = form.querySelector('[name="pickSprint"]');
  if (pick) pick.onchange = () => {
    const sp = (s.trackerSprints ?? [])[Number(pick.value)];
    form.elements.trackerSprint.value = sp?.name ?? '';
    if (sp) {
      form.elements.keys.value = sp.issues.filter(i => !i.subtask).map(i => i.key).join(', ');
      if (sp.start) form.elements.start.value = sp.start;
      if (sp.end) form.elements.end.value = sp.end;
    }
    form.elements.keys.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const ta = livePrompt(form, {
    fields,
    after: r => { form.querySelector('#ns-exists').hidden = !r.exists; form.querySelector('#ns-exists code').textContent = `sprint-${r.n}`; },
  }, () => `/api/newsprint?${new URLSearchParams(Object.fromEntries(fields.map(k => [k, form.elements[k].value])))}`);
  copyButton(form.querySelector('#ns-copy'), () => ta.value, 'Copy prompt');
}

export async function addTicketDialog(keys) {
  let s;
  try { s = await get('/api/addticket'); } catch (e) { return fail(e); }
  const agentChoice = agentPicker(s);
  const form = dialog({
    title: s.method === 'kanban' ? 'Add tickets to the board' : `Add tickets to Sprint ${s.n}`, confirm: startLabel(agentChoice.agent),
    body: `<fieldset data-prompt style="border:0;margin:0;padding:0;min-width:0">${agentChoice.html}${fld('Tickets', `<input name="keys" required placeholder="${pkey()}-123, 124 …">`)}
      ${fld('Extra instructions <span class="muted">(optional)</span>', '<input name="notes" maxlength="2000" placeholder="e.g. only the backend part, the GUI comes next sprint">')}
      <p class="hint attn-text" id="at-on" hidden></p>
      ${fld('Prompt <span class="muted">(edit freely; your edits stop the fields above from rewriting it)</span>', `<textarea name="prompt" rows="12" required maxlength="8000">${esc(s.prompt)}</textarea>`)}
      <div class="drow">${copyBtn('at-copy')}
        <p class="hint muted" data-plan-hint></p></div>
        ${hint(`It reads the tickets from ${esc(s.tracker ?? 'the tracker')}, analyses each repo,
          and shows you the board rows, plans and ${s.method === 'kanban' ? 'board' : 'sprint'} impact to approve before it writes <code>${esc(s.dir)}/</code>. Pasting into a desktop app instead? Pick its plan mode first, if it has one.`)}</fieldset>`,
    run: async f => {
      const imported = await picker?.(f);
      if (imported) return imported;
      if (!agentChoice.agent?.ready) { await navigator.clipboard.writeText(f.get('prompt')); return `Prompt copied — paste it into an agent session in ${s.hq}`; }
      await post('/api/addticket', { agent: agentChoice.agent.id, keys: f.get('keys'), prompt: f.get('prompt') });
      return `${agentChoice.agent.name} opened in Windows Terminal — the board shows the ticket once its row is written`;
    },
  });
  planAgent(form, agentChoice, s.hq);
  const picker = issuePicker(form, s);
  const on = form.querySelector('#at-on');
  const ta = livePrompt(form, {
    fields: ['keys', 'notes'],
    after: r => {
      on.hidden = !r.onBoard.length;
      on.textContent = `${r.onBoard.join(', ')} ${r.onBoard.length > 1 ? 'are' : 'is'} already on the board — the agent will only refresh ${r.onBoard.length > 1 ? 'their plans' : 'its plan'}.`;
    },
  }, () => `/api/addticket?${new URLSearchParams({ keys: form.elements.keys.value, notes: form.elements.notes.value, sprint: s.n })}`);
  copyButton(form.querySelector('#at-copy'), () => ta.value, 'Copy prompt');
  if (keys) { form.elements.keys.value = keys; form.elements.keys.dispatchEvent(new Event('input', { bubbles: true })); }
}

export async function commitDialog() {
  const h = await fetch('/api/hq').then(r => r.json()).catch(() => ({}));
  if (!h.files?.length) { toast('No plan changes to commit'); return; }
  dialog({
    title: 'Commit plan changes', confirm: `Commit ${h.files.length} file${h.files.length > 1 ? 's' : ''}`,
    body: `<ul class="mono flist">${h.files.map(f => `<li>${chip(f.code)} ${esc(f.file)}</li>`).join('')}</ul>
      ${fld('Message', `<input name="message" value="${esc(h.message)}" required maxlength="200">`)}
      ${hint('Commits only plan files (sprint folders, ref, templates, REPOS.md, CLAUDE.md, AGENTS.md) in the HQ repo. Nothing is pushed.')}`,
    run: async f => { const r = await post('/api/hq/commit', { files: h.files.map(x => x.file), message: f.get('message') }); return `Committed ${r.hash}`; },
  });
}

export function tidyDialog(b) {
  dialog({
    title: 'Tidy the board', confirm: `Archive ${b.hidden.length} ticket${b.hidden.length > 1 ? 's' : ''}`,
    body: `<p>Moves the rows of the done tickets hidden from the board to <code>${esc(b.archiveFile)}</code>. Their plan files stay where they are.</p>
      <ul class="muted">${b.hidden.map(h => `<li><b>${esc(h.key)}</b> ${esc(h.title)}</li>`).join('')}</ul>
      ${hint(`Hidden: done, and neither set to done nor a plan change in the last ${b.keepDoneDays} days (Settings → Project). Nothing is committed: Commit plans does that.`)}`,
    run: async () => {
      const r = await post('/api/board/tidy', { keys: b.hidden.map(h => h.key) });
      return `Archived ${r.keys.length} ticket${r.keys.length > 1 ? 's' : ''} to ${r.file}`;
    },
  });
}

function trackerSprintField(s) {
  if (s.trackerSprints?.error) return hint(`<span class="attn-text">${esc(s.tracker)}: ${esc(s.trackerSprints.error)}</span>`);
  const list = Array.isArray(s.trackerSprints) ? s.trackerSprints : [];
  if (!list.length) return '';
  return fld(`From ${esc(s.tracker)} <span class="muted">(fills tickets and dates)</span>`, `<select name="pickSprint"><option value="">—</option>${list.map((sp, i) =>
    `<option value="${i}">${esc(sp.name)} · ${esc(sp.state)} · ${sp.issues.length} ticket${sp.issues.length === 1 ? '' : 's'} for you</option>`).join('')}</select>`);
}
