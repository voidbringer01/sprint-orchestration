import { button, card, chip, empty, esc, field } from '../../ui/kit.js';
import { localWorkFields, localWorkForm } from '../../ui/local-work.js';
import { agentPicker } from '../../ui/agents.js';
import { related, groupFor } from './demand.js';
import { agentsOn, isOn } from '../../shell/features.js';
import { brief, labels as info } from './brief.js';

const base = '/api/product/ideas';
const href = idea => '#/product/idea/' + idea.id;
const stages = { inbox: 'Inbox', 'shaped': 'Shaped', ready: 'Ready', pushed: 'Pushed', linked: 'In Development', dropped: 'Dropped' };
const text = value => `<div class="idea-text">${esc(value)}</div>`;
const head = (title, meta, actions = '') => `<div class="k-page-head"><div><h1>${esc(title)}</h1><p>${esc(meta)}</p></div><div class="k-row">${actions}</div></div>`;
const act = (label, action, index = 0, tone = '') => button(label, { act: action, attrs: `data-index="${index}"`, tone });
const row = (idea, title, meta) => `<a class="k-list-row" href="${href(idea)}"><div class="k-grow"><strong>${esc(title)}</strong><div class="k-meta">${esc(meta)}</div></div>${chip(stages[idea.stage], idea.stage === 'ready' ? 'green' : '')}</a>`;
const trackerHelp = tracker => tracker.supported ? '' : card({
  title: tracker.configured ? 'This tracker does not support Product publishing' : 'Connect an issue tracker',
  body: 'Configure Jira in Settings → Services → Issue tracker to publish and follow tickets.',
  action: button('Settings', { href: '#/settings/services' }),
});

function listPage(title, render) {
  return async (el, _, ctx) => {
    const { ideas, tracker } = await ctx.api(base);
    if (ctx.stale()) return;
    el.innerHTML = `<div class="k-page">${head(title, ctx.settings.instance.projectKey, button('Refresh', { act: 'refresh' }))}${render(ideas, tracker, ctx)}</div>`;
    el.querySelector('[data-act=refresh]').onclick = () => dispatchEvent(new Event('hashchange'));
  };
}

export const inbox = listPage('Idea inbox', ideas => {
  if (!ideas.length) return empty('No ideas yet', 'Start with a customer request.', button('New idea', { href: '#/product/draft', tone: 'primary' }));
  return Object.entries(stages).map(([stage, title]) => {
    const group = ideas.filter(i => i.stage === stage);
    return group.length ? card({ title, meta: group.length, flush: true, body: group.map(i =>
      row(i, i.title, i.error ?? [i.source, i.date?.slice(0, 10), i.open ? i.open + ' unanswered' : ''].filter(Boolean).join(' · '))).join('') }) : '';
  }).join('');
});

export const questions = listPage('Open questions', ideas => {
  const rows = ideas.flatMap(i => i.dropped ? [] : i.questions.flatMap(q => q.answer ? [] : [row(i, q.question, i.title)]));
  return rows.length ? card({ title: 'Needs an answer', flush: true, body: rows.join('') }) : empty('All caught up', 'No unanswered questions.');
});

export const tickets = listPage('Tickets', (ideas, tracker, ctx) => {
  const rows = ideas.flatMap(i => i.dropped ? [] : i.tickets.map(t =>
    row(i, (t.key ? t.key + ' · ' : '') + t.title, i.title + ' · ' + (t.local ? 'Local work' : t.key ? 'View delivery' : ctx.both && !tracker.supported ? 'Draft' : t.findings.some(f => f.level === 'error') ? 'Needs work' : 'Review draft'))));
  return (ctx.both ? '' : trackerHelp(tracker)) + (rows.length ? card({ title: 'Drafts and linked tickets', flush: true, body: rows.join('') }) : empty('No tickets yet', 'Open an idea to draft its first ticket.'));
});

const input = (label, key, value = '', rows = 0) => field(label, rows
  ? `<textarea rows="${rows}" name="${key}">${esc(value)}</textarea>`
  : `<input name="${key}" value="${esc(value)}">`);

function ticketForm(t = {}) {
  return input('Title', 'title', t.title) + input('Story', 'story', t.story, 3) +
    input('Acceptance criteria · Given / When / Then', 'criteria', t.criteria, 4) +
    input('Issue type', 'type', t.type ?? 'Story') + input('Size · S, M, L or XL', 'size', t.size) +
    input('Repositories · comma separated', 'repos', t.repos?.join(', ')) + input('Labels · comma separated', 'labels', t.labels?.join(', '));
}

