import { localWorkFields, localWorkForm } from '../../ui/local-work.js';
import { productionSection } from './prod-errors.js';
import { state, STALE, ago, btn, chip, dialog, emptyCard, esc, ext, get, page, pageHead, post, tHref, toast } from './core.js';

const WHO = { agent: 'agent session', run: 'background run', you: 'you', review: 'review thread' };
const STATE = { dismissed: ['dismissed', ''], promoted: ['local work', 'ok'], reminder: ['review reminder', 'info'] };
const fld = (label, control) => `<label class="k-field"><span>${label}</span>${control}</label>`;
const hint = html => `<p class="hint muted">${html}</p>`;
const fail = e => { if (e !== STALE) toast(e.message, 'error'); };
const title = f => f.titles[0];
const found = id => state.current.findings.find(f => f.id === id);
const inFile = id => hint(`Writes <code>findings/${esc(id)}.json</code> in the HQ folder. No ticket changes.`);

const origin = o => `<li class="finding-origin"><div class="small">${/^https?:\/\/\S+$/i.test(o.source) ? ext(o.source, esc(o.source)) : `<span class="mono">${esc(o.source)}</span>`}
  <span class="muted">· ${WHO[o.by]}${o.key ? ` on <a class="mono" href="${tHref(o.key, 'sessions')}">${esc(o.key)}</a>` : ''} · ${ago(o.at)}</span></div>
  <div class="quote sq" tabindex="0">${esc(o.steps)}</div></li>`;

function findingCard(f) {
  const act = (label, name, tone = '') => btn(label, { act: `finding-${name}`, sm: true, tone, attrs: `data-id="${esc(f.id)}" aria-label="${esc(`${label} · ${title(f)}`)}"` });
  const actions = { open: () => act('Create local work', 'draft', 'primary') + act('Merge', 'merge') + act('Dismiss', 'dismiss'), dismissed: () => act('Reopen', 'reopen'), promoted: () => '', reminder: () => '' }[f.state]();
  const others = f.titles.slice(1);
  return `<section class="k-card"><div class="k-card-head"><div class="k-row"><h2>${esc(title(f))}</h2>
      ${STATE[f.state] ? chip(...STATE[f.state]) : ''}${f.origins.length > 1 ? chip(`${f.origins.length} reports`, 'attn') : ''}</div><div class="k-row">${actions}</div></div>
    ${f.state === 'dismissed' ? `<p>Dismissed ${ago(f.decidedAt)}: ${esc(f.reason)}</p>` : ''}
    ${f.state === 'promoted' ? `<p>Local work <a class="mono" href="${tHref(f.draft.key)}">${esc(f.draft.key)}</a>, created ${ago(f.decidedAt)}</p>` : ''}
    ${f.remind ? `<p>Reminder for <span class="mono">${f.remind.paths.map(esc).join(' ')}</span> in ${esc(f.remind.repo)}, owned by ${esc(f.remind.owners.join(', ') || 'nobody')} when it was kept</p>` : ''}
    ${others.length ? `<p class="small muted">Also reported as: ${others.map(esc).join(' · ')}</p>` : ''}
    <ul class="finding-origins">${f.origins.map(origin).join('')}</ul></section>`;
}

export const findingsPage = page('findings', async (el, [id] = []) => {
  const [{ findings, configured }, production] = await Promise.all([get('/api/findings'), get('/api/prod-errors')]);
  if (configured === false && production.configured) {
    el.innerHTML = `<div class="k-page">${pageHead('Findings', 'new errors in production')}<div class="stack">${productionSection(production, id)}</div></div>`;
    return;
  }
  if (configured === false) {
    el.innerHTML = `<div class="k-page">${pageHead('Findings')}${emptyCard('The findings inbox is turned off. Turn it on in <a href="#/settings/agents">Settings → Agents</a>.')}</div>`;
    return;
  }
  state.current.findings = findings;
  const save = tone => btn('Save a finding', { act: 'finding-new', tone });
  const nothing = production.configured ? `<p class="muted">Nothing to sort. ${save('sm')}</p>`
    : emptyCard(`<p>Nothing to sort. Agent sessions and review runs can save what they notice here, and so can you, also from a thread of a pull request.</p>${save('primary')}`);
  const open = findings.filter(f => f.state === 'open'), sorted = findings.filter(f => f.state !== 'open');
  el.innerHTML = `<div class="k-page">
    ${pageHead('Findings', `${open.length + (production.errors?.length ?? 0)} to sort · problems outside the ticket at hand`, open.length ? save(production.configured ? '' : 'primary') : '')}
    <div class="stack">${production.configured ? `${productionSection(production, id)}<h2 class="prod-next">Noticed while working</h2>` : ''}${open.map(findingCard).join('') || nothing}
    ${sorted.length ? `<details><summary>Dismissed, made local work or kept as reminders (${sorted.length})</summary><div class="stack">${sorted.map(findingCard).join('')}</div></details>` : ''}</div></div>`;
});

