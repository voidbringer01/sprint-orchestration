import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DECISIONS_DIR, LEARNED_HEADING, LIMITS, addDecision, addLearned, newLearned, parseDecisions } from '../decisions.mjs';

export function createDecisions({ hq, ticketRepos, httpError, today }) {
  const read = p => (existsSync(p) ? readFileSync(p, 'utf8') : '');
  const claudeMd = () => join(hq, 'CLAUDE.md');

  async function list(t) {
    const repos = await ticketRepos(t);
    return repos.flatMap(r => {
      const worktree = r.state.worktree && existsSync(r.state.worktree) ? r.state.worktree : null;
      const file = join(worktree ?? r.path, DECISIONS_DIR, `${t.key}.md`);
      const entries = parseDecisions(read(file));
      return worktree || entries.length ? [{ repo: r.name, file, writable: !!worktree, entries }] : [];
    });
  }

  async function add(t, b) {
    const repo = (await list(t)).find(r => r.repo === b.repo && r.writable);
    if (!repo) throw httpError(400, `${b.repo || 'The repo'} has no worktree for ${t.key}. Create the ticket's worktree first.`);
    const learned = !!b.learned;
    const fields = { decision: String(b.decision ?? '').trim(), why: String(b.why ?? ''), alternatives: String(b.alternatives ?? '') };
    if (!fields.decision) throw httpError(400, learned ? 'Write what was learned.' : 'Write the decision.');
    const long = Object.keys(LIMITS).find(k => fields[k].length > LIMITS[k]);
    if (long) throw httpError(400, `${long} is too long (${LIMITS[long]} characters max).`);
    mkdirSync(dirname(repo.file), { recursive: true });
    writeFileSync(repo.file, addDecision(read(repo.file), t.key, { ...fields, learned, date: today() }));
    return { file: repo.file };
  }

  async function learned(sprint) {
    const notes = [];
    for (const t of sprint.tickets) for (const r of await list(t)) {
      for (const e of r.entries) if (e.learned) notes.push({ key: t.key, repo: r.repo, text: e.decision });
    }
    const md = read(claudeMd());
    const fresh = new Set(newLearned(md, notes.map(n => n.text)));
    return {
      path: claudeMd(), heading: !md.split(/\r?\n/).some(l => l.trim() === LEARNED_HEADING),
      notes: notes.filter(n => fresh.delete(n.text)),
    };
  }

  async function applyLearned(sprint, texts) {
    const offered = new Set((await learned(sprint)).notes.map(n => n.text));
    const chosen = (Array.isArray(texts) ? texts : []).map(String).filter(x => offered.has(x));
    if (!chosen.length) throw httpError(400, 'No new learned note to add.');
    writeFileSync(claudeMd(), addLearned(read(claudeMd()), chosen));
    return { path: claudeMd(), added: chosen.length };
  }

  return { list, add, learned, applyLearned };
}
