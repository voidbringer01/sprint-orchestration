import { state, esc, post, dialog, kn } from '../core.js';
import { fld, fail } from './shared.js';

const releaseComment = t => {
  const block = /RELEASE INFO:[^\n]*\n(?:[ \t]*-[^\n]*\n?)+/.exec(t.release ?? '')?.[0].trim();
  return block ? `\`\`\`text\n${block}\n\`\`\`` : '';
};
const testsComment = t => {
  const plan = t.testPlan ?? '';
  const n = mark => (plan.match(new RegExp(`\\|\\s*${mark}\\s*\\|`, 'gu')) ?? []).length;
  const cases = /^## Test cases\s*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(plan)?.[1].trim() ?? '';
  return [`**Test results (HQ)** · ✅ ${n('✅')} passed · ❌ ${n('❌')} failed · ⏳ ${n('⏳')} not run yet`, cases && `\`\`\`text\n${cases}\n\`\`\``,
    `Full plan and results log: ${t.testPlanPath} in the sprint HQ.`].filter(Boolean).join('\n\n');
};

export function trackerPostDialog(t, kind) {
  const g = state.current.tracker;
  if (!g?.writable) return fail(new Error('Reopen the ticket to check tracker access.'));
  const text = kind === 'comment' ? '' : kind === 'release' ? releaseComment(t) : testsComment(t);
  const target = g.target ?? t.key;
  const posted = g?.posted?.[kind];
  dialog({
    title: kind === 'comment' ? `Comment on ${target}` : `Post ${kind === 'release' ? 'RELEASE INFO' : 'test results'} to ${target}`, confirm: 'Post comment',
    body: `${posted ? `<p class="hint attn-text">A ${kind === 'release' ? 'RELEASE INFO' : 'test results'} comment is already on the ticket (${esc(new Date(posted).toLocaleString('en-GB'))}). Posting adds another one.</p>` : ''}
      ${fld('Comment <span class="muted">(Markdown; edit before posting)</span>', `<textarea name="text" rows="14" required maxlength="20000">${esc(text)}</textarea>`)}
      <p class="hint">Posted as you, with your ${esc(g?.name ?? 'tracker')} token, as one comment on <a href="${esc(g?.url ?? '#')}" target="_blank" rel="noopener">${esc(target)}</a>. Never put a secret value in it.</p>`,
    run: async f => {
      await post('/api/tracker/comment', { key: kn(t.key), targetUrl: g.url, text: f.get('text') });
      return `Comment posted on ${t.key}`;
    },
  });
}

export function trackerStatusDialog(t) {
  const g = state.current.tracker;
  if (!g?.choices?.length) return fail(new Error(g?.error ?? `No status change is offered for ${t.key} right now.`));
  dialog({
    title: `${g.name} status of ${g.target ?? t.key}`, confirm: g.target ? g.choices[0].action : 'Set status',
    body: `${fld('Move to', `<select name="to">${g.choices.map(s => `<option value="${esc(s.id)}">${esc(s.name)}${s.action && s.action !== s.name ? ` (${esc(s.action)})` : ''}</option>`).join('')}</select>`)}
      <p class="hint">Now: <b>${esc(g.status)}</b>. Only the transitions ${esc(g.name)}'s workflow offers are listed. The HQ plan status stays as it is (Set status changes that).</p>`,
    run: async f => {
      const r = await post('/api/tracker/transition', { key: kn(t.key), targetUrl: g.url, toStatusId: f.get('to') });
      return `${t.key} is now ${r.status} in ${g.name}`;
    },
  });
}