function ticketCard(t, n, ctx, tracker, dropped) {
  const actions = [];
  if (t.key) {
    if (ctx.both) actions.push(act('Open in Development', 'open', n));
  } else {
    if (ctx.both && !dropped) actions.push(act('Build locally', 'build', n, 'primary'));
    if (ctx.slices && !dropped) actions.push(act('Propose split', 'split', n));
    actions.push(act('Edit draft', 'ticket', n), act('Remove', 'remove', n));
    if (!dropped && tracker.supported && !t.findings.some(f => f.level === 'error')) actions.push(act('Review and push', 'review', n, 'primary'));
  }
  const status = t.local ? chip('Local work', 'green') : t.key ? `<div class="k-meta" data-delivery="${n}">${tracker.supported ? 'Checking delivery…' : 'Delivery unavailable'}</div>` :
    !tracker.supported && ctx.both ? '' : t.findings.map(f => `<div>${chip(f.level, f.level === 'error' ? 'red' : 'amber')} ${esc(f.text)}</div>`).join('') || chip('Ready to review', 'green');
  return card({ title: (t.key ? t.key + ' · ' : '') + t.title, meta: esc([t.type, t.size, ctx.slices && t.design && 'Design ' + t.design].filter(Boolean).join(' · ')),
    body: `<div class="idea-form">${text(t.story)}${text(t.criteria)}${status}<div class="k-row">${actions.join('')}</div></div>` });
}

function demandCard(i, all, ctx) {
  const d = i.demand ?? {}, trials = i.trials ?? [];
  const { members, sources, gaps } = groupFor(i, all);
  const matches = related(i, all).filter(other => !members.includes(other)).slice(0, 5);
  const link = other => '<a href="' + href(other) + '">' + esc(other.title) + '</a>' +
    text([other.demand?.job, other.demand?.kind, other.demand?.segment, other.evidence].filter(Boolean).join(' · '));
  const recurring = [...members, ...matches].filter(other => other.id !== i.id && other.demand?.released &&
    other.demand.released < i.date.slice(0, 10));
  return card({ title: 'Customer demand', action: act('Classify request', 'demand'), body:
    text((d.job || 'Ungrouped') + ' · ' + members.length + ' requests · ' + sources + ' distinct labelled sources') +
    members.map(link).join('') + (gaps.length ? text('Missing customer evidence: ' + gaps.join(', ')) : '') +
    (matches.length ? '<h3>Shared terms to review</h3>' + matches.map(link).join('') : '') +
    (recurring.length ? text('Possible return after release: ' + recurring.map(o => o.title).join(', ') + ' · ' + (d.reason || 'Classify the reason')) : '') +
    (isOn(ctx.settings, 'findings') ? act('Scout one draft', 'scout') : '') +
    act('Compare peer feature', 'peer') + (i.peer ? text([i.peer.capability, i.peer.url, i.peer.verdict, i.peer.reason].join(' · ')) : '') +
    '<h3>Workaround trial</h3>' + text(trials.length + '/5 attempts · ' + trials.filter(t => t.success).length +
      ' successful · ' + trials.reduce((sum, t) => sum + t.minutes, 0) + ' minutes') +
    (trials.length < 5 ? act('Record attempt', 'trial') : text('Review results before drafting a ticket.')) });
}

const exampleText = e => e.input + ' · ' + e.action + ' → ' + e.expected;

const examplesCard = examples => card({ title: 'Contract examples', action: act('Add example', 'example', examples.length), flush: true,
  body: examples.map((e, n) => `<div class="k-list-row"><div class="k-grow">${text(e.input + ' · ' + e.action)}${text('→ ' + e.expected)}</div>${act('Edit', 'example', n)}${act('Remove', 'removeExample', n)}</div>`).join('') ||
    '<div class="k-list-row">Say what should come out for a concrete input. Build locally adds the examples to the test plan of the ticket.</div>' });

