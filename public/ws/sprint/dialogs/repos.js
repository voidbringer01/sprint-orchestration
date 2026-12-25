import { esc, get, post, dialog, toast, rerender, kn } from '../core.js';
import { hint, fail } from './shared.js';

export async function worktreeDialog(key, idx) {
  let w;
  try { w = await get(`/api/worktree?key=${key}&repo=${idx}`); } catch (e) { return fail(e); }
  dialog({
    title: `Create worktree · ${w.repo}`, confirm: 'Create worktree',
    body: `<p>Runs, in that repo (local only — nothing is pushed):</p><pre class="cmd mono">${esc(w.command)}</pre>
      ${hint("New branches start from the repo's origin base branch as of the last fetch.")}`,
    run: async () => { const r = await post('/api/worktree', { key, repo: idx }); return `Worktree ready: ${r.path}`; },
  });
}

export async function cleanupDialog(t, idx) {
  const key = kn(t.key);
  let items;
  try { ({ items } = await get(`/api/cleanup?key=${key}`)); } catch (e) { return fail(e); }
  items = items.filter(i => (idx == null ? i.ok || i.reason !== 'not merged yet' : i.idx === idx));
  const ok = items.filter(i => i.ok), skipped = items.filter(i => !i.ok);
  if (!items.length) { toast('Nothing to clean up'); return; }
  dialog({
    title: `Clean up merged worktrees · ${t.key}`, confirm: ok.length ? `Remove ${ok.length} worktree${ok.length > 1 ? 's' : ''}` : 'Close',
    body: `${ok.length ? `<p>Runs, per repo (local only; origin and its branches stay):</p>
      <pre class="cmd mono" style="max-height:240px;overflow:auto">${esc(ok.flatMap(i => i.commands).join('\n'))}</pre>
      ${ok.some(i => i.reviewed) ? hint(`Also deletes your read marks, notes and the kept version in Changes: ${ok.filter(i => i.reviewed).map(i => esc(i.repo)).join(', ')}.`) : ''}
      ${ok.some(i => i.keepBranch) ? hint(ok.filter(i => i.keepBranch).map(i => `${esc(i.repo)}: ${esc(i.keepBranch)}`).join('<br>')) : ''}
      ${hint('A local branch is deleted only when it is identical to its origin copy, so it can always be checked out again. <code>git worktree remove</code> itself refuses a worktree with uncommitted files.')}` : ''}
      ${skipped.length ? `<p><b>Not cleaned up</b></p><ul class="flist">${skipped.map(i => `<li>${esc(i.repo)} — ${esc(i.reason)}</li>`).join('')}</ul>` : ''}`,
    run: async () => {
      if (!ok.length) return true;
      const { results } = await post('/api/cleanup', { key, repos: ok.map(i => i.idx) });
      const done = results.filter(r => r.ok), failed = results.filter(r => !r.ok);
      if (failed.length) {
        rerender();
        throw new Error(`Removed ${done.length}; failed: ${failed.map(f => `${f.repo} (${f.error})`).join('; ')}`);
      }
      return `Removed ${done.length} worktree${done.length > 1 ? 's' : ''}`;
    },
  });
}

export function jenkinsRunDialog(t, idx, kind) {
  const r = t.repos[idx];
  const job = r?.jobs?.[kind];
  if (!job) return fail(new Error(`No ${kind} job for ${r?.name ?? 'this repo'}: Settings → Builds.`));
  const base = String(r.state.baseRef ?? '').replace(/^origin\//, '');
  const word = kind === 'artifact' ? 'Build artifact' : 'Deploy';
  dialog({
    title: `${word} · ${r.name}`, confirm: `Start ${kind} job`,
    body: `<p>Starts <a href="${esc(job)}" target="_blank" rel="noopener">${esc(job)}</a> for <code>${esc(base || 'the base branch')}</code>${kind === 'artifact' && r.jobs.ciBuildsArtifact ? ' (the CI job builds the artifact)' : ''}, with the parameters set in Settings.</p>
      ${hint('Everything merged into the base branch so far goes in, other tickets\' merges too.')}`,
    run: async () => {
      const res = await post('/api/jenkins/run', { key: kn(t.key), repo: idx, kind });
      return `${word} started for ${res.repo} (${res.branch})`;
    },
  });
}
