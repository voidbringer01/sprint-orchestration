import { btn, chip, esc, inlineMd } from './core.js';

const CHECK = { violated: chip('violated', 'danger', 'warn'), clear: chip('not found', 'ok', 'check') };

const exclusion = (x, c, i) => `<div class="exclusion">${x.check ? CHECK[x.check.result] : chip('not checked', 'attn', 'help')}
  <div class="small"><b>Must exclude:</b> ${inlineMd(x.text)}</div>
  ${x.check ? `<div class="small">${inlineMd(x.check.text)}<div class="muted">Recorded ${esc(x.check.source ?? 'in the plan, no name given')} · ${esc(x.check.date)}</div></div>` : ''}
  ${btn(x.check ? 'Check again' : 'Record check', { act: 'exclusion-check', sm: true, attrs: `data-criterion="${c}" data-exclusion="${i}"` })}</div>`;

/** A criterion with an amount and nothing excluded yet: the author is asked for a wrong result that meets it. Not once the ticket is done. */
export const asksWrongResult = (c, done) => c.numeric && !c.exclusions.length && !done;

/** The acceptance criteria in the Plan tab, each with what it must exclude and what checking that found; nothing for a plan without criteria. */
export const criteriaCard = (criteria, done, boundary) => (criteria?.length ? `<section class="k-card"><div class="k-card-head"><h2>Acceptance criteria</h2><span class="k-meta">${criteria.length}</span></div>
  ${criteria.map((c, i) => `<div class="aside-q"><div class="small">${c.text ? inlineMd(c.text) : '<span class="muted">No criterion above these lines in the plan</span>'}</div>
    ${c.exclusions.map((x, n) => exclusion(x, i, n)).join('')}
    ${asksWrongResult(c, done) ? '<div class="muted small">A wrong result can have the right amount. Which one would still meet this?</div>' : ''}
    ${btn(asksWrongResult(c, done) ? 'Name a wrong result' : 'Add must exclude', { act: 'exclusion-add', sm: true, attrs: `data-criterion="${i}"` })}
    ${boundary && c.text ? btn('Boundary cases', { act: 'boundary', sm: true, attrs: `data-criterion="${i}"` }) : ''}</div>`).join('')}</section>` : '');