function renderIdea(i, tracker, ctx) {
  const published = i.tickets.some(t => t.key);
  let actions = act('Refresh', 'refresh');
  if (!published) {
    if (ctx.both && !i.dropped && !i.tickets.length) actions += act('Build locally', 'build', 0, 'primary');
    actions += act(i.dropped ? 'Restore' : 'Drop idea', 'drop');
    if (agentsOn(ctx.settings) && !i.dropped) actions += act('Shape with agent', 'shape', 0, 'primary');
  }
  const overview = Object.entries(info).map(([key, label]) => key === 'impact'
    ? `<details><summary>Code impact</summary>${text(i.impact || 'Not assessed')}</details>`
    : `<div><strong>${label}</strong>${text(i[key] || '—')}</div>`).join('');
  const answers = i.questions.map((q, n) => `<div class="k-list-row"><div class="k-grow">${text(q.question)}${text(q.answer)}</div>${act(q.answer ? 'Edit answer' : 'Answer', 'answer', n)}</div>`).join('');
  return head(i.title, [stages[i.stage], i.source, i.date.slice(0, 10)].filter(Boolean).join(' · '), actions) +
    (ctx.demandIdeas ? demandCard(i, ctx.demandIdeas, ctx) : '') +
    card({ title: 'Evidence', body: text(i.evidence) }) +
    card({ title: 'Idea brief', action: act('Edit brief', 'details'), body: `<div class="idea-form">${overview}</div>` }) +
    (isOn(ctx.settings, 'examples') ? examplesCard(i.examples ?? []) : '') +
    card({ title: 'Questions', action: act('Add question', 'question'), flush: true, body: answers || '<div class="k-list-row">No open questions</div>' }) +
    (ctx.assumptions ? card({ title: 'Assumptions', action: act('Add assumption', 'assumption', i.assumptions?.length ?? 0),
      body: (i.assumptions ?? []).map((a, n) => text(a.claim) + text(a.owner + ' · ' + a.expiry + ' · ' + a.check) +
        (a.outcome ? text(a.outcome) : chip(a.expiry < new Date().toISOString().slice(0, 10) ? 'Overdue' : 'Unverified', 'amber')) +
        act('Record check', 'assumption', n)).join('') }) : '') +
    (ctx.slices ? (i.designs ?? []).map((d, n) => card({
      title: 'Design ' + (n + 1) + ' · ' + d.source, meta: esc(d.status),
      body: text('First: ' + d.first) + text('Later: ' + d.later) + text('Why: ' + d.reason) +
        text('Alternative: ' + d.alternative) + text('Check before deferring: ' + d.shared) +
        (d.status === 'pending' && !i.dropped ? act('Accept and add drafts', 'acceptDesign', n) +
          act('Reject', 'rejectDesign', n) : text(d.decision || '')),
    })).join('') : '') +
    head('Tickets', ctx.both ? 'Build each draft separately. Publishing checks only apply to tracker tickets.' : 'Each ticket is reviewed separately.', act('Add draft', 'ticket', i.tickets.length)) +
    (ctx.both ? '' : trackerHelp(tracker)) + i.tickets.map((t, n) => ticketCard(t, n, ctx, tracker, i.dropped)).join('');
}

export function highlightEvidence(evidence, outgoing) {
  const words = new Set(evidence.normalize().toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []);
  return outgoing.split(/([\p{L}\p{M}\p{N}]+)/u).map(part =>
    words.has(part.normalize().toLowerCase()) ? '<mark>' + esc(part) + '</mark>' : esc(part)).join('');
}

async function review(ctx, post, index, idea) {
  let omit = '';
  if (isOn(ctx.settings, 'sharingreview')) {
    const draft = idea.tickets[index];
    const outgoing = [draft.title, draft.story, draft.criteria, idea.impact, ...draft.labels, ...draft.repos].join('\n');
    const highlighted = highlightEvidence(idea.evidence, outgoing);
    const approved = await ctx.confirm({
      title: 'Review before searching the tracker', confirmLabel: 'Search for duplicates',
      body: '<div class="idea-form">The title goes to search. Highlighted words also appear in local evidence. Check for paraphrases too.' +
        '<div class="idea-text">' + highlighted + '</div>' + input('Exact phrase to exclude everywhere (optional)', 'omit') + '</div>',
      run: form => {
        omit = form.get('omit').trim();
        if (omit && !outgoing.includes(omit)) throw Error('Phrase not found. Check case and spacing before searching.');
        return true;
      },
    });
    if (!approved || ctx.stale()) return null;
  }
  const { fields, token, type, destination, duplicates } = await post('review', { index, omit });
  if (ctx.stale()) return null;
  const matches = duplicates.map(d => text(d.key + ' · ' + d.summary + ' · ' + d.status)).join('');
  return ctx.confirm({
    title: 'Create one ticket in ' + fields.project, confirmLabel: 'Create ticket',
    body: `<div class="idea-form">${text(destination)}<strong>Possible duplicates</strong>${matches || 'No matches found'}
      <strong>${esc(type)} · ${esc(fields.summary)}</strong>${text(fields.description)}
      ${text('Labels · ' + (fields.labels.join(', ') || 'None'))}<div class="k-meta">No sprint will be assigned.</div></div>`,
    run: async () => { const result = await post('publish', { token }); return 'Created ' + result.key; },
  });
}

