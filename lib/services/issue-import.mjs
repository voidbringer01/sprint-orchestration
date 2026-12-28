import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { addExamples, appendTickets, cellSafe } from '../edit.mjs';
import { readJson, writeJson } from '../json-file.mjs';
import { parseSprintReadme } from '../parse.mjs';
import { branchConfig, fullKey, isLocalKey, isKanban, projectKey, sprintDir } from '../project.mjs';

const read = path => existsSync(path) ? readFileSync(path, 'utf8') : '';
const registry = hq => join(hq, 'ref', 'issue-links.json');
export function issueLinks(hq) {
  const links = readJson(registry(hq), {});
  for (const [key, url] of Object.entries(links)) {
    if (!/^https:\/\/github\.com\/[a-z0-9-]+\/[a-z0-9_.-]+\/issues\/[1-9]\d*$/i.test(url) || !key.endsWith('-' + url.split('/').at(-1)))
      throw conflict('Check the source link for ' + key + ' in ref/issue-links.json.');
  }
  return links;
}
const conflict = message => Object.assign(new Error(message), { status: 409 });

export function checkSource(tr, ticket) {
  if (isLocalKey(ticket.key)) throw conflict('Local work has no tracker issue.');
  if (ticket.issueUrl && tr.browseUrl(ticket.key).toLowerCase() !== ticket.issueUrl.toLowerCase())
    throw conflict(ticket.key + ' is linked to ' + ticket.issueUrl + '. Switch back to its source repository.');
}

// A key identifies the same ticket throughout a workspace, including earlier sprints.
function inventory(hq) {
  const links = issueLinks(hq);
  const keys = new Set();
  for (const dir of readdirSync(hq).filter(d => /^(board|sprint-\d+)$/.test(d))) {
    const path = join(hq, dir);
    for (const t of parseSprintReadme(read(join(path, 'README.md'))).tickets) keys.add(t.key);
    for (const file of readdirSync(path)) {
      if (/^[A-Z][A-Z0-9_]*-L?\d+\.md$/.test(file)) keys.add(file.slice(0, -3));
      if (/^done-\d{4}-\d{2}\.md$/.test(file))
        for (const t of parseSprintReadme(read(join(path, file))).tickets) if (isLocalKey(t.key)) keys.add(t.key);
    }
  }
  return { links, keys };
}

function describe(tr, issue, local) {
  const key = fullKey(issue.number);
  return linkStatus({ ...issue, key, url: tr.browseUrl(key) }, local);
}

function linkStatus(issue, { keys, links }) {
  const { key, url } = issue;
  const linked = links[key];
  return { ...issue, linked, collision: !linked && keys.has(key),
    blocked: !!linked && linked.toLowerCase() !== url.toLowerCase() };
}

function replace(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path + '.tmp', text);
  renameSync(path + '.tmp', path);
}

