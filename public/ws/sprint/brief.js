import { btn, chip, inlineMd } from './core.js';

const side = (name, text) => `<div class="small"><b>${name}:</b> ${text ? inlineMd(text) : '<span class="muted">nothing</span>'}</div>`;

export const briefChange = c => `${chip(c.label)}${side('Before', c.was)}${side('Now in the brief', c.now)}
  ${c.was && ['add', 'hand'].includes(c.how) ? `<div class="muted small">${c.now ? 'HQ cannot replace the earlier text: the plan has other words there, or has it more than once. Compare both with the plan.'
    : 'HQ cannot remove the earlier text: the plan has other words there, has it more than once, or has lines under it. Edit the plan if it should go.'}</div>` : ''}`;

/** What changed in the Product brief since this ticket was built from it; nothing when it did not. */
export const briefCard = changes => (changes.length ? `<section class="k-card"><div class="k-card-head"><h2>The Product brief changed after this plan was made</h2><span class="k-meta">${changes.length}</span></div>
  ${changes.map(c => `<div class="aside-q">${briefChange(c)}<div class="k-row">
    ${c.how === 'hand' ? '' : btn(c.how === 'add' && c.was ? 'Add to the plan' : 'Accept into the plan', { act: 'brief-accept', sm: true, attrs: `data-id="${c.id}"` })}
    ${btn('Keep the plan', { act: 'brief-dismiss', sm: true, attrs: `data-id="${c.id}"` })}</div></div>`).join('')}</section>` : '');