async function buildLocally(ctx, idea, post, index) {
  const draft = idea.tickets[index];
  const [sprints, { repos }] = await Promise.all([ctx.api('/api/sprints'), ctx.api('/api/settings/repos')]);
  if (ctx.stale()) return null;
  const target = sprints.length && ctx.settings.instance.method !== 'kanban'
    ? field('Destination', `<select name="sprint">${sprints.map(n => `<option value="${n}">Sprint ${n}</option>`).join('')}</select>`) : '';
  const form = localWorkForm(ctx.settings, repos, !sprints.length, {
    title: draft?.title ?? idea.title, description: brief(idea, draft), criteria: draft?.criteria ?? '', selected: draft?.repos,
  });
  const examples = isOn(ctx.settings, 'examples') ? idea.examples ?? [] : [];
  const picks = examples.length ? `<fieldset><legend>Contract examples for the test plan</legend>${examples.map((e, n) =>
    `<label class="check"><input type="checkbox" name="example" value="${n}" checked> <span>${esc(exampleText(e))}</span></label>`).join('')}
    <p class="hint muted">The ticked ones are added as cases that were not run yet. Untick what belongs to another ticket.</p></fieldset>` : '';
  const result = await ctx.confirm({
    title: 'Build locally', confirmLabel: 'Create local work',
    body: `<div class="idea-form">${target}${form}${picks}</div>`,
    run: async f => {
      const fields = await localWorkFields(ctx, f, Number(f.get('sprint')) || sprints[0]);
      const ticket = await post('build', { ...fields, criteria: f.get('criteria'), index: draft ? index : null, examples: f.getAll('example').map(Number) });
      return { ticket, task: f.get('task') };
    },
  });
  if (!result || ctx.stale()) return null;
  ctx.toast('Created ' + result.ticket.key);
  if (!result.task) return true;
  ctx.openTicket(result.ticket, result.task);
  return null;
}