export function newFindingDialog() {
  const key = /^#\/sprint\/t\/(L?\d+)/.exec(location.hash)?.[1] ?? '';
  dialog({
    title: 'Save a finding', confirm: 'Save finding',
    body: `${fld('Problem, in one line', '<input name="title" required maxlength="160" autofocus>')}
      ${fld('Where you saw it', '<input name="source" required maxlength="500" placeholder="A link, or repo and file:line">')}
      ${fld('How to reproduce it', '<textarea name="steps" required rows="5" maxlength="5000"></textarea>')}
      ${fld('Noticed while working on <span class="muted">(ticket key, optional)</span>', `<input name="key" value="${esc(key)}">`)}
      ${hint('Saved in <code>findings/</code> in the HQ folder. The same problem line again adds to the finding that is there. No ticket changes.')}`,
    run: async f => {
      const { repeat } = await post('/api/findings', Object.fromEntries(f));
      return repeat ? 'Added to the finding that was there' : 'Finding saved';
    },
  });
}

export async function saveThreadsDialog({ repo, id }, comment) {
  let d;
  try { d = await get(`/api/findings/threads?repo=${encodeURIComponent(repo)}&id=${id}`); } catch (e) { return fail(e); }
  if (d.configured === false) return toast('The findings inbox is turned off in Settings.', 'error');
  const from = d.threads.find(t => t.comments.some(c => c.id === comment));
  if (!from) return toast('That thread is resolved or deleted by now: ask again.', 'error');
  if (from.finding) return toast(`Already in the findings inbox: ${from.finding}`);
  const name = esc(d.name);
  dialog({
    title: `Save for later · ${repo} #${id}`, confirm: 'Save finding',
    body: `${fld('Problem, in one line', '<input name="title" required maxlength="160" autofocus list="finding-titles">')}
      <datalist id="finding-titles">${d.titles.map(x => `<option value="${esc(x)}"></option>`).join('')}</datalist>
      <fieldset class="pick-fields"><legend>Open threads with this cause</legend><div class="pick-list">${d.threads.map(t =>
        `<label><input type="checkbox" name="thread" value="${esc(t.id)}"${t === from ? ' checked' : t.finding ? ' disabled' : ''}><span class="thread-pick">${t.path ? `<span class="mono xs muted">${esc(t.path)}${t.line ? `:${t.line}` : ''}</span><br>` : ''}<b>${esc(t.comments[0].author)}</b> ${esc(t.comments[0].text)}${t.finding ? `<br><span class="muted">In the inbox: ${esc(t.finding)}</span>` : ''}</span></label>`).join('')}</div></fieldset>
      ${d.threads.some(t => t.mayBeResolved) ? hint(`${name} did not say which threads are resolved, so resolved ones can be in this list.`) : ''}
      ${hint(`The ticked threads become one finding, each with its link, in <code>findings/</code> in the HQ folder. A problem line that is in the inbox already adds them to that finding.`)}
      ${hint(`Nothing is sent to ${name}: no reply, and the threads stay open there.`)}`,
    run: async f => {
      const { saved, repeat, finding } = await post('/api/findings/threads', { repo, id, title: f.get('title'), threads: f.getAll('thread') });
      if (!saved) return 'Already in the findings inbox';
      return repeat ? `Added to the finding that was there${finding.state === 'open' ? '' : ` (${STATE[finding.state][0]})`}` : 'Finding saved';
    },
  });
}

const folderOf = path => (path?.includes('/') ? path.replace(/[^/]*$/, '') : path ?? '');
const threadPick = t => `<span class="thread-pick">${t.path ? `<span class="mono xs muted">${esc(t.path)}${t.line ? `:${t.line}` : ''}</span><br>` : ''}<b>${esc(t.comments[0].author)}</b> ${esc(t.comments[0].text)}${t.finding ? `<br><span class="muted">In the inbox: ${esc(t.finding)}</span>` : ''}</span>`;

