import { esc, chip, btn, dialog, post, kn, icon } from './core.js';

const fld = (label, control) => `<label class="k-field"><span>${label}</span>${control}</label>`;
const hint = html => `<p class="hint muted">${html}</p>`;

/** The first draft of a reply: the release, where the request came from and the check-in, if one is scheduled. */
export function replyText(t, requester, source) {
  const c = t.measure?.checkin, ask = c && !c.answer ? `\n\nI will check back on ${c.due} to ask: ${c.question}` : '';
  return `Hi ${requester || '[name]'},

you asked for this${source ? ` in ${source}` : ''}. It is released now: ${t.title} (${t.key}).

How to use it:

If it does not work the way you need, reply to this message.${ask}

Thanks for raising it.`;
}

/** Drafted replies to the people who asked for the ticket, below the plan and in the Next step view once the ticket is done; nothing when the feature is off. */
export function replyCard(r) {
  if (r === undefined) return '';
  const head = '<div class="k-card-head"><h2>Reply to the requester</h2></div>';
  if (r.error) return `<section class="k-card">${head}<p class="small">${chip('unreadable', 'attn', 'warn')} ${esc(r.error)}</p></section>`;
  if (!r.released && !r.drafts.length) return '';
  return `<section class="k-card">${head}
    ${r.released ? hint('Released. Draft a reply to the person who asked for it: one reply per person. HQ never sends it; copy it into your own mail or chat.') : ''}
    ${r.drafts.map((d, i) => `<div class="aside-q"><div class="small"><b>${esc(d.requester)}</b> · ${esc(d.source)}</div>
      <div class="small muted">Saved ${esc(d.saved)}${d.release ? ` for ${esc(d.release)}` : ''}</div>
      <div class="k-row"><button type="button" class="k-btn sm" data-copy="${esc(d.text)}">${icon('copy', 'sm')}<span>Copy</span></button>
        ${r.released ? btn('Edit', { act: 'reply', sm: true, attrs: `data-draft="${i}"` }) : ''}</div></div>`).join('')}
    ${r.released ? `<div class="k-row">${btn('Draft a reply', { act: 'reply', sm: true, tone: r.drafts.length ? '' : 'primary' })}</div>` : ''}</section>`;
}

export function replyDialog(t, i) {
  const d = t.replies.drafts[i];
  const form = dialog({
    title: `Reply to the requester · ${t.key}`, confirm: 'Save the draft',
    body: `<div class="dgrid two">${fld('Who asked for it', `<input name="requester" required maxlength="120" value="${esc(d?.requester ?? '')}" ${d ? 'readonly' : ''} placeholder="e.g. Mira from the warehouse">`)}
        ${fld('Where the request came from', `<input name="source" required maxlength="500" value="${esc(d?.source ?? t.issueUrl ?? t.plan?.link ?? '')}" placeholder="e.g. the tracker ticket or a link to the message">`)}</div>
      ${fld('Reply', `<textarea name="text" required rows="12" maxlength="5000">${esc(d?.text ?? replyText(t, '', t.issueUrl ?? t.plan?.link ?? ''))}</textarea>`)}
      ${hint('One person per reply: write a separate one for each requester, without the details of anyone else.')}
      ${hint(`Writes <code>${esc(t.replies.path)}</code> in the workspace folder. Nothing is sent: copy the reply into your own mail or chat.`)}`,
    run: async f => {
      await post('/api/ticket/reply', { key: kn(t.key), requester: f.get('requester'), source: f.get('source'), text: f.get('text') });
      return 'Reply draft saved';
    },
  });
  if (d) return;
  const text = form.elements.text;
  let last = text.value;
  form.addEventListener('input', e => {
    if (e.target !== text && text.value === last) text.value = last = replyText(t, form.elements.requester.value.trim(), form.elements.source.value.trim());
  });
}
