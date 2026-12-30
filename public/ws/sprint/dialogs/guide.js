import { state, btn, chip, dialog, esc, get, md, post, rerender, toast } from '../core.js';
import { fail, fld, hint } from './shared.js';
import { runDialog, stopRunDialog } from './runs.js';

const ask = (g, shorter) => runDialog({ key: `guide-${g.folder}` }, { kind: 'guide', repo: g.folder, ...(shorter && { shorter: 1 }) });
const why = g => (g.why.length ? `<p class="chips">${g.why.map(w => chip(w, 'attn', 'warn')).join('')}</p>` : '')
  + (g.often ? hint(`Replaced ${g.often} times in 90 days. A shorter guide leaves out what keeps changing.`) : '');

/** The guide of a repo in the state it is in: none yet, an agent at work, an answer to read, or the guide itself. */
export async function guideDialog(folder) {
  let g;
  try { g = await get(`/api/repos/guide?folder=${encodeURIComponent(folder)}`); } catch (e) { return fail(e); }
  if (g.running) return stopRunDialog(g.run);
  if (g.answer) return answerDialog(g);
  if (!g.exists) return ask(g);
  const form = dialog({
    title: `Guide of ${folder}`, confirm: g.often ? 'Write a shorter one…' : 'Replace…', cancel: 'Close',
    body: `${why(g)}${g.run?.error ? hint(`The last run failed: ${esc(g.run.error.split('\n')[0])}`) : ''}
      <div class="quote md" style="max-height:55vh" tabindex="0">${md(g.text)}</div>
      ${hint(`<code>${esc(g.file)}</code>${g.commit ? ` · checked on ${esc(g.date)} at <code>${esc(g.commit.slice(0, 7))}</code>` : ' · not written by HQ'}. Planning sessions hear about it only while nothing speaks against it. The next dialog shows what an agent is asked before it starts.`)}
      <p>${g.often ? btn('Replace without shortening…', { sm: true, attrs: 'id="guide-replace"' }) : ''} ${btn('Delete…', { sm: true, attrs: 'id="guide-delete"' })}</p>`,
    run: () => { setTimeout(() => ask(g, g.often), 0); },
  });
  const then = open => () => { form.querySelector('[value=cancel]').click(); open(); };
  form.querySelector('#guide-delete').onclick = then(() => deleteDialog(g));
  if (g.often) form.querySelector('#guide-replace').onclick = then(() => ask(g));
}

function answerDialog(g) {
  const { answer } = g, at = `<code>${esc(answer.commit.slice(0, 7))}</code>`;
  const now = open => `<details${open ? ' open' : ''}><summary>The guide now</summary><div class="quote md" style="max-height:40vh" tabindex="0">${md(g.text)}</div></details>`;
  const form = dialog({
    title: `Guide of ${g.folder}`, confirm: answer.right ? 'Keep the guide' : 'Save guide', cancel: 'Close',
    body: (answer.right ? `<p>The agent read the code at ${at} and found the guide still right.</p>${why(g)}${now(true)}`
      : `${g.exists ? `<p>${answer.wrong ? `What was wrong: ${esc(answer.wrong)}` : 'The agent did not say what was wrong.'}</p>${now(false)}` : ''}
        ${fld('New guide <span class="muted">(Markdown)</span>', `<textarea name="text" rows="18" required maxlength="20000">${esc(answer.text)}</textarea>`)}
        ${answer.unknown.length ? `<p class="hint attn-text">Not in the repo at ${at}: ${answer.unknown.map(p => `<code>${esc(p)}</code>`).join(', ')}. Check these before you save.</p>` : ''}`)
      + hint(`Writes <code>${esc(g.file)}</code> in the HQ folder. Nothing changes in the repo.`)
      + btn('Discard the answer', { sm: true, attrs: 'id="guide-discard"' }),
    run: async f => {
      await post('/api/repos/guide', { folder: g.folder, run: answer.id, text: f.get('text') });
      return answer.right ? `Guide of ${g.folder} confirmed` : `Saved to ${g.file}`;
    },
  });
  form.querySelector('#guide-discard').onclick = async e => {
    e.currentTarget.disabled = true;
    try {
      await post('/api/repos/guide/discard', { folder: g.folder, run: answer.id });
      form.querySelector('[value=cancel]').click();
      toast('Answer discarded');
    } catch (err) { fail(err); }
    state.ctx.emit('sprint-changed');
    rerender();
  };
}

function deleteDialog(g) {
  dialog({
    title: `Delete the guide of ${g.folder}?`, confirm: 'Delete guide', danger: true,
    body: `<p>Deletes <code>${esc(g.file)}</code> and the worktree the agent reads in, <code>${esc(g.worktree)}</code>.</p>${hint('Nothing changes in the repo.')}`,
    run: async () => {
      const { left } = await post('/api/repos/guide/delete', { folder: g.folder, expect: g.md });
      return left ? `Guide deleted. Git kept the worktree ${left}: it has changes or is in use` : 'Guide deleted';
    },
  });
}
