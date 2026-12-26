import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isLocalKey } from '../../project.mjs';
import { isOn } from '../../../public/shell/features.js';
import { isDone } from '../../checks.mjs';
import { acceptInPlan, acceptInSnapshot, briefChanges, snapshot } from './drift.mjs';
import { checkVersion, createIdea, ideas, inspect, readIdea, required, saveIdea, sections, ticket } from './ideas.mjs';
import { candidate, scout } from './scout.mjs';
import { busy, connection, delivery, linkedTicket, publish, review } from './publish.mjs';

const href = id => '#/product/idea/' + id;
const caseOf = e => ({ name: e.input + ' · ' + e.action, expected: e.expected });
export function summary(ctx) {
  const waiting = [];
  for (const idea of ideas(ctx.root)) {
    if (idea.dropped) continue;
    const reason = idea.open ? idea.open + (idea.open === 1 ? ' open question' : ' open questions') : idea.stage === 'ready' ? 'Ready to review' : idea.error;
    if (reason) waiting.push({ title: idea.title, href: href(idea.id), kind: 'idea', label: reason, since: idea.date });
  }
  return { waiting };
}

function edit(idea, action, b, ctx) {
  const index = b.index;
  if (['split', 'acceptDesign', 'rejectDesign'].includes(action)) {
    if (!isOn(ctx.settings, 'slices') || idea.dropped) throw ctx.httpError(409, 'Draft splits unavailable.');
    const designs = idea.designs ??= [];
    if (action === 'split') {
      const source = Number.isInteger(index) && idea.tickets[index];
      if (!source || source.key) throw ctx.httpError(400, 'Choose an unpublished draft.');
      const fields = ['first', 'later', 'reason', 'shared', 'alternative'];
      const proposal = Object.fromEntries(fields.map(k => [k, required(b[k], k)]));
      if (proposal.first === proposal.later) throw ctx.httpError(400, 'Describe distinct results.');
      designs.push({ ...proposal, source: source.title, status: 'pending' });
    } else {
      const d = Number.isInteger(index) && designs[index];
      if (!d || d.status !== 'pending') throw ctx.httpError(409, 'Choose a pending design.');
      d.decision = required(b.decision, 'a decision reason');
      d.status = action === 'acceptDesign' ? 'accepted' : 'rejected';
      if (d.status === 'accepted') {
        for (const result of [d.first, d.later]) {
          idea.tickets.push({ ...ticket({ title: result.split('\n')[0], story: result }), design: index + 1 });
        }
      }
    }
  } else if (action === 'assumption' && isOn(ctx.settings, 'assumptions')) {
    const entries = idea.assumptions ??= [];
    if (!Number.isInteger(index) || index < 0 || index > entries.length) throw ctx.httpError(400, 'Invalid assumption.');
    const entry = Object.fromEntries(['claim', 'owner', 'expiry', 'check'].map(k => [k, required(b[k], k)]));
    const date = new Date(entry.expiry);
    if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== entry.expiry) throw ctx.httpError(400, 'Use YYYY-MM-DD.');
    entries[index] = { ...entry, outcome: String(b.outcome ?? '').trim() };
  } else if (action === 'example' && isOn(ctx.settings, 'examples')) {
    const entries = idea.examples ??= [];
    if (!Number.isInteger(index) || index < 0 || index > entries.length || index >= 50) throw ctx.httpError(400, 'An idea has up to 50 examples.');
    const entry = Object.fromEntries([['input', 'the input'], ['action', 'what is done'], ['expected', 'the expected result']].map(([k, label]) => [k, required(b[k], label)]));
    if (Object.values(entry).some(v => v.length > 200)) throw ctx.httpError(400, 'Use up to 200 characters per field.');
    if (entries.some((e, i) => i !== index && caseOf(e).name === caseOf(entry).name)) throw ctx.httpError(409, 'There is already an example for this input and action.');
    entries[index] = entry;
  } else if (action === 'removeExample' && Number.isInteger(index) && idea.examples?.[index]) {
    idea.examples.splice(index, 1);
  } else if (action === 'demand' && isOn(ctx.settings, 'demand')) {
    const fields = ['job', 'sourceId', 'kind', 'segment', 'targets', 'released', 'reason'];
    const d = Object.fromEntries(fields.map(k => [k, String(b[k] ?? '').trim()]));
    if (!['customer', 'internal'].includes(d.kind)) throw ctx.httpError(400, 'Choose a source type.');
    if (d.released && !/^\d{4}-\d{2}-\d{2}$/.test(d.released)) throw ctx.httpError(400, 'Enter a release date.');
    idea.demand = d;
  } else if (action === 'trial' && isOn(ctx.settings, 'demand')) {
    const trials = idea.trials ??= [];
    if (b.consent !== 'yes' || !['yes', 'no'].includes(b.success) || !String(b.minutes ?? '').trim() ||
      !Number.isFinite(+b.minutes) || +b.minutes < 0 || trials.length >= 5) throw ctx.httpError(400, 'Check consent, minutes and the five-attempt limit.');
    trials.push({ minutes: +b.minutes, success: b.success === 'yes' });
  } else if (action === 'peer' && isOn(ctx.settings, 'demand')) {
    const url = required(b.url, 'a source URL');
    if (!URL.canParse(url) || !/^https?:/.test(url) || !['keep', 'drop'].includes(b.verdict)) throw ctx.httpError(400, 'Check the source and decision.');
    idea.peer = { url, verdict: b.verdict, capability: required(b.capability, 'a capability'), reason: required(b.reason, 'a local reason') };
  } else if (action === 'details') {
    for (const key of Object.keys(sections)) if (key !== 'evidence') idea[key] = String(b[key] ?? '').trim();
  } else if (action === 'question') {
    idea.questions.push({ question: required(b.question, 'a question'), answer: '' });
  } else if (action === 'answer' && Number.isInteger(index) && idea.questions[index]) {
    idea.questions[index].answer = required(b.answer, 'an answer');
  } else if (action === 'ticket' && Number.isInteger(index) && index >= 0 && index <= idea.tickets.length && !idea.tickets[index]?.key) {
    required(b.title, 'a ticket title');
    const draft = ticket(b);
    if (idea.tickets[index]?.design) draft.design = idea.tickets[index].design;
    idea.tickets[index] = draft;
  } else if (action === 'remove' && Number.isInteger(index) && idea.tickets[index] && !idea.tickets[index].key) {
    idea.tickets.splice(index, 1);
  } else if (action === 'drop' && !idea.tickets.some(t => t.key)) {
    idea.dropped = !idea.dropped;
  } else throw ctx.httpError(400, 'Invalid idea change.');
  return saveIdea(ctx.root, idea);
}

