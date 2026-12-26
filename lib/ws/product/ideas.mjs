import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isLocalKey } from '../../project.mjs';
import { readyCheck } from '../../ready.mjs';
import { snapshot } from './drift.mjs';

export const sections = { problem: 'Problem', who: 'Who', evidence: 'Evidence', success: 'Success', scope: 'Out of scope', impact: 'Code impact', risk: 'Risk' };
const folder = root => join(root, 'product', 'ideas');
const bad = message => Object.assign(new Error(message), { status: 400 });
const version = text => createHash('sha256').update(text).digest('hex');
export function required(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw bad('Enter ' + label + '.');
  return value.trim();
}

export function ticket(fields) {
  const draft = {};
  for (const key of ['title', 'story', 'criteria', 'size', 'type']) draft[key] = String(fields[key] ?? '').trim();
  draft.type ||= 'Story';
  for (const key of ['repos', 'labels']) draft[key] = String(fields[key] ?? '').split(',').map(v => v.trim()).filter(Boolean);
  if (draft.labels.some(label => /\s/.test(label))) throw bad('Separate labels with commas and use no spaces within a label.');
  return draft;
}

export function inspect(idea) {
  const open = idea.questions.filter(q => !q.answer.trim()).length;
  const tickets = idea.tickets.map(t => ({ ...t, local: !!t.key && isLocalKey(t.key), findings: readyCheck({ ...t, impact: idea.impact, questions: idea.questions }) }));
  const pending = tickets.filter(t => !t.key);
  let stage = idea.problem || idea.impact || tickets.length || idea.questions.length ? 'shaped' : 'inbox';
  if (tickets.length && !pending.length) stage = tickets.some(t => t.local) ? 'linked' : 'pushed';
  else if (idea.dropped) stage = 'dropped';
  else if (pending.length && pending.every(t => !t.findings.some(f => f.level === 'error'))) stage = 'ready';
  return { ...idea, tickets, open, stage };
}

function format(idea) {
  const { title, date, source, dropped, questions, tickets } = idea;
  const parts = ['# ' + title, JSON.stringify({ date, source, dropped, peer: idea.peer, demand: idea.demand, trials: idea.trials, assumptions: idea.assumptions, designs: idea.designs, examples: idea.examples })];
  for (const [key, name] of Object.entries(sections)) {
    const quoted = String(idea[key] ?? '').replace(/^/gm, '> ');
    parts.push('## ' + name + '\n' + quoted);
  }
  for (const [name, items] of [['Questions', questions], ['Tickets', tickets]]) {
    parts.push('## ' + name + '\n~~~json\n' + JSON.stringify(items, null, 2) + '\n~~~');
  }
  return parts.join('\n\n') + '\n';
}

export function readIdea(root, id) {
  if (!/^[a-z0-9-]+$/.test(id)) throw bad('Invalid idea id.');
  let raw;
  try { raw = readFileSync(join(folder(root), id + '.md'), 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') throw Object.assign(new Error('Idea no longer available.'), { status: 404 }); throw e; }
  try {
    const [header, ...blocks] = raw.replaceAll('\r\n', '\n').split(/^## /m);
    const [title, meta] = header.trim().split(/\n+/);
    const data = JSON.parse(meta);
    const idea = { id, version: version(raw), title: title.slice(2), date: data.date, source: data.source, dropped: data.dropped };
    if (data.peer) idea.peer = data.peer;
    if (data.demand) idea.demand = data.demand;
    if (data.trials) idea.trials = data.trials;
    if (data.assumptions) idea.assumptions = data.assumptions;
    if (data.designs) idea.designs = data.designs;
    if (data.examples) idea.examples = data.examples;
    const byName = new Map(blocks.map(b => [b.split('\n')[0], b.slice(b.indexOf('\n') + 1).trimEnd()]));
    for (const [key, name] of Object.entries(sections)) idea[key] = byName.get(name).replace(/^> ?/gm, '');
    const list = name => JSON.parse(byName.get(name).replace(/^~~~json\n|\n~~~$/g, ''));
    idea.questions = list('Questions').map(q => ({ question: required(q.question, 'a question'), answer: String(q.answer ?? '') }));
    idea.tickets = list('Tickets').map(t => {
      const draft = ticket(t);
      if (Number.isSafeInteger(t.design) && t.design > 0) draft.design = t.design;
      if (t.key) {
        if (!/^[A-Z][A-Z0-9_]*-L?\d+$/.test(t.key)) throw bad('Invalid key.');
        draft.key = t.key;
        draft.target = t.target;
        if (t.submitted) draft.submitted = snapshot(t.submitted);
        if (t.dismissed) draft.dismissed = t.dismissed.map(String);
      }
      return draft;
    });
    return idea;
  } catch {
    throw Object.assign(new Error('Check the headings and JSON in product/ideas/' + id + '.md.'), { status: 409 });
  }
}

export function ideas(root) {
  let names;
  try { names = readdirSync(folder(root)); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const rows = [];
  for (const name of names) {
    if (!/^[a-z0-9-]+\.md$/.test(name)) continue;
    const id = name.slice(0, -3);
    try { rows.push(inspect(readIdea(root, id))); }
    catch (e) { rows.push({ id, title: name, stage: 'inbox', error: e.message, questions: [], tickets: [], open: 0 }); }
  }
  return rows.sort((a, b) => String(b.date ?? '').localeCompare(a.date ?? ''));
}

export function createIdea(root, body) {
  const title = required(body.title, 'a title').replace(/[\r\n]+/g, ' ');
  const evidence = required(body.evidence, 'the original request');
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-|-$/g, '') || 'idea';
  const id = slug + '-' + randomUUID().slice(0, 8);
  mkdirSync(folder(root), { recursive: true });
  const idea = { id, title, date: new Date().toISOString(), source: String(body.source ?? '').trim(), evidence, questions: [], tickets: [] };
  writeFileSync(join(folder(root), id + '.md'), format(idea), { flag: 'wx' });
  return { id };
}

export function checkVersion(idea, expected) {
  if (idea.version !== expected) throw Object.assign(new Error('This idea changed. Refresh it before continuing.'), { status: 409 });
}

export function saveIdea(root, idea) {
  checkVersion(readIdea(root, idea.id), idea.version);
  const path = join(folder(root), idea.id + '.md');
  writeFileSync(path + '.tmp', format(idea));
  renameSync(path + '.tmp', path);
  return { id: idea.id };
}
