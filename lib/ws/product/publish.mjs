import { randomUUID } from 'node:crypto';
import { isLocalKey, projectKey } from '../../project.mjs';
import { checkVersion, inspect, readIdea, saveIdea } from './ideas.mjs';

const previews = new Map();
const publishing = new Set();

export function connection(ctx) {
  const configured = ctx.trackerConfigured();
  const tr = ctx.tracker();
  return { configured, supported: !!(configured && tr.capabilities.create && tr.capabilities.product), name: tr?.name };
}

export async function review(ctx, idea, index, omit = '') {
  const tr = ctx.tracker();
  if (!connection(ctx).supported) throw ctx.httpError(409, 'Configure a tracker with Product support in Settings.');
  const draft = inspect(idea).tickets[index];
  if (!draft || draft.key || idea.dropped || draft.findings.some(f => f.level === 'error')) throw ctx.httpError(409, 'Resolve blocking findings before publishing.');
  const project = projectKey();
  const types = await tr.issueTypes(project);
  const type = types.find(t => !t.subtask && t.name.toLowerCase() === draft.type.toLowerCase());
  if (!type) throw ctx.httpError(409, 'Choose a supported type: ' + types.flatMap(t => t.subtask ? [] : [t.name]).join(', '));
  const redact = text => omit ? text.split(omit).join('[excluded]') : text;
  const summary = redact(draft.title);
  const duplicates = await tr.search(summary, project);
  const description = [draft.story, '## Acceptance criteria', draft.criteria, '## Code impact', idea.impact,
    'Repositories: ' + draft.repos.join(', '), 'Size: ' + draft.size].join('\n\n');
  const fields = { project, type: type.id, summary, description: redact(description), labels: draft.labels.filter(label => !omit || !label.includes(omit)) };
  const token = randomUUID();
  if (previews.size >= 100) previews.delete(previews.keys().next().value);
  previews.set(token, { tr, id: idea.id, version: idea.version, index, fields, until: Date.now() + 600000 });
  return { token, fields, type: type.name, duplicates, destination: new URL(tr.browseUrl(project + '-1')).origin };
}

export function busy(id) { return publishing.has(id); }

export async function publish(ctx, idea, token) {
  const preview = previews.get(token);
  previews.delete(token);
  if (!preview || preview.id !== idea.id || preview.tr !== ctx.tracker() || preview.until < Date.now() || preview.fields.project !== projectKey() || !connection(ctx).supported) {
    throw ctx.httpError(409, 'Review the ticket again before creating it.');
  }
  checkVersion(idea, preview.version);
  if (busy(idea.id)) throw ctx.httpError(409, 'A ticket is already being created.');
  publishing.add(idea.id);
  try {
    const { key, url } = await preview.tr.createIssue(preview.fields);
    idea.tickets[preview.index].key = key;
    idea.tickets[preview.index].target = url;
    try { saveIdea(ctx.root, idea); }
    catch { throw ctx.httpError(409, 'Created ' + key + ' but the idea changed or could not be saved. Record this key locally before trying again.'); }
    return { key };
  } finally { publishing.delete(idea.id); }
}

export async function delivery(ctx, id, index) {
  const draft = readIdea(ctx.root, id).tickets[index];
  if (!draft?.key || isLocalKey(draft.key) || !connection(ctx).supported) throw ctx.httpError(409, 'Check the linked ticket and tracker configuration.');
  const tr = ctx.tracker();
  if (draft.target !== tr.browseUrl(draft.key)) throw ctx.httpError(409, 'Switch to the tracker used to create this ticket.');
  return tr.delivery(draft.key);
}

export async function linkedTicket(ctx, idea, key) {
  const index = idea.tickets.findIndex(t => t.key === key);
  const tr = ctx.tracker();
  const status = await delivery(ctx, idea.id, index);
  const issue = await tr.issue(key);
  return { ...status, key, summary: issue.summary, description: issue.description, url: tr.browseUrl(key), source: idea.id, linked: true };
}
