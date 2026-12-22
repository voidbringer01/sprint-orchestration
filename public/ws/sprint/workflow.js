// The ticket's workflow on its page: every step in a row, where the ticket stands, and what can be done at the picked step.
import { asks, pipelineRow } from './pipeline.js';
import { esc, btn, chip, icon, ago, tHref } from './core.js';

const WORD = { done: 'done', passed: 'passed', skipped: 'skipped', current: 'next', todo: 'to do' };
const TONE = { done: 'ok', passed: '', skipped: '', current: 'olive', todo: '' };
const picked = new Map(), doneBefore = new Map();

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

/** The ticket's workflow in its header: where it stands and the main action in one line, every step behind "All steps". */
export function workflowCard(t, key) {
  const w = t.workflow;
  if (!w) return '';
  const now = w.steps.find(s => s.id === w.current);
  const sel = w.steps.find(s => s.id === picked.get(t.key)) ?? now ?? w.steps.at(-1);
  const done = new Set(w.steps.filter(s => s.state === 'done').map(s => s.id)), before = doneBefore.get(t.key) ?? done;
  doneBefore.set(t.key, done);
  const fresh = s => (done.has(s.id) && !before.has(s.id) ? ' fresh' : '');
  const node = (s, i) => `<li class="wf-step ${s.state}${s.attention ? ' attn' : ''}${fresh(s)}">
    <button type="button" data-act="wf-pick" data-step="${esc(s.id)}" aria-pressed="${s === sel}"${s === now ? ' aria-current="step"' : ''} title="${esc(s.attention ?? s.hint)}">
      <span class="wf-dot" aria-hidden="true">${flagged(s) ? icon('warn') : ['done', 'passed'].includes(s.state) ? icon('check') : s.state === 'skipped' ? '–' : i + 1}</span>
      <span class="wf-label">${esc(s.label)}</span><span class="wf-word">${word(s)}</span></button>
    ${s.loop ? `<span class="wf-loop${s.attention && s.state === 'current' ? ' on' : ''}">${icon('history')}${esc(s.loop)}</span>` : ''}</li>`;
  const main = now?.actions.filter(a => a.primary) ?? [], look = w.steps.filter(flagged).length;
  return `<section class="wf" id="wf" aria-label="Workflow">
    <div class="wf-next"><b>${now ? `${w.steps.indexOf(now) + 1}/${w.steps.length} ${esc(now.label)}` : 'Every step is done'}</b>
      ${w.blocked ? chip('blocked', 'danger', 'warn') : ''}${now?.attention ? chip(now.attention, 'attn', 'warn') : ''}
      ${look ? chip(`${look} earlier step${look > 1 ? 's need' : ' needs'} a look`, 'attn', 'warn') : ''}
      ${now && w.since ? `<span class="muted small">since ${ago(w.since)}</span>` : ''}<span class="spacer"></span>
      ${asks(t.pipeline).slice(0, 1).map(x => btn(`Pipeline: ${x.label}`, { act: 'pl-ask', tone: 'amber', sm: true, attrs: `data-step="${esc(x.id)}" data-run=""` })).join('')}
      ${(main.length ? main : now?.actions.slice(0, 1) ?? []).map(a => action(a, key, now, true)).join('')}</div>
    <details id="wf-all"><summary><span class="wf-bar" aria-hidden="true">${w.steps.map(s => `<i class="${s.state}${s.attention && s.state !== 'done' ? ' attn' : ''}${fresh(s)}"></i>`).join('')}</span>All steps</summary>
    <ol class="wf-steps">${w.steps.map(node).join('')}</ol>
    <div class="wf-panel">
      <div class="grow"><b>${esc(sel.label)}</b> ${chip(word(sel), flagged(sel) ? 'attn' : TONE[sel.state])}${sel.attention ? ` ${chip(sel.attention, 'attn', 'warn')}` : ''}${sel.marked ? ' <span class="muted small">marked by you</span>' : ''}
        <p class="muted small">${esc(sel.reason || sel.hint)}</p></div>
      <div class="t-actions">${sel.actions.map(a => action(a, key, sel, sel === now)).join('')}${marks(sel)}</div>
    </div>${pipelineRow(t.pipeline)}</details></section>`;
}
