// The ticket pipeline under the workflow: its steps in one row, what each one waits for, and the buttons of those that wait for you.
import { esc, btn, chip } from './core.js';

const CHIP = { done: ['done', 'ok', 'check'], running: ['running', 'olive', 'history'], waiting: ['waiting for you', 'attn'], next: ['starts next', 'olive'],
  stopped: ['stopped', 'danger', 'warn'], todo: ['to do'], idle: ['idle'], off: ['off'] };
const STATE = { paused: ['paused', 'attn'], stopped: ['stopped', 'danger', 'warn'] };

const askLabel = x => (x.manual ? 'Start manually' : x.ask.session ? 'Start session' : x.state === 'stopped' ? 'Run it again' : 'Start run');
const askButton = (step, label, run = '') => btn(label, { act: 'pl-ask', sm: true, tone: 'amber', attrs: `data-step="${esc(step)}" data-run="${esc(run)}"` });
export const asks = p => (p?.steps ?? []).filter(x => x.ask && ['waiting', 'stopped'].includes(x.state));

export function pipelineRow(p) {
  if (!p) return '';
  if (p.state === 'none') return `<div class="wf-panel wf-pipe"><div class="grow"><b>You start each step of this ticket yourself</b>
    <p class="muted small">Choose automatic reviews, PR descriptions or build triage. You can also approve automatic edits in one worktree.</p></div>
    <div class="t-actions">${btn('Automate steps', { act: 'pipeline', ic: 'bot', sm: true })}</div></div>`;
  const on = p.state === 'on', paused = p.state === 'paused';
  const said = p.steps.filter(x => !paused && !['done', 'off', 'idle'].includes(x.state) && (x.why || x.ask));
  return `<div class="wf-panel wf-pipe"><div class="grow"><b>${on ? 'HQ starts the next steps of this ticket' : 'Automated steps'}</b>${on ? '' : ` ${chip(...STATE[p.state])}`}
      <ol class="wf-pipe-steps">${p.steps.map(x => `<li><span>${esc(x.label)}</span> ${chip(...CHIP[x.state])}${x.state === 'done' && x.why ? ` <span class="muted small">${esc(x.why)}</span>` : ''}</li>`).join('')}</ol>
      ${said.map(x => `<div class="aside-row"><div class="grow small"><b>${esc(x.label)}</b> ${esc(x.why || 'The next step is yours.')}</div>
        ${x.ask && ['waiting', 'stopped'].includes(x.state) ? x.ask.runs?.map(r => askButton(x.id, `Findings · ${r.name}`, r.id)).join('') ?? askButton(x.id, askLabel(x)) : ''}
        ${x.id === 'fix' && x.state === 'waiting' ? btn('Mark handled', { act: 'wf-mark', ic: 'check', sm: true, attrs: 'data-step="review" data-state="done"' }) : ''}</div>`).join('')}
      <p class="muted small">Pushing, creating the pull request and merging stay yours.</p></div>
    <div class="t-actions">${on ? btn('Pause', { act: 'pl-pause', sm: true }) + btn('Change', { act: 'pipeline', ic: 'pencil', sm: true }) : btn('Resume', { act: 'pipeline', ic: 'bot', tone: 'amber', sm: true })}</div></div>`;
}
