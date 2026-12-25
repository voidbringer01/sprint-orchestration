import { state, esc, post, dialog, kn } from '../core.js';
import { fld, hint, fail } from './shared.js';

export const pendingReplies = new Set();

export async function openReply(r) {
  try {
    const d = await state.ctx.api(`/api/prs/changes?repo=${encodeURIComponent(r.folder)}&id=${r.pr}&fresh=1&sprint=${state.n}`);
    const threads = [...d.general, ...d.files.flatMap(f => f.threads)];
    if (!threads.some(x => x.id === r.comment)) throw new Error('That thread is no longer open.');
    if (!document.querySelector('#k-dialog[open]')) replyDialog({ name: d.name, repo: r.folder, id: r.pr, threads }, r.comment, r.reply);
  } catch (e) { fail(e); }
}

export async function offerReply(ev) {
  if (!pendingReplies.delete(ev.runId)) return;
  try {
    const { runs } = await state.ctx.api(`/api/runs?key=${kn(ev.key)}&sprint=${state.n}`);
    const r = runs.find(x => x.id === ev.runId);
    if (r?.ok && r.changed?.length) await openReply(r);
  } catch (e) { fail(e); }
}
export function replyDialog({ name, repo, id, threads }, comment, text = '') {
  const t = threads.find(x => x.id === comment);
  dialog({
    title: `Reply · ${repo} #${id}`, confirm: 'Post reply',
    body: `${t.path ? `<p class="muted mono xs">${esc(t.path)}${t.line ? `:${t.line}` : ''}</p>` : ''}
      <div class="quote" style="max-height:200px">${t.comments.map(c => `<b>${esc(c.author)}</b>\n${esc(c.text)}`).join('\n\n')}</div>
      ${fld(`Reply <span class="muted">(${esc(name)} reads it as Markdown)</span>`, `<textarea name="text" rows="6" required maxlength="20000">${esc(text)}</textarea>`)}
      ${hint(`Posted on ${esc(name)} as you, for everyone who can see the pull request. HQ cannot change or delete it afterwards.`)}`,
    run: async f => {
      await post('/api/prs/reply', { repo, id, comment, text: f.get('text') });
      return `Reply posted on ${repo} #${id}`;
    },
  });
}
