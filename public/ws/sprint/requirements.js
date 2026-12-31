import { isOn } from '../../shell/features.js';
import { chip, esc, inlineMd, state } from './core.js';

const STATUS = { 'not met': ['danger', 'warn'], 'cannot tell': ['attn', 'help'], met: ['ok', 'check'] };
const STALE = { commit: 'There is another commit since this review, so these answers may be out of date. Review again.',
  plan: 'The goal or the acceptance criteria changed since this review, so these answers are out of date. Review again.' };
const placeText = (file, line) => `<span class="mono xs">${esc(file)}${line == null ? '' : `:${line}`}</span>`;

/** What an agent review says about each requirement of the ticket, for above its findings; '' for a review that was not asked. place(file, line) = the HTML of a place in the code. */
export function requirementsHtml(review, place = placeText) {
  const r = review?.requirements;
  if (!r || !isOn(state.ctx.settings, 'requirements')) return '';
  const where = x => (x.file ? place(x.file, x.line) : '');
  const none = r.error ? `HQ could not read the ticket (${esc(r.error)}), so the agent did not check the change against it.`
    : `${r.source === 'plan' ? 'The plan' : 'The ticket has no plan, and its description'} has no acceptance criteria, so there was nothing to check the change against.`;
  return `<section class="requirements"><h3 class="sec">What the ticket asks for</h3>
    ${!r.rows.length ? `<p class="hint">${none}</p>` : `${r.stale ? `<p class="hint attn-text">${STALE[r.stale]}</p>` : ''}
    <div class="k-table-box"><table class="k-table"><thead><tr><th>Answer</th><th>Requirement</th><th>Why</th></tr></thead><tbody>${r.rows.map(x =>
      `<tr><td>${chip(x.status, ...STATUS[x.status])}</td><td>${inlineMd(x.text)}</td><td>${esc(x.reason)} ${where(x)}</td></tr>`).join('')}</tbody></table></div>
    ${r.notAsked.length ? `<h3 class="sec">Not asked for</h3><ul class="flist">${r.notAsked.map(x => `<li>${esc(x.change)} ${where(x)}</li>`).join('')}</ul>` : ''}
    <p class="hint muted">An agent answered this from reading the code. No test ran, and the verdicts under Acceptance evidence stay as they are.</p>`}</section>`;
}
