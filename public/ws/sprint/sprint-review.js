import { state, esc, md, get, post, page, pageHead, emptyCard } from './core.js';
import { copyBtn } from './pages.js';
import { paintTalk, rewordBtn } from './standup.js';
import { mountDrafts } from './release-drafts.js';
import { mountReleaseErrors } from './incidents.js';
import { mountFlags } from './release-flags.js';
import { mountReleaseEvidence } from './release-evidence.js';
import { isOn } from '../../shell/features.js';

/** The lines of a ticket in the review, as [field, label, tone]. */
export const reviewLines = t => [['goal', 'Goal', ''], ['status', t.done ? 'Delivered' : 'Remaining', t.done ? 'ok' : 'next'], ['waiting', 'Held up by', 'attn']];

export function resultBar(counts) {
  const shown = counts.filter(c => c.count);
  if (!shown.length) return '';
  const text = shown.map(c => `${c.count} ${c.label}`).join(', ');
  return `<div class="k-card result"><div class="result-bar" role="img" aria-label="${esc(text)}">${shown.map(c => `<i class="${c.id}" style="flex:${c.count}"></i>`).join('')}</div>
    <div class="k-row small" aria-hidden="true">${shown.map(c => `<span class="result-key ${c.id}"><i></i>${c.count} ${esc(c.label)}</span>`).join('')}</div></div>`;
}

function mountAfter(el, kanban) {
  const on = id => isOn(state.ctx.settings, id);
  const box = el.querySelector('#after'), body = box.querySelector('.stack');
  if (!kanban && on('releasedrafts')) mountDrafts(body, get, post);
  if (on('sentry')) mountReleaseErrors(body);
  // Today links here for a flag that is due, so it must not stay hidden in the closed group.
  if (on('flagreviews')) mountFlags(body).then(() => { if (body.querySelector('details[open]')) box.open = true; });
  box.hidden = !body.childElementCount;
}

const AFTER = '<details id="after"><summary>After the release: notes to share, new errors, feature flags</summary><div class="stack"></div></details>';

function delivered(el, r) {
  state.current.talkRun = null;
  el.innerHTML = `<div class="k-page">
    ${pageHead('Delivered', `tickets done in the last ${r.days} days, with how long each took`)}
    <div class="k-card toolbar-card"><span class="muted small">Goal from each plan · done and started from the status changes HQ logged</span>
      <span class="spacer"></span>${copyBtn(r.markdown, 'Copy as Markdown', 'primary')}</div>
    <div class="k-card"><div class="md">${md(r.markdown)}</div></div>${AFTER}</div>`;
  mountAfter(el, true);
}

export const reviewPage = page('review', async el => {
  // A live update repaints only the lines: the drafts and forms below may hold unsaved input.
  const first = !el.querySelector('#talk');
  if (first) el.innerHTML = '<div class="k-page"><p class="muted" role="status">Collecting PRs, CI runs and commits for every ticket…</p></div>';
  const r = await get('/api/review');
  if (r.kanban) return delivered(el, r);
  if (first) {
    el.innerHTML = `<div class="k-page">
      ${pageHead('Sprint review', 'what to say: finished work first, then what is still open and why', '<span id="talk-copy"></span><span id="talk-reword"></span>')}
      <div id="result"></div>
      <div id="talk" class="stack"></div>
      <details class="k-card"><summary>If someone asks: commits, pull requests and builds per ticket</summary><div id="report"></div></details>
      ${AFTER}</div>`;
    mountAfter(el, false);
  }
  el.querySelector('#talk-reword').innerHTML = rewordBtn(r, 'sprint-review');
  el.querySelector('#result').innerHTML = resultBar(r.talk.counts);
  el.querySelector('#report').innerHTML = `<div class="md">${md(r.markdown)}</div>${copyBtn(r.markdown, 'Copy the report')}`;
  paintTalk(el, r, 'sprint-review', reviewLines);
});

export const experimentsPage = page('experiments', async el => {
  const tools = [['releaseanalysis', false], ['versionlookup', true]].filter(([id]) => isOn(state.ctx.settings, id));
  el.innerHTML = `<div class="k-page">
    ${pageHead('Experimental', 'tools we are trying out; turn each one on or off in <a href="#/settings/experimental">Settings → Experimental</a>')}
    ${tools.length ? '' : emptyCard('No experimental tool is turned on.')}</div>`;
  for (const [, historical] of tools) mountReleaseEvidence(el.querySelector('.k-page'), historical);
});