async function actionFor(ctx, i, action, index) {
  const post = (name, fields) => ctx.api(base + '/' + i.id + '/' + name, { body: { version: i.version, ...fields } });
  if (action === 'scout') {
    const { proposal } = await post('scout', {});
    if (ctx.stale()) return null;
    if (!proposal) { ctx.toast('No new sourced proposal. Check distinct sources, repositories and existing work.'); return null; }
    return ctx.confirm({ title: 'Save one local draft?', body: text(proposal.title) + text(proposal.sources.join(', ')) +
      text('Matching paths only. Check for existing functionality before saving.') + proposal.evidence.map(text).join(''),
    confirmLabel: 'Save draft', run: async () => { await post('propose', { proposal }); return 'Draft saved'; } });
  }
  if (action === 'build') return buildLocally(ctx, i, post, index);
  if (action === 'open') {
    const t = await ctx.api('/api/product/ticket/' + i.tickets[index].key);
    if (!ctx.stale()) ctx.openTicket(t);
    return null;
  }
  if (action === 'review') return review(ctx, post, index, i);
  const picker = action === 'shape' ? agentPicker(await ctx.api('/api/agents')) : null;
  if (ctx.stale()) return null;
  const forms = {
    peer: () => ['Compare a peer capability', text(i.problem || i.evidence) +
      input('Capability', 'capability', i.peer?.capability) + input('Source URL', 'url', i.peer?.url) +
      input('Local benefit or reason to reject (for example, hosted fleets only)', 'reason', i.peer?.reason) +
      field('Decision', '<select name="verdict"><option>drop</option><option>keep</option></select>')],
    demand: () => {
      const d = i.demand ?? {};
      return ['Classify request', text('Use the same job to group requests. Clear it to split this request out. Use anonymous source codes.') +
        input('Customer job', 'job', d.job) + input('Source code', 'sourceId', d.sourceId) +
        field('Source type', '<select name="kind"><option>internal</option><option ' + (d.kind === 'customer' ? 'selected' : '') + '>customer</option></select>') +
        input('Segment', 'segment', d.segment) + input('Expected segments, comma separated', 'targets', d.targets) +
        input('Confirmed release date if shipped (YYYY-MM-DD)', 'released', d.released) +
        input('Why did demand return? Consider discoverability or a new segment.', 'reason', d.reason)];
    },
    trial: () => ['Try the existing workflow', text('Use a consented example such as a saved report with filters from yesterday. Record no customer rows.') +
      '<label class="check"><input type="checkbox" name="consent" value="yes" required> Consent confirmed</label>' +
      input('Minutes spent', 'minutes') + field('Solved the request?', '<select name="success"><option>no</option><option>yes</option></select>')],
    assumption: () => {
      const a = i.assumptions?.[index] ?? {};
      return ['Review assumption', input('Claim', 'claim', a.claim) + input('Owner', 'owner', a.owner) +
        input('Expiry (YYYY-MM-DD)', 'expiry', a.expiry) + input('How could we disprove it?', 'check', a.check) +
        input('Observed outcome (leave empty until checked)', 'outcome', a.outcome)];
    },
    example: () => {
      const e = i.examples?.[index] ?? {};
      return ['Contract example', text('Use made-up data only. For example: page size 2 · export the visible orders → orders 1041 and 1042.') +
        input('Input or starting point', 'input', e.input) + input('What is done', 'action', e.action) + input('Expected result', 'expected', e.expected)];
    },
    removeExample: () => ['Remove example', text(exampleText(i.examples[index]))],
    split: () => ['Propose a split', text(i.tickets[index].story) + text(i.tickets[index].criteria) +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">' +
      input('First demonstrable result', 'first', '', 4) + input('Deferred result', 'later', '', 4) + '</div>' +
      input('Why split here?', 'reason') + input('Alternative considered', 'alternative') +
      input('Shared prerequisites to keep in the first delivery (or none)', 'shared')],
    acceptDesign: () => ['Add two local drafts and keep the original?', text('Keep available: ' + i.designs[index].shared) + input('Decision reason', 'decision')],
    rejectDesign: () => ['Reject without adding drafts?', input('Decision reason', 'decision')],
    details: () => ['Edit brief', Object.entries(info).map(([key, label]) => input(label, key, i[key], 2)).join('')],
    question: () => ['Add question', input('Question', 'question', '', 3)],
    answer: () => ['Answer question', input(i.questions[index].question, 'answer', i.questions[index].answer, 3)],
    ticket: () => ['Ticket draft', ticketForm(i.tickets[index])],
    remove: () => ['Remove draft', text(i.tickets[index].title)],
    drop: () => [i.dropped ? 'Restore idea' : 'Drop idea', text(i.title + ' · The file will be kept.')],
    'shape': () => ['Shape with agent', picker.html + text('Start the agent in this workspace to read project code, ask questions and update this idea and its ticket drafts. Refresh after the session writes the file.')],
  };
  const [title, body] = forms[action]();
  const done = ctx.confirm({
    title, body: `<div class="idea-form">${body}<div class="k-meta">product/ideas/${esc(i.id)}.md</div></div>`,
    confirmLabel: action === 'shape' ? 'Start session' : ['drop', 'remove', 'removeExample'].includes(action) ? title : 'Save',
    run: async form => { await post(action, { index, ...Object.fromEntries(form), ...(picker && { agent: picker.agent?.id }) }); return action === 'shape' ? 'Session started' : 'Saved'; },
  });
  const dialog = picker && document.querySelector('#k-dialog form');
  picker?.bind(dialog, a => { dialog.querySelector('[type=submit]').disabled = !a?.ready; });
  return done;
}

export async function ideaPage(el, [id], ctx) {
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error('Invalid idea link.');
  const { idea, tracker, assumptions, slices } = await ctx.api(base + '/' + id);
  if (ctx.stale()) return;
  const demandIdeas = isOn(ctx.settings, 'demand') ? (await ctx.api(base)).ideas : null;
  if (ctx.stale()) return;
  ctx = Object.assign(Object.create(ctx), { assumptions, slices, demandIdeas }); // a spread would drop what ctx inherits from the shell
  ctx.setTitle(idea.title, [ctx.detailParent ?? { label: 'Inbox', href: '#/product/inbox' }]);
  el.innerHTML = `<div class="k-page">${renderIdea(idea, tracker, ctx)}</div>`;
  if (tracker.supported) for (const box of el.querySelectorAll('[data-delivery]')) {
    ctx.api(base + '/' + id + '/delivery/' + box.dataset.delivery).then(d => {
      box.textContent = d.status + ' · ' + (d.sprint || 'Unscheduled');
    }).catch(e => { box.textContent = e.message; });
  }
  el.onclick = async e => {
    const control = e.target.closest('[data-act]');
    if (!control) return;
    const { act: action, index } = control.dataset;
    control.disabled = true;
    try {
      if (action !== 'refresh' && !await actionFor(ctx, idea, action, Number(index))) return;
      if (!ctx.stale()) {
        dispatchEvent(new Event('hashchange'));
        ctx.refreshToday();
      }
    } catch (err) { ctx.toast(err.message, 'error'); }
    finally { control.disabled = false; }
  };
}
