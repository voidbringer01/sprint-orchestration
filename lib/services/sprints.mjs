import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseCriteria, parsePlan, parseSprintReadme } from '../parse.mjs';
import { resolveRepoPath } from '../repos.mjs';
import { isKanban, sprintDir } from '../project.mjs';
import { parseKeys } from '../keys.mjs';
import { sprintPrompt } from '../prompts.mjs';
import { issueLinks } from './issue-import.mjs';

const read = p => readFileSync(p, 'utf8');

/** The sprints of the workspace as parsed from its folders. `watched`: the plans watcher runs, so a parsed sprint stays valid until forget(). */
export function createSprints({ hq, root, watched, featureOn, tracker, promptContext, today, httpError }) {
  const cache = new Map();

  // The Kanban board is one folder; the routes still address it as sprint 1.
  const sprints = () => (isKanban() ? (existsSync(join(hq, 'board')) ? [1] : [])
    : (existsSync(hq) ? readdirSync(hq) : []).map(d => /^sprint-(\d+)$/.exec(d)?.[1]).filter(Boolean).map(Number).sort((a, b) => b - a));

  function loadSprint(n) {
    if (!watched()) return readSprint(n);
    if (!cache.has(n)) cache.set(n, readSprint(n));
    return cache.get(n);
  }

  function readSprint(n) {
    const dir = join(hq, sprintDir(n));
    const readme = existsSync(join(dir, 'README.md')) ? read(join(dir, 'README.md')) : '';
    const board = parseSprintReadme(readme);
    const links = issueLinks(hq), clarify = featureOn('clarify'), exclusions = featureOn('exclusions');
    const tickets = board.tickets.map(t => {
      const file = join(dir, t.planFile ?? `${t.key}.md`);
      const md = existsSync(file) ? read(file) : null;
      const plan = md ? parsePlan(md, { clarify }) : null;
      // Plan paths outside the root (e.g. from before the root moved) point at the same repo under the root.
      if (plan) plan.repos = plan.repos.map(r => ({ ...r, planPath: r.path, path: resolveRepoPath(r.path, root()) }));
      const resultFile = join(dir, `${t.key}-post-task.md`);
      const releaseFile = join(dir, `${t.key}-release.md`), testFile = join(dir, `${t.key}-test-plan.md`);
      return { ...t, issueUrl: links[t.key], md, criteria: md && exclusions ? parseCriteria(md) : [], planPath: relative(hq, file).replace(/\\/g, '/'), plan,
        resultPath: relative(hq, resultFile).replace(/\\/g, '/'), result: existsSync(resultFile) ? read(resultFile) : null,
        releasePath: relative(hq, releaseFile).replace(/\\/g, '/'), release: existsSync(releaseFile) ? read(releaseFile) : null,
        prPath: relative(hq, join(dir, `${t.key}-pr.md`)).replace(/\\/g, '/'),
        testPlanPath: relative(hq, testFile).replace(/\\/g, '/'), testPlan: existsSync(testFile) ? read(testFile) : null };
    });
    // A Kanban board has no sprint dates: windows such as usage and sessions roll over the last 14 days instead.
    const [start, end] = isKanban() ? [] : board.title.match(/\d{4}-\d{2}-\d{2}/g) ?? [];
    return { n, readme, title: board.title, tickets, start, end };
  }

  const sprintForKey = key => sprints().find(n => loadSprint(n).tickets.some(t => t.key === key));
  const ticketOf = key => { const n = sprintForKey(key), sprint = n && loadSprint(n); return sprint ? { sprint, t: sprint.tickets.find(t => t.key === key) } : null; };

  /** The sprint a day (YYYY-MM-DD) belongs to: the newest that had started by then; else the newest. A planned next sprint is not it. */
  function sprintOn(day) {
    const all = sprints().map(loadSprint);
    return all.find(s => s.start && s.start <= day) ?? all[0];
  }

  /** Next sprint after the newest sprint folder: number + 1, starting when it ends, same length (default 14 days). */
  function nextSprint() {
    const prev = sprints()[0];
    const title = prev ? loadSprint(prev).title : '';
    const [, a, z] = /(\d{4}-\d{2}-\d{2})\s*(?:→|->|–|-|to)\s*(\d{4}-\d{2}-\d{2})/.exec(title) ?? [];
    const day = d => d.toISOString().slice(0, 10);
    const start = z ? new Date(`${z}T00:00:00Z`) : new Date(`${today()}T00:00:00Z`);
    const days = a && z ? (Date.parse(z) - Date.parse(a)) / 864e5 : 14;
    return { prev: prev ?? null, n: (prev ?? 0) + 1, start: day(start), end: day(new Date(start.getTime() + days * 864e5)) };
  }

  /** Wizard form → { n, start, end, keys, notes } (validated) + the planning prompt. */
  function sprintPlan(q, guides) {
    const d = nextSprint();
    const date = v => (/^\d{4}-\d{2}-\d{2}$/.test(v ?? '') ? v : null);
    const n = q.num == null || q.num === '' ? d.n : Number(q.num);
    if (!Number.isInteger(n) || n < 1 || n > 9999) throw httpError(400, 'Sprint number must be a whole number.');
    const start = date(q.start) ?? d.start, end = date(q.end) ?? d.end;
    const keys = parseKeys(q.keys);
    const remoteSprints = tracker()?.capabilities?.sprints !== false;
    const trackerSprint = remoteSprints ? String(q.trackerSprint ?? '').trim().slice(0, 100) : '';
    const notes = String(q.notes ?? '').trim().slice(0, 2000);
    const prompt = sprintPrompt({ n, start, end, keys, notes, trackerSprint, remoteSprints, prev: d.prev }, { ...promptContext(), guides });
    return { n, start, end, keys, notes, trackerSprint, remoteSprints, prev: d.prev, exists: sprints().includes(n), prompt };
  }

  return { sprints, loadSprint, readSprint, sprintForKey, ticketOf, sprintOn, sprintPlan, forget: () => cache.clear() };
}