export async function rememberDialog({ repo, id }) {
  let d;
  try { d = await get(`/api/findings/resolved?repo=${encodeURIComponent(repo)}&id=${id}`); } catch (e) { return fail(e); }
  if (d.configured === false) return toast('Review reminders are turned off in Settings.', 'error');
  if (!d.threads.length) return toast(`${repo} #${id} has no resolved threads on ${d.name}.`);
  const name = esc(d.name);
  const form = dialog({
    title: `Remember in later reviews · ${repo} #${id}`, confirm: 'Keep reminder',
    body: `<fieldset class="pick-fields"><legend>Resolved thread</legend><div class="pick-list">${d.threads.map((t, i) =>
        `<label><input type="radio" name="thread" required value="${esc(t.id)}" data-folder="${esc(folderOf(t.path))}"${i ? '' : ' checked'}>${threadPick(t)}</label>`).join('')}</div></fieldset>
      ${fld('What to check next time, in one line', '<input name="title" required maxlength="160" placeholder="Sort by a stable secondary key">')}
      ${fld('Paths it applies to, one per line as in CODEOWNERS', `<textarea name="paths" rows="3" required>${esc(folderOf(d.threads[0].path))}</textarea>`)}
      ${hint(`Shown next to matching files in later pull requests of ${esc(repo)}. It expires when none of these paths are on <code>${esc(d.to)}</code> any more, or when their code owners there change.`)}
      ${hint(`Writes the line, the paths, their owners now and the link to the thread to <code>findings/</code> in the HQ folder. A thread that is in the inbox already gets the reminder there. Nothing is sent to ${name}.`)}`,
    run: async f => {
      const { finding, repeat } = await post('/api/findings/remind', { repo, id, thread: f.get('thread'), title: f.get('title'), paths: f.get('paths') });
      return repeat ? `Reminder added to the finding: ${finding.titles[0]}` : 'Reminder kept';
    },
  });
  form?.addEventListener('change', e => { if (e.target.name === 'thread') form.elements.paths.value = e.target.dataset.folder; });
}

export function dismissFindingDialog(id) {
  const f = found(id);
  dialog({
    title: 'Dismiss finding', confirm: 'Dismiss',
    body: `<p>${esc(title(f))}</p>${fld('Why', '<input name="reason" required maxlength="500" autofocus>')}
      ${hint('It stays dismissed when it is reported again; the report is kept with it.')}${inFile(id)}`,
    run: async form => { await post('/api/findings/dismiss', { id, reason: form.get('reason') }); return 'Finding dismissed'; },
  });
}

export function reopenFindingDialog(id) {
  const f = found(id);
  dialog({
    title: 'Reopen finding', confirm: 'Reopen', body: `<p>${esc(title(f))}</p><p class="muted">Dismissed because: ${esc(f.reason)}</p>${inFile(id)}`,
    run: async () => { await post('/api/findings/reopen', { id }); return 'Finding reopened'; },
  });
}

export function mergeFindingDialog(id) {
  const f = found(id), others = state.current.findings.filter(x => x.id !== id);
  if (!others.length) return toast('There is no other finding to merge it into.', 'error');
  dialog({
    title: 'Merge finding', confirm: 'Merge',
    body: `<p>${esc(title(f))}</p>${fld('Is the same problem as', `<select name="into">${others.map(x => `<option value="${esc(x.id)}">${esc(title(x))}${x.state === 'open' ? '' : ` (${STATE[x.state][0]})`}</option>`).join('')}</select>`)}
      ${hint('The chosen finding keeps its state and gets the reports of this one. This one goes away, and its problem line counts as a repeat from now on. This cannot be undone.')}`,
    run: async form => { await post('/api/findings/merge', { id, into: form.get('into') }); return 'Findings merged'; },
  });
}

export async function draftFindingDialog(id) {
  const f = found(id), first = !state.n;
  let repos;
  try { ({ repos } = await get('/api/settings/repos')); } catch (e) { return fail(e); }
  const description = f.origins.map(o => `${o.steps}\n\nSeen in: ${o.source}${o.key ? ` (${o.key})` : ''}`).join('\n\n').slice(0, 20_000);
  dialog({
    title: 'Create local work from a finding', confirm: 'Create work', body: localWorkForm(state.ctx.settings, repos, first, { title: title(f), description }),
    run: async form => {
      const { key, n } = await post('/api/findings/draft', { ...await localWorkFields(state.ctx, form, state.n), id });
      if (first) state.ctx.emit('select-sprint', n);
      state.newWork = { key, task: form.get('task') };
      location.hash = tHref(key);
      return `Created ${key}`;
    },
  });
}