async function change(ctx, id, action, b) {
  const idea = readIdea(ctx.root, id);
  if (busy(id)) throw ctx.httpError(409, 'A ticket is being created. Try again shortly.');
  if (action === 'publish') return publish(ctx, idea, b.token);
  checkVersion(idea, b.version);
  if (['scout', 'propose'].includes(action) && isOn(ctx.settings, 'demand') && isOn(ctx.settings, 'findings')) {
    const proposal = await scout(ctx, idea, ideas(ctx.root));
    if (action === 'scout') return { proposal };
    if (!proposal || JSON.stringify(proposal) !== JSON.stringify(b.proposal) ||
      !candidate(idea, ideas(ctx.root), ctx.findingTitles()))
      throw ctx.httpError(409, 'Review the current proposal again.');
    checkVersion(readIdea(ctx.root, id), b.version);
    idea.tickets.push(ticket({ title: proposal.title, story: 'Source ideas: ' + proposal.sources.join(', ') }));
    return saveIdea(ctx.root, idea);
  }
  if (action === 'build') {
    if (!isOn(ctx.settings, 'sprint')) throw ctx.httpError(409, 'Enable Development to build locally.');
    const direct = b.index === null && !idea.tickets.length;
    const draft = direct ? ticket({ title: b.title, story: b.description, criteria: b.criteria })
      : Number.isInteger(b.index) && idea.tickets[b.index];
    if (idea.dropped || !draft || draft.key) throw ctx.httpError(409, 'Choose an unlinked draft on an active idea.');
    const examples = isOn(ctx.settings, 'examples') && Array.isArray(b.examples) ? (idea.examples ?? []).flatMap((e, i) => b.examples.includes(i) ? [caseOf(e)] : []) : [];
    const result = ctx.createLocalWork(b.sprint, b, key => {
      draft.key = key;
      draft.submitted = snapshot(idea);
      if (direct) idea.tickets.push(draft);
      saveIdea(ctx.root, idea);
    }, examples);
    return { key: result.key, sprint: result.n };
  }
  if (action === 'review') return review(ctx, idea, b.index, isOn(ctx.settings, 'sharingreview') && typeof b.omit === 'string' ? b.omit : '');
  if (action === 'shape') {
    if (idea.tickets.some(t => t.key)) throw ctx.httpError(409, 'Shaping requires an unpublished idea.');
    const prompt = readFileSync(join(ctx.app, 'workspace-template', 'templates', 'shape-idea.md'), 'utf8');
    await ctx.launchAgent(b.agent, ctx.root, prompt.replace('{{file}}', 'product/ideas/' + id + '.md'), 'Shape ' + id);
    return { id };
  }
  return edit(idea, action, b, ctx);
}

