import { appendFileSync, lstatSync, readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { projectKey, sprintDir } from './project.mjs';

const validDay = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
const text = (s, max) => typeof s === 'string' && s.trim() === s && s.length > 0 && s.length <= max && !/[|<>\p{Cc}\p{Zl}\p{Zp}]/u.test(s);
const valid = f => text(f.name, 80) && /^[\w.-]+$/.test(f.name) && text(f.owner, 80) && text(f.condition, 300) &&
  validDay(f.review) && ['pending', 'removed'].includes(f.state);

export function readFlags(markdown) {
  const latest = new Map();
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.startsWith('HQ flag | ')) continue;
    const [, name, owner, review, state, condition, recorded, extra] = line.split(' | ');
    const flag = { name, owner, review, state, condition };
    const prior = latest.get(name);
    if (extra === undefined && valid(flag) && validDay(recorded)) latest.set(name, {
      ...flag, recorded, revision: (prior?.revision ?? 0) + 1,
      renewals: (prior?.renewals ?? 0) + Number(state === 'pending' && !!prior && review > prior.review),
    });
  }
  return [...latest.values()];
}

export function appendFlag(path, b, today, httpError) {
  if (!valid(b)) throw httpError(400, 'Check the flag, owner, date and removal condition. Use plain text without pipes or angle brackets.');
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) throw httpError(409, 'Create a regular release notes file first.');
  const notes = readFileSync(path, 'utf8');
  const prior = readFlags(notes).find(f => f.name === b.name);
  if ((prior?.revision ?? 0) !== b.revision || prior?.state === 'removed' ||
      (prior && ['owner', 'review', 'condition'].some(k => prior[k] !== b.expected?.[k])))
    throw httpError(409, 'Flag changed. Refresh the release notes.');
  if (b.state === 'removed' && (!prior || prior.condition !== b.condition || prior.owner !== b.owner || prior.review !== b.review))
    throw httpError(409, 'Confirm removal against the original entry.');
  const nl = notes.includes('\r\n') ? '\r\n' : '\n';
  const line = ['HQ flag', b.name, b.owner, b.review, b.state, b.condition, today].join(' | ');
  appendFileSync(path, nl + nl + line + nl);
  return { name: b.name, recorded: today };
}

export async function flagRegister(root, sprints, today) {
  const flags = [], totals = [], unreadable = [];
  const project = projectKey();
  const folders = sprints.map(sprint => ({ sprint, folder: join(root, sprintDir(sprint)) }));
  for (const { sprint, folder } of folders) {
    const counts = { sprint, removed: 0, renewals: 0 };
    const files = await readdir(folder, { withFileTypes: true }).catch(() => null);
    if (!files) { unreadable.push(sprintDir(sprint)); continue; }
    for (const file of files) {
      if (!file.isFile() || !file.name.startsWith(project + '-') || !/^L?\d+-release\.md$/.test(file.name.slice(project.length + 1))) continue;
      const key = file.name.slice(0, -'-release.md'.length);
      const notes = await readFile(join(folder, file.name), 'utf8').catch(() => null);
      if (notes === null) { unreadable.push(sprintDir(sprint) + '/' + file.name); continue; }
      for (const f of readFlags(notes)) {
        counts.renewals += f.renewals;
        if (f.state === 'removed') counts.removed++;
        else flags.push({ ...f, key, sprint, due: f.review <= today });
      }
    }
    if (counts.removed || counts.renewals) totals.push(counts);
  }
  return { flags: flags.sort((a, b) => a.review.localeCompare(b.review)), totals, unreadable };
}