function plan(hq, dir, { key, title, url }) {
  const template = read(join(hq, 'templates', 'ticket-plan.md'));
  const body = template.match(/^## Goal\b[^]*/m)?.[0] ?? '## Goal\n\n## Repositories\n\n## Plan\n\n## Open questions\n';
  return '# ' + key + ': ' + title + '\n\n- **Ticket:** ' + url + '\n- **Type / SP / Priority:** Issue\n- **Status:** planned\n- **Branch:** '
    + branchConfig().featurePrefix + key + '\n\n' + body.replaceAll(projectKey() + '-XXXX', key).replaceAll('sprint-<N>', dir)
      .replace('<one paragraph, in our words>', '').replace('- [ ] Q1 — who to ask:', '');
}

// Synchronous like issue import: allocate the key and publish the row without yielding.
export function addLocalWork(hq, n, { title, description, criteria = '', repos = [] }, known, link, examples = []) {
  const invalid = message => { throw Object.assign(new Error(message), { status: 400 }); };
  if (!Number.isSafeInteger(n) || n < 1 || (isKanban() && n !== 1)) invalid('Choose a board.');
  if (typeof title !== 'string' || !title.trim() || title.length > 160 || /[\r\n]/.test(title)) invalid('Enter a one-line title up to 160 characters.');
  if (typeof description !== 'string' || !description.trim() || description.length > 20000) invalid('Describe the work in up to 20000 characters.');
  if (typeof criteria !== 'string' || criteria.length > 20000) invalid('Use up to 20000 characters for acceptance criteria.');
  if (!Array.isArray(repos)) invalid('Choose repositories from the list.');
  const selected = [...new Set(repos)].map(path => {
    const repo = known.find(r => r.path && r.path === path);
    if (!repo) invalid('A selected repository is no longer available.');
    return repo;
  });
  const dir = join(hq, sprintDir(n)), file = join(dir, 'README.md');
  const board = read(file);
  if (!board) throw conflict('Cannot find the selected board.');
  const { keys } = inventory(hq);
  let id = 1;
  while (keys.has(fullKey('L' + id))) id++;
  const key = fullKey('L' + id);
  const updated = appendTickets(board, [{ key, title, typeSp: 'Local', repos: selected.map(r => r.label).join(', ') }]);
  const md = [
    '# ' + key + ': ' + title.trim(), '',
    '- **Type / SP / Priority:** Local',
    '- **Status:** planned',
    '- **Branch:** ' + branchConfig().featurePrefix + key, '',
    '## Goal', '', description.trim().replace(/^## /gm, '### '), '',
    '## Repositories', '', '| Repo | Path | Base | What changes | Planned files |', '|---|---|---|---|---|',
    ...selected.map(r => '| ' + [r.label, r.path, r.base || branchConfig().baseBranch, '', ''].map(cellSafe).join(' | ') + ' |'),
    '', '## Acceptance criteria', '', ...(criteria.trim() ? [criteria.trim().replace(/^## /gm, '### '), ''] : []), '## Plan', '', '## Open questions', '',
  ].join('\n');
  const files = [[key + '.md', md]];
  if (examples.length) files.push([key + '-test-plan.md', addExamples(null, { key, title: title.trim(), planFile: key + '.md' }, examples, new Date().toLocaleDateString('sv-SE'))]);
  const made = [];
  const undo = () => made.forEach(path => unlinkSync(path));
  try {
    for (const [name, text] of files) {
      writeFileSync(join(dir, name), text, { flag: 'wx' });
      made.push(join(dir, name));
    }
    replace(file, updated);
  } catch (err) { undo(); throw err; }
  try { link?.(key); } catch (err) {
    // The Product file failed its version check or could not be written.
    replace(file, board);
    undo();
    throw err;
  }
  return { key, n };
}

function newSprint(n, start, end) {
  const day = d => /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().startsWith(d);
  if (isKanban() || !day(start) || !day(end) || end < start) throw conflict('Choose valid local sprint dates.');
  return '# ' + projectKey() + ' Sprint ' + n + ' — ' + start + ' → ' + end +
    '\n\n| Ticket | Title | Type / SP | Repos | Status | Plan |\n|---|---|---|---|---|---|\n';
}

export function createIssueImport({ hq, tracker, trackerConfigured, httpError }) {
  const repository = () => trackerConfigured() && tracker().capabilities?.repositoryIssues ? tracker().repository : null;

  async function options() {
    const issueRepo = repository();
    const issueTypes = issueRepo && tracker().capabilities.create ? await tracker().issueTypes(projectKey()) : [];
    return { issueRepo, issueTypes };
  }

  async function create({ repository: source, type, summary, description, parent }) {
    const tr = tracker();
    if (!repository() || source !== repository()) throw conflict('The repository changed. Reopen the issue picker.');
    if (!tr.capabilities.create || tr.capabilities.writes === false) throw conflict('Issue creation is disabled.');
    // Read local state before posting. A filesystem error must not hide a successful remote write.
    const local = inventory(hq);
    const made = await tr.createIssue({ project: projectKey(), type, summary, description, parent }, () => tracker() === tr);
    return linkStatus(made, local);
  }

  async function list(options) {
    const tr = tracker();
    if (!repository()) throw httpError(409, 'Connect a repository first.');
    const issues = await tr.repositoryIssues(options);
    if (tr !== tracker()) throw conflict('Settings changed. Reopen the issue picker.');
    const local = inventory(hq);
    return { repository: tr.repository, issues: issues.map(i => describe(tr, i, local)) };
  }

  async function add(n, { repository: source, issues, link = [], start, end }, create = false) {
    const tr = tracker(), project = projectKey(), dir = sprintDir(n);
    if (create && isKanban()) throw conflict('Use Add ticket on the Kanban board.');
    if (!repository() || source !== repository()) throw conflict('The repository changed. Reopen the issue picker.');
    if (!Number.isInteger(n) || n < 1 || n > 9999 || (isKanban() && n !== 1)) throw httpError(400, 'Invalid board or sprint.');
    if (!Array.isArray(issues) || !issues.length || !Array.isArray(link)) throw httpError(400, 'Choose at least one issue.');
    const selected = [];
    for (const number of new Set(issues)) {
      if (!Number.isSafeInteger(number) || number < 1) throw httpError(400, 'Invalid issue number.');
      const [item] = await tr.repositoryIssues({ lookup: number });
      selected.push(item);
    }
    // Recheck after the network calls. Validate the whole batch before any local writes.
    if (tracker() !== tr || projectKey() !== project || sprintDir(n) !== dir) throw conflict('Settings changed. Reopen the issue picker.');
    const local = inventory(hq), file = join(hq, dir, 'README.md');
    const original = read(file);
    const board = original || (create && !existsSync(file) ? newSprint(n, start, end) : '');
    if (!board) throw conflict('Cannot find the selected board.');
    const existing = new Set(parseSprintReadme(board).tickets.map(t => t.key));
    const rows = [];
    let linked = 0;
    for (const item of selected) {
      const issue = describe(tr, item, local);
      if (issue.blocked) throw conflict(issue.key + ' is already linked to ' + issue.linked);
      if (issue.collision && !link.includes(item.number)) throw conflict('Confirm linking the existing ticket ' + issue.key + '.');
      if (!issue.linked) {
        local.links[issue.key] = issue.url;
        linked++;
      }
      if (!existing.has(issue.key)) {
        issue.title = issue.title.replace(/\s+/g, ' ').trim();
        rows.push(issue);
      }
    }
    const updated = rows.length ? appendTickets(board, rows) : board;
    if (linked) writeJson(registry(hq), local.links);
    if (rows.length) {
      mkdirSync(dirname(file), { recursive: true });
      for (const issue of rows) {
        const path = join(hq, dir, issue.key + '.md');
        if (!existsSync(path)) writeFileSync(path, plan(hq, dir, issue), { flag: 'wx' });
      }
      replace(file, updated);
    }
    return { n, added: rows.length, linked };
  }

  return { options, list, create, add };
}