function sourceOf(ctx, key) {
  const idea = ideas(ctx.root).find(i => i.tickets.some(t => t.key && t.key === key)), draft = idea?.tickets.find(t => t.key === key);
  const t = draft?.submitted && ctx.ticketOf(key)?.t;
  return { idea, draft, t, changes: t && !isDone(t) ? briefChanges(idea, draft, t.md) : [] };
}

async function decide(ctx, key, action, b) {
  const { idea, t, changes } = sourceOf(ctx, key);
  const change = changes.find(c => c.id === b.id && c.how === b.how);
  if (!change || (action === 'accept' && change.how === 'hand')) throw ctx.httpError(409, 'The brief or the plan changed meanwhile. Reload the ticket.');
  if (busy(idea.id)) throw ctx.httpError(409, 'A ticket is being created. Try again shortly.');
  const saved = readIdea(ctx.root, idea.id), draft = saved.tickets.find(x => x.key === key);
  if (action === 'accept') {
    // The plan first: if saving the idea fails, the plan already says it and the change is no longer open.
    ctx.savePlan(t, acceptInPlan(t.md, change));
    draft.submitted = acceptInSnapshot(draft.submitted, change);
  } else draft.dismissed = [...draft.dismissed ?? [], change.id];
  saveIdea(ctx.root, saved);
  await ctx.log(key, (action === 'accept' ? 'Took a change of the Product brief into the plan: ' : 'Kept the plan although the Product brief changed: ') + change.label);
  return { ok: true };
}

export async function handle(req, res, path, ctx) {
  const send = data => ctx.json(res, 200, data);
  const parts = path.split('/');
  const [area, id, action, index] = parts;
  if (req.method === 'GET' && area === 'ticket' && parts.length === 2) {
    if (!isOn(ctx.settings, 'sprint')) throw ctx.httpError(404, 'Development is disabled.');
    if (!/^[A-Z][A-Z0-9_]*-L?\d+$/.test(id)) throw ctx.httpError(400, 'Enter a full tracker key.');
    const sprint = ctx.sprintForKey(id);
    if (sprint) return send({ sprint, key: id });
    if (isLocalKey(id)) throw ctx.httpError(404, 'This local item is not on the active board. Check the board method or archive.');
    const source = ideas(ctx.root).find(i => i.tickets.some(t => t.key === id));
    if (!source) throw ctx.httpError(404, 'This ticket is not on a local board yet.');
    return send(await linkedTicket(ctx, source, id));
  }
  if (req.method === 'GET' && area === 'source' && isOn(ctx.settings, 'sprint')) {
    const { idea, t, changes } = sourceOf(ctx, id);
    return send({ id: idea?.id ?? null, planPath: t?.planPath, changes });
  }
  if (req.method === 'POST' && area === 'source' && ['accept', 'dismiss'].includes(action) && parts.length === 3 && isOn(ctx.settings, 'sprint')) {
    return send(await decide(ctx, id, action, await ctx.readBody()));
  }
  if (area !== 'ideas') return false;
  if (req.method === 'GET') {
    if (parts.length === 1) return send({ ideas: ideas(ctx.root), tracker: connection(ctx) });
    if (parts.length === 2) return send({ idea: inspect(readIdea(ctx.root, id)), assumptions: isOn(ctx.settings, 'assumptions'), slices: isOn(ctx.settings, 'slices'), tracker: connection(ctx) });
    if (action === 'delivery' && /^\d+$/.test(index)) return send(await delivery(ctx, id, Number(index)));
  }
  if (req.method === 'POST') {
    if (parts.length === 1) return send(createIdea(ctx.root, await ctx.readBody()));
    if (parts.length === 3) return send(await change(ctx, id, action, await ctx.readBody()));
  }
  return false;
}
