import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isLocalKey } from '../../project.mjs';
import { isOn } from '../../../public/shell/features.js';
import { checkVersion, createIdea, ideas, inspect, readIdea, required, saveIdea, sections, ticket } from './ideas.mjs';
import { busy, connection, delivery, linkedTicket, publish, review } from './publish.mjs';

const href = id => '#/product/idea/' + id;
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
  if (action === 'details') {
    for (const key of Object.keys(sections)) if (key !== 'evidence') idea[key] = String(b[key] ?? '').trim();
  } else if (action === 'question') {
    idea.questions.push({ question: required(b.question, 'a question'), answer: '' });
  } else if (action === 'answer' && Number.isInteger(index) && idea.questions[index]) {
    idea.questions[index].answer = required(b.answer, 'an answer');
  } else if (action === 'ticket' && Number.isInteger(index) && index >= 0 && index <= idea.tickets.length && !idea.tickets[index]?.key) {
    required(b.title, 'a ticket title');
    idea.tickets[index] = ticket(b);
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
  if (action === 'build') {
    if (!isOn(ctx.settings, 'sprint')) throw ctx.httpError(409, 'Enable Development to build locally.');
    const direct = b.index === null && !idea.tickets.length;
    const draft = direct ? ticket({ title: b.title, story: b.description, criteria: b.criteria })
      : Number.isInteger(b.index) && idea.tickets[b.index];
    if (idea.dropped || !draft || draft.key) throw ctx.httpError(409, 'Choose an unlinked draft on an active idea.');
    const result = ctx.createLocalWork(b.sprint, b, key => {
      draft.key = key;
      if (direct) idea.tickets.push(draft);
      saveIdea(ctx.root, idea);
    });
    return { key: result.key, sprint: result.n };
  }
  if (action === 'review') return review(ctx, idea, b.index);
  if (action === 'shape') {
    if (!isOn(ctx.settings, 'claude') || idea.tickets.some(t => t.key)) throw ctx.httpError(409, 'Shaping requires Claude and an unpublished idea.');
    const prompt = readFileSync(join(ctx.app, 'workspace-template', 'templates', 'shape-idea.md'), 'utf8');
    await ctx.launchClaude(ctx.root, prompt.replace('{{file}}', 'product/ideas/' + id + '.md'), 'Shape ' + id);
    return { id };
  }
  return edit(idea, action, b, ctx);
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
    const source = ideas(ctx.root).find(i => i.tickets.some(t => t.key && t.key === id));
    return send({ id: source?.id ?? null });
  }
  if (area !== 'ideas') return false;
  if (req.method === 'GET') {
    if (parts.length === 1) return send({ ideas: ideas(ctx.root), tracker: connection(ctx) });
    if (parts.length === 2) return send({ idea: inspect(readIdea(ctx.root, id)), tracker: connection(ctx) });
    if (action === 'delivery' && /^\d+$/.test(index)) return send(await delivery(ctx, id, Number(index)));
  }
  if (req.method === 'POST') {
    if (parts.length === 1) return send(createIdea(ctx.root, await ctx.readBody()));
    if (parts.length === 3) return send(await change(ctx, id, action, await ctx.readBody()));
  }
  return false;
}
