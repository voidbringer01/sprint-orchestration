// The panel next to every ticket view: the ticket's facts, and a row for each view that opens it in the main area.
import { state, esc, chip, tHref, needsYou, usageChip, buildChip } from './core.js';
import { stageLabel } from './render.js';
import { openQuestions } from './next.js';

export const sideKey = () => state.ctx.storageKey + ':ticket-panel';
const section = (title, body) => `<section><h2>${title}</h2>${body}</section>`;
const fact = (label, value) => (value ? `<div class="side-row"><span>${label}</span><span class="side-v">${value}</span></div>` : '');
const shortStatus = s => String(s ?? '').split(/\s+[—–-]\s+/)[0].trim();
const statusTone = s => ({ done: 'ok', pr: 'info', blocked: 'danger', 'in progress': 'olive' })[shortStatus(s).toLowerCase()] ?? '';

/** Lines added and removed on the ticket's branches, all repos together. */
export function lineCount(repos) {
  const counted = repos.map(r => r.lines).filter(Boolean);
  if (!counted.length) return '';
  const sum = k => counted.reduce((n, l) => n + l[k], 0);
  return `<span class="add">+${sum('add')}</span> <span class="del">−${sum('del')}</span>`;
}

export function sidePanel(t, key, tab) {
  const view = (id, label, value = '') => `<a class="side-row" href="${tHref(key, id)}"${id === tab ? ' aria-current="true"' : ''}><span>${label}</span><span class="side-v">${value}</span></a>`;
  const active = t.sessions.filter(s => s.active).length, waiting = t.done ? 0 : t.sessions.filter(needsYou).length;
  const questions = openQuestions(t).length, serious = t.checks.filter(c => c.level !== 'info').length;
  const failed = (t.testPlan?.match(/\|\s*❌\s*\|/gu) ?? []).length;
  const build = t.sessions.map(s => s.lastBuild).filter(Boolean).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
  const base = [...new Set(t.repos.map(r => r.state.baseRef).filter(Boolean))].join(', ');
  const onBoard = shortStatus(t.readmeStatus), readme = onBoard.toLowerCase() === shortStatus(t.plan?.status).toLowerCase() ? '' : onBoard;
  return `<nav class="k-side t-side" id="t-side" popover aria-label="Ticket views">
    ${section('Ticket', `${view('next', 'Next step')}
      ${fact('Plan status', `<span title="${esc(t.plan?.status ?? '')}">${chip(shortStatus(t.plan?.status) || '—', statusTone(t.plan?.status))}</span>`)}
      ${readme && fact('Board status', `<span title="${esc(t.readmeStatus)}">${chip(readme)}</span>`)}
      <div class="side-row"><span>Tracker</span><span class="side-v" id="tracker-chip"></span></div>
      ${fact('Type', esc(t.plan?.fields['Type / SP / Priority'] ?? ''))}
      ${fact('Branch', t.plan?.branch ? `<span class="mono">${esc(t.plan.branch)}</span>` : '')}
      ${fact('Base', base ? `<span class="mono">${esc(base)}</span>` : '')}
      ${(c => (c ? `<div class="side-row"><a href="${tHref(key, 'sessions')}">${c}</a></div>` : ''))(usageChip(t.usage))}
      <details id="t-more"><summary>From the tracker<span id="tracker-count"></span></summary><div id="tracker-details"></div></details>`)}
    ${section('Code', `${view('repos', 'Repos', t.repos.length || '')}
      ${t.repos.map(r => `<a class="side-row side-repo" href="${tHref(key, 'repos')}"><span>${esc(r.name)}</span><span class="side-v">${stageLabel(r.state.stage)}</span></a>`).join('')}
      ${view('changes', 'Changes', lineCount(t.repos) || t.repos.filter(r => r.state.branch).length || '')}`)}
    ${section('Work', `${view('sessions', 'Sessions', waiting ? `<span class="attn-text">${waiting} waiting</span>` : active ? `${active} active` : t.sessions.length || '')}
      ${view('questions', 'Questions', questions ? `${questions} open` : '')}
      ${build ? fact('Local build', buildChip(build)) : ''}`)}
    ${section('Documents', `${view('plan', 'Plan')}
      ${view('tests', 'Test plan', failed ? `<span class="attn-text">${failed} failing</span>` : t.testPlan ? '' : 'not written')}
      ${t.result || tab === 'posttask' || (t.done && t.workflow?.steps.some(s => s.id === 'posttask')) ? view('posttask', 'Post-completion', t.result ? '' : 'not run') : ''}
      ${t.release || tab === 'release' ? view('release', 'Legacy release') : ''}
      ${view('decisions', 'Decisions')}`)}
    <section class="side-links"><h2>Links</h2><div id="links" class="chips"></div></section>
    ${section('More', `${view('timeline', 'Timeline')}${view('checks', 'Checks', serious ? `<span class="attn-text">${serious}</span>` : t.checks.length || '')}${view('history', 'History')}`)}</nav>`;
}
