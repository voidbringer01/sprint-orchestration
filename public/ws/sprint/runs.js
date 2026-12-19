import { agentShort } from '../../shell/features.js';
import { ago, btn, chip, esc, ext, tHref } from './core.js';

export const changesFiles = r => ['implement', 'fixbuild', 'rework'].includes(r.kind) || Array.isArray(r.changed);

export function runRow(r, boardKeys) {
  const ticket = boardKeys?.has(r.key) ? `<a class="mono" href="${tHref(r.key, 'sessions')}">${esc(r.key)}</a>` : esc(r.key);
  const status = !r.finishedAt ? chip('running', '', 'history') : r.ok ? chip('ready', 'ok', 'check') : chip('failed', 'danger', 'warn');
  const cost = r.finishedAt ? `${(r.agent ?? 'claude') === 'claude' ? '' : 'counts as '}$${r.costUsd.toFixed(2)}` : `up to $${r.runUsd.toFixed(2)}`;
  const action = r.finishedAt ? (boardKeys ? 'Open answer' : 'Read answer') : 'Stop';
  return `<div class="aside-row"><div class="grow">
    ${status} ${boardKeys ? ticket : ''} ${r.url ? ext(r.url, esc(r.about)) : esc(r.about)} ${r.verdict ? chip(`Build #${r.verifiedBuild} ${r.verdict}`, r.verdict === 'green' ? 'ok' : 'danger') : ''} ${changesFiles(r) ? chip('changes files', 'attn', 'warn') : ''}
    <div class="muted small">${agentShort(r.agent ?? 'claude')} · ${ago(r.startedAt)} · ${r.automatic ? 'Automatic' : 'Manual'}${r.model ? ` · ${esc(r.model)}` : ''} · ${cost}${r.error ? ` · ${esc(r.error)}` : ''}</div></div>
    ${!r.finishedAt || r.ok || changesFiles(r) ? btn(action, { act: r.finishedAt ? 'run-result' : 'run-stop', sm: true,
      attrs: `data-id="${esc(r.id)}" aria-label="${action} · ${esc(r.key)} · ${esc(r.about)}"` }) : ''}</div>`;
}
