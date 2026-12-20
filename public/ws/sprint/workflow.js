// The ticket's workflow on its page: every step in a row, where the ticket stands, and what can be done at the picked step.
import { pipelineRow } from './pipeline.js';
import { esc, btn, chip, icon, ago, tHref } from './core.js';

const WORD = { done: 'done', passed: 'passed', skipped: 'skipped', current: 'next', todo: 'to do' };
const TONE = { done: 'ok', passed: '', skipped: '', current: 'olive', todo: '' };
const picked = new Map();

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
  const mark = (label, state, ic) => btn(label, { act: 'wf-mark', ic, sm: true, attrs: `data-step="${esc(s.id)}" data-state="${state}"` });
  if (s.marked) return mark(s.marked === 'done' ? 'Undo done' : 'Undo skip', '', 'history');
  return s.state === 'done' ? '' : mark('Mark done', 'done', 'check') + mark('Skip', 'skipped');
}

export function workflowCard(t, key) {
  const w = t.workflow;
  if (!w) return '';
  const now = w.steps.find(s => s.id === w.current);
  const sel = w.steps.find(s => s.id === picked.get(t.key)) ?? now ?? w.steps.at(-1);
  const node = (s, i) => `<li class="wf-step ${s.state}${s.attention ? ' attn' : ''}">
    <button type="button" data-act="wf-pick" data-step="${esc(s.id)}" aria-pressed="${s === sel}"${s === now ? ' aria-current="step"' : ''} title="${esc(s.attention ?? s.hint)}">
      <span class="wf-dot" aria-hidden="true">${flagged(s) ? icon('warn') : ['done', 'passed'].includes(s.state) ? icon('check') : s.state === 'skipped' ? '–' : i + 1}</span>
      <span class="wf-label">${esc(s.label)}</span><span class="wf-word">${word(s)}</span></button>
    ${s.loop ? `<span class="wf-loop${s.attention && s.state === 'current' ? ' on' : ''}">${icon('history')}${esc(s.loop)}</span>` : ''}</li>`;
  return `<section class="k-card wf" id="wf" aria-label="Workflow">
    <div class="k-card-head"><h2>Workflow</h2><span class="k-meta">${now ? `next: <b>${esc(now.label)}</b>${w.since ? ` · since ${ago(w.since)}` : ''}` : 'every step is done'}
      ${w.blocked ? chip('blocked', 'danger', 'warn') : ''}</span></div>
    <ol class="wf-steps">${w.steps.map(node).join('')}</ol>
    <div class="wf-panel">
      <div class="grow"><b>${esc(sel.label)}</b> ${chip(word(sel), flagged(sel) ? 'attn' : TONE[sel.state])}${sel.attention ? ` ${chip(sel.attention, 'attn', 'warn')}` : ''}${sel.marked ? ' <span class="muted small">marked by you</span>' : ''}
        <p class="muted small">${esc(sel.reason || sel.hint)}</p></div>
      <div class="t-actions">${sel.actions.map(a => action(a, key, sel, sel === now)).join('')}${marks(sel)}</div>
    </div>${pipelineRow(t.pipeline)}</section>`;
}
