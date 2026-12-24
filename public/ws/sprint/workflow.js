// The ticket's workflow on its page: every step in a row, where the ticket stands, and what can be done at the picked step.
import { asks, pipelineRow } from './pipeline.js';
import { esc, btn, chip, icon, ago, tHref } from './core.js';

const WORD = { done: 'done', passed: 'passed', skipped: 'skipped', current: 'next', todo: 'to do' };
const TONE = { done: 'ok', passed: '', skipped: '', current: 'olive', todo: '' };
const picked = new Map(), doneBefore = new Map();

/** Shows another step than the current one; null goes back to it. */
export const pickStep = (key, id) => picked.set(key, id);

// A step that later ones passed can still be wrong, e.g. a failing test case once the PR is open.
const flagged = s => s.state === 'passed' && !!s.attention;
const word = s => (flagged(s) ? 'needs a look' : WORD[s.state]);

function action(a, key, step, lead) {
  const tone = a.primary && lead ? 'amber' : '';
  if (a.session) return btn(a.label, { act: 'session', ic: 'bot', tone, sm: true, attrs: `data-preset="${esc(a.session)}"` });
  if (a.tab) return `<a class="k-btn sm" href="${tHref(key, a.tab)}">${esc(a.label)}</a>`;
  if (a.act) return btn(a.label, { act: a.act, ic: 'pencil', tone, sm: true,
    attrs: Object.entries(a.data).filter(([k]) => /^[a-z][a-z-]*$/.test(k)).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ') });
  if (a.run) return btn(a.label, { act: 'wf-run', ic: 'check', tone, sm: true, attrs: `data-step="${esc(step.id)}" data-action="${a.index}"` });
  return '';
}

function marks(s) {
  const mark = (label, state, ic) => `<button type="button" class="k-btn sm icon" data-act="wf-mark" data-step="${esc(s.id)}" data-state="${state}" aria-label="${label}" title="${label}">${icon(ic, 'sm')}</button>`;
  if (s.marked) return mark(s.marked === 'done' ? 'Undo done' : 'Undo skip', '', 'history');
  return s.state === 'done' ? '' : mark('Mark done', 'done', 'check') + mark('Skip', 'skipped', 'minus');
}

/** The step the ticket stands at, and the one the page shows: a step the user picked, else the current one. */
export function stepsOf(t) {
  const { steps, current } = t.workflow, now = steps.find(s => s.id === current), chosen = steps.find(s => s.id === picked.get(t.key));
  return { now, chosen, shown: chosen ?? now ?? steps.at(-1) };
}

/** Marks a step that was finished since the last paint, once. */
function freshness(t) {
  const done = new Set(t.workflow.steps.filter(s => s.state === 'done').map(s => s.id)), before = doneBefore.get(t.key) ?? done;
  doneBefore.set(t.key, done);
  return s => (done.has(s.id) && !before.has(s.id) ? ' fresh' : '');
}

const pipelineAsk = t => asks(t.pipeline).slice(0, 1).map(x => btn(`Pipeline: ${x.label}`, { act: 'pl-ask', tone: 'amber', sm: true, attrs: `data-step="${esc(x.id)}" data-run=""` })).join('');

function warnings(w, step) {
  const look = w.steps.filter(s => flagged(s) && s !== step).length;
  return `${w.broken ? chip(w.broken, 'attn', 'warn') : ''}${w.blocked ? chip('blocked', 'danger', 'warn') : ''}${step?.attention ? chip(step.attention, 'attn', 'warn') : ''}${
    look ? chip(`${look} earlier step${look > 1 ? 's need' : ' needs'} a look`, 'attn', 'warn') : ''}`;
}

/** The workflow in one line, on every ticket view but Next step: where the ticket stands, the way back, the main action. */
export function workflowLine(t, key) {
  const w = t.workflow;
  if (!w) return '';
  const { now } = stepsOf(t), fresh = freshness(t), main = now?.actions.filter(a => a.primary) ?? [];
  return `<section class="wf" id="wf" aria-label="Workflow"><div class="wf-next">
    <a href="${tHref(key)}"><span class="wf-bar" aria-hidden="true">${w.steps.map(s => `<i class="${s.state}${s.attention && s.state !== 'done' ? ' attn' : ''}${fresh(s)}"></i>`).join('')}</span><b>${
      now ? `${w.steps.indexOf(now) + 1}/${w.steps.length} ${esc(now.label)}` : 'Every step is done'}</b></a>
    ${warnings(w, now)}<span class="spacer"></span>${pipelineAsk(t)}
    ${(main.length ? main : now?.actions.slice(0, 1) ?? []).map(a => action(a, key, now, true)).join('')}</div></section>`;
}

/** The workflow on the Next step view: every step in a row, and the shown one with what can be done at it. */
export function workflowCard(t, key) {
  const w = t.workflow;
  if (!w) return '';
  const { now, chosen, shown } = stepsOf(t), fresh = freshness(t);
  const node = (s, i) => `<li class="wf-step ${s.state}${s.attention ? ' attn' : ''}${fresh(s)}">
    <button type="button" data-act="wf-pick" data-step="${esc(s.id)}" aria-pressed="${s === shown}"${s === now ? ' aria-current="step"' : ''} title="${esc(s.attention ?? s.hint)}">
      <span class="wf-dot" aria-hidden="true">${flagged(s) ? icon('warn') : ['done', 'passed'].includes(s.state) ? icon('check') : s.state === 'skipped' ? '–' : i + 1}</span>
      <span class="wf-label">${esc(s.label)}</span><span class="wf-word">${word(s)}</span></button>
    ${s.loop ? `<span class="wf-loop${s.attention && s.state === 'current' ? ' on' : ''}">${icon('history')}${esc(s.loop)}</span>` : ''}</li>`;
  const where = `<div class="muted small">Step ${w.steps.indexOf(shown) + 1} of ${w.steps.length} · ${word(shown)}${shown === now && w.since ? ` · since ${ago(w.since)}` : ''}${shown.marked ? ' · marked by you' : ''}</div>`;
  const title = `<h2>${now || chosen ? esc(shown.label) : 'Every step is done'}</h2>`, chips = `<div class="chips">${warnings(w, shown)}</div>`;
  const actions = `<div class="t-actions">${shown.actions.map(a => action(a, key, shown, shown === now)).join('')}${pipelineAsk(t)}</div>`, manage = `<div class="wf-marks">${marks(shown)}</div>`;
  const body = shown.state === 'done'
    ? `<div class="wf-done"><span class="wf-dot" aria-hidden="true">${icon('check')}</span><div class="grow">${title}${where}</div>${chips}${actions}${manage}</div>`
    : `<div class="wf-head"><div>${where}${title}</div>${manage}</div>${chips}<p class="muted">${esc(shown.reason || shown.hint)}</p>${actions}`;
  return `<section class="wf" id="wf" aria-label="Workflow">
    <ol class="wf-steps">${w.steps.map(node).join('')}</ol>
    <div class="k-card wf-now">${body}${pipelineRow(t.pipeline)}</div></section>`;
}
