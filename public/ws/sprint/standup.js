import { state, esc, chip, btn, md, ago, get, page, pageHead, tHref } from './core.js';
import { copyBtn, note } from './pages.js';
import { agentShort } from '../../shell/features.js';

const LINES = [['status', 'Status', 'ok'], ['next', 'Next', 'next'], ['waiting', 'Waiting', 'attn']];
const standupLines = () => LINES;
const linesOf = (t, lines) => lines(t).flatMap(([id, label, tone]) => (t[id] ? [{ label, tone, text: t[id] }] : []));
let since = '';
const ownWords = {};

/** The lines as Markdown, to paste into chat. */
export const talkText = (talk, lines = standupLines) => [talk.opening, '',
  ...talk.tickets.flatMap(t => [`**${t.title}** (${t.key})`, ...linesOf(t, lines).map(l => `- ${l.label}: ${l.text}`), '']),
  talk.closing].join('\n').trimEnd() + '\n';

const ticket = (t, lines) => `<section class="talk-ticket">
  <h2>${esc(t.title)} <a class="mono xs" href="${tHref(t.key)}">${esc(t.key)}</a></h2>
  <dl>${linesOf(t, lines).map(l => `<dt class="${l.tone}">${l.label}</dt><dd>${esc(l.text)}</dd>`).join('')}</dl></section>`;

function wording(s, talk) {
  const { run, reworded: r } = s;
  return [
    run?.running ? `${chip('running', '', 'history')} An agent is rewording the lines. ${btn('Stop', { act: 'talk-stop', sm: true })}` : '',
    run?.error ? `<span class="attn-text" role="alert">${esc(run.error)}</span>` : '',
    r ? `${talk === r ? `Worded by ${esc(agentShort(r.agent))}${r.model ? ` · ${esc(r.model)}` : ''} · ${ago(r.at)}. Check it before you say it.` : 'HQ\'s own wording.'}
      ${talk === r && r.changed.length ? `HQ's wording for ${esc(r.changed.join(', '))}: changed since, or not in the answer.` : ''}
      <button type="button" class="k-btn sm" id="wording">${talk === r ? 'Show HQ\'s wording' : 'Show the agent\'s wording'}</button>` : '',
  ].map(x => (x ? `<div class="k-row small">${x}</div>` : '')).join('');
}

/** Fills #talk and #talk-copy. `key` is the run key of the page; `lines` gives the lines of a ticket as [field, label, tone]. */
export function paintTalk(el, s, key, lines = standupLines) {
  state.current.talkRun = s.run && { ...s.run, key, kind: 'standup' };
  if (s.run?.running) ownWords[key] = false;
  const paint = () => {
    const talk = s.reworded && !ownWords[key] ? s.reworded : s.talk;
    el.querySelector('#talk').innerHTML = `${wording(s, talk)}
      <div class="k-card talk"><p>${esc(talk.opening)}</p>${talk.tickets.map(t => ticket(t, lines)).join('')}${talk.closing ? `<p>${esc(talk.closing)}</p>` : ''}</div>`;
    el.querySelector('#talk-copy').innerHTML = copyBtn(talkText(talk, lines), 'Copy as Markdown');
    const swap = el.querySelector('#wording');
    if (swap) swap.onclick = () => { ownWords[key] = !ownWords[key]; paint(); el.querySelector('#wording').focus(); };
  };
  paint();
}

export const rewordBtn = (s, key, attrs = '') =>
  btn('Regenerate with agent', { act: 'talk-agent', ic: 'pencil', tone: 'primary', sm: true, attrs: `data-key="${key}" ${attrs} ${s.run?.running || !s.talk.tickets.length ? 'disabled' : ''}` });

export const standupPage = page('standup', async el => {
  const s = await get(`/api/standup?since=${since}`);
  el.innerHTML = `<div class="k-page">
    ${pageHead('Standup', 'what to say, ticket by ticket; problems come first')}
    <div class="k-card toolbar-card">
      <label class="k-row small">Since <input id="since" type="date" class="k-input" value="${esc(s.since)}"></label>
      <span class="spacer"></span><span id="talk-copy"></span>
      ${rewordBtn(s, 'standup', `data-since="${esc(s.since)}"`)}
    </div>
    <div id="talk" class="stack"></div>
    <details class="k-card"><summary>If someone asks: commits, builds, sessions and tickets that did not move</summary>
      <div class="md">${md(s.markdown)}</div>
      ${note('Commits count only on ticket branches not yet in the base branch, as of the last fetch. Status changes compare the plan\'s last commit before the date with the plan now.')}
      ${copyBtn(s.markdown, 'Copy the report')}</details></div>`;
  paintTalk(el, s, 'standup');
  el.querySelector('#since').onchange = e => { since = e.target.value; standupPage(el); };
});
