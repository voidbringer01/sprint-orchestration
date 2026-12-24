import { ago, button, chip, esc } from '../ui/kit.js';

const TYPES = ['Session', 'Agent run', 'Local task', 'CI', 'Git'];
const WORDS = { running: 'Running', failed: 'Failed', done: 'Done' };
const count = (jobs, state) => jobs.filter(j => j.state === state).length;

/** The jobs per ticket: failures first, then what runs most; jobs without a ticket last. */
export function byTicket(jobs) {
  const groups = new Map();
  for (const j of jobs) groups.set(j.key ?? '', [...groups.get(j.key ?? '') ?? [], j]);
  return [...groups].map(([key, list]) => ({ key, jobs: list, running: count(list, 'running'), failed: count(list, 'failed') }))
    .sort((a, b) => !a.key - !b.key || b.failed - a.failed || b.running - a.running || a.key.localeCompare(b.key));
}

const row = j => `<div class="job"><i class="job-dot ${j.state}"></i><span class="sr-only">${WORDS[j.state]}:</span>
  <a href="${esc(j.href)}"><strong>${esc(j.label)}</strong><span class="k-meta">${esc([j.type, j.detail, j.at && `${j.state === 'running' ? 'started ' : ''}${ago(j.at)}`].filter(Boolean).join(' · '))}</span></a>
  ${j.run || j.task ? button('Stop', { size: 'sm', act: 'job-stop', attrs: `data-id="${esc(j.id)}" aria-label="Stop ${esc(j.label)}"` }) : ''}</div>`;

function group({ key, jobs, failed }, open) {
  const of = state => jobs.filter(j => j.state === state).map(row).join(''), done = count(jobs, 'done');
  return `<section><h3>${esc(key || 'No ticket')}${failed ? chip(`${failed} failed`, 'red') : ''}</h3>${of('running')}${of('failed')}
    ${done ? `<details data-ticket="${esc(key)}" ${open.has(key) ? 'open' : ''}><summary data-ticket="${esc(key)}">${done} done today</summary>${of('done')}</details>` : ''}</section>`;
}

/** The drawer's content. type: the only kind to show; open: the tickets whose finished jobs are unfolded. */
export function jobsHtml(jobs, { type = '', open = new Set() } = {}) {
  if (!jobs.length) return '<div class="k-empty">Nothing running. Agent runs, working sessions, local tasks, CI builds and git fetches show up here.</div>';
  const types = TYPES.filter(t => jobs.some(j => j.type === t)), only = types.includes(type) ? type : '';
  const pick = t => `<button type="button" data-type="${t}" aria-pressed="${t === only}">${t || 'All'} ${jobs.filter(j => !t || j.type === t).length}</button>`;
  return `<div class="job-types"><span class="k-meta">${['running', 'failed', 'done'].map(s => `${count(jobs, s)} ${s}`).join(' · ')}</span>
    ${types.length > 1 ? `<div role="group" aria-label="Show only">${['', ...types].map(pick).join('')}</div>` : ''}</div>
    ${byTicket(jobs.filter(j => !only || j.type === only)).map(g => group(g, open)).join('')}`;
}
