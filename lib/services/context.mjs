// The context file per ticket (lib/context.mjs): small readers that return plain data, and write(), which puts what they
// found into context/<KEY>.md for an agent session. A part that cannot be read says so in the file and fails nothing.
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isLocalKey } from '../project.mjs';
import { checkSource } from './issue-import.mjs';
import { sections } from '../parse.mjs';
import { contextFile, renderContext } from '../context.mjs';

export function createContext({ hq, tracker, trackerConfigured, codeHost, prCommentsOf, ciDetail, ci, reviewNotes = () => null }) {
  async function ticket(t) {
    if (isLocalKey(t.key) || !trackerConfigured()) return { configured: false };
    const tr = tracker();
    checkSource(tr, t);
    const { key, summary, status, description } = await tr.issue(t.key);
    return { key, summary, status, description, url: tr.browseUrl(t.key) };
  }

  function plan(t) {
    if (!t.md) return null;
    const goal = Object.entries(sections(t.md)).find(([k]) => k.startsWith('goal'))?.[1] ?? '';
    return { path: t.planPath, title: t.plan?.title ?? '', status: t.plan?.status ?? '', branch: t.plan?.branch ?? null, goal };
  }

  const questions = t => (t.plan?.questions ?? []).filter(q => q.open).map(({ text, who }) => ({ text, who }));

  const prComments = async repos => (codeHost().configured() ? prCommentsOf(repos) : { configured: false });

  async function buildLog(repos) {
    if (!ci().configured()) return { configured: false };
    const all = await Promise.all(repos.map(async r => {
      const { last, failure } = await ciDetail(r);
      if (last?.error) return { repo: r.name, error: last.error };
      return last?.url && ci().isFailed(last.state) ? { repo: r.name, number: last.number, url: last.url, failure } : null;
    }));
    return all.filter(Boolean);
  }

  /** reviewOf: the name of the repo whose review notes the session gets. */
  async function write(t, repos, pages, reviewOf = null) {
    const read = fn => Promise.resolve().then(fn).catch(e => ({ error: e.message }));
    const [tk, pl, qs, prs, builds, notes] = await Promise.all([read(() => ticket(t)), read(() => plan(t)), read(() => questions(t)),
      read(() => prComments(repos)), read(() => buildLog(repos)), read(() => reviewOf && reviewNotes(t.key, reviewOf))]);
    const { markdown, cut } = renderContext({ key: t.key, title: t.plan?.title || t.title, at: new Date().toISOString(),
      ticket: tk, plan: pl, questions: qs, prs, builds, pages, notes });
    const file = contextFile(t.key), path = join(hq, file);
    // Windows refuses the rename while another program holds the file open; the session starts without a fresh copy then.
    try {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path + '.tmp', markdown);
      renameSync(path + '.tmp', path);
    } catch (e) {
      rmSync(path + '.tmp', { force: true });
      return { file, cut, error: e.message };
    }
    return { file, cut, ...notes && { notes } };
  }

  return { ticket, plan, questions, prComments, buildLog, reviewNotes: t => reviewNotes(t.key), write };
}
