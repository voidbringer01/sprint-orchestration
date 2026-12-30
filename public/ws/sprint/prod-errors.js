import { agentsOn, budgetLimits, isOn } from '../../shell/features.js';
import { localWorkFields, localWorkForm } from '../../ui/local-work.js';
import { state, STALE, ago, btn, chip, dialog, emptyCard, esc, get, post, rerender, tHref, toast } from './core.js';
import { runDialog, stopRunDialog } from './dialogs/runs.js';
import { runCost } from './runs.js';

const PAGE = '#/sprint/findings', SHOWN = 5;
const REASON = { new: ['new', 'danger'], louder: ['much louder', 'danger'], back: ['back after its fix', 'danger'], alert: ['alert', 'danger'], picked: ['taken up by you', 'info'] };
const fail = e => { if (e !== STALE) toast(e.message, 'error'); };
const lines = n => `${n.toLocaleString('en')} line${n === 1 ? '' : 's'}`;
const counted = e => `${lines(e.today)} ${e.stale ? 'on the last day it came' : 'today'}`;
const act = (label, name, e, more = {}) => btn(label, { act: `prod-${name}`, sm: true, ...more, attrs: `data-id="${esc(e.id)}" aria-label="${esc(`${label} · ${e.title}`)}"` });
const row = (e, meta, action) => `<div class="k-list-row"><div class="k-grow"><div class="k-title">${esc(e.title)}</div><div class="k-meta">${esc([e.service, ...meta].filter(Boolean).join(' · '))}</div></div>${action}</div>`;
const fold = (label, rows) => (rows.length ? `<details><summary>${label} (${rows.length})</summary><div class="k-card flush">${rows.join('')}</div></details>` : '');

/** One sentence: why this error is on the page. */
export function whyShown(e, days) {
  if (e.reason === 'alert') return `This alert fires in Grafana. It started ${ago(e.firstAt)}.`;
  if (e.noHistory) return `${counted(e)}. HQ has no earlier logs of this service to compare with.`;
  return { new: `${counted(e)}, and almost none in the ${days} days before.`,
    louder: `${counted(e)}. The busiest of the ${days} days before had ${e.busiest.toLocaleString('en')}.`,
    back: `${counted(e)}, although ${e.before} is done.`,
    picked: `${counted(e)}. A known error that you took up.` }[e.reason];
}

const canInvestigate = s => agentsOn(s) && isOn(s, 'runs') && budgetLimits(s.workspaces).stepUsd.investigate > 0;

function investigation(e) {
  const { run } = e, version = e.versions.at(-1);
  if (!run) return '';
  if (!run.at) return `<p>${chip('investigating', '', 'history')} An agent reads the code. The answer comes here. ${act('Stop', 'stop', e)}</p>`;
  if (!run.ok) return `<p class="attn-text" role="alert">The investigation failed: ${esc(run.error)}</p>`;
  return `<div><p class="small muted">Investigation of ${run.version ? `version ${esc(run.version)}` : 'the base branch'}${run.exact === false && run.version ? ', read on the base branch' : ''} · ${ago(run.at)} · ${runCost({ ...run, finishedAt: run.at })}. Check it before you act on it.${version && version !== run.version ? ` The newest version with this error is ${esc(version)}.` : ''}</p>
    <div class="quote" tabindex="0">${esc(run.result)}</div></div>`;
}

function repoPick(e, repos) {
  if (e.repo) return '';
  return `<select id="prod-repo" class="k-input" aria-label="Repository of ${esc(e.service || 'this service')}"><option value="">Which repository?</option>${repos.map(r => `<option>${esc(r)}</option>`).join('')}</select>`;
}

function errorCard(e, d) {
  const can = canInvestigate(state.ctx.settings), answered = e.run?.ok, running = e.run && !e.run.at;
  const usd = budgetLimits(state.ctx.settings.workspaces).stepUsd.investigate;
  const investigate = can && !running ? `${act(`${answered ? 'Investigate again' : 'Investigate'} · up to $${usd}`, 'investigate', e, { tone: answered ? '' : 'primary' })} ${repoPick(e, d.repos)}` : '';
  const restarts = (e.restarts ?? []).map(r => `${r.pod} restarted ${r.restarts}×${r.reason ? ` (${r.reason})` : ''}`);
  const [first, ...older] = e.samples;
  return `<section class="k-card prod-error"><div class="k-card-head"><div class="k-row"><h3>${esc(e.title)}</h3>${chip(...REASON[e.reason])}</div></div>
    <p>${esc(whyShown(e, d.days))}</p>
    <p class="k-meta">${esc([e.service, e.versions.length && `version ${e.versions.slice(-3).join(', ')}`, `last seen ${ago(e.lastAt)}`, e.repo && `code in ${e.repo}`].filter(Boolean).join(' · '))}</p>
    ${restarts.length ? `<p class="attn-text">In the last 24 hours: ${esc(restarts.join(', '))}</p>` : ''}
    ${investigation(e)}
    ${first ? `<div class="quote mono small" tabindex="0">${esc(first.text)}</div>` : ''}
    ${older.length ? `<details><summary>Older lines (${older.length})</summary>${older.map(s => `<p class="k-meta">${ago(s.at)}</p><div class="quote sq mono" tabindex="0">${esc(s.text)}</div>`).join('')}</details>` : ''}
    <div class="k-row prod-acts">${investigate}${act('Create local work', 'ticket', e, { tone: answered || !can ? 'primary' : '' })}${act('Not a problem', 'hide', e)}</div></section>`;
}

/** The Production part of the Findings page: one error open, the others as single lines. */
export function productionSection(d, id) {
  state.current.production = d;
  const shown = d.errors.find(e => e.id === id) ?? d.errors[0], others = d.errors.filter(e => e !== shown);
  state.current.investigating = d.errors.some(e => e.run && !e.run.at);
  const head = `<div class="k-row prod-head"><h2>Production</h2><span class="k-meta">${d.lookedAt ? `looked ${ago(d.lookedAt)}` : 'not looked yet'}</span>${d.ready ? btn('Look now', { act: 'prod-look', sm: true }) : ''}</div>`;
  if (!d.ready) return `${head}${emptyCard('Paste an Explore link and a token for Grafana in <a href="#/settings/services">Settings → Services</a>.')}`;
  const line = e => row(e, [REASON[e.reason][0], e.reason !== 'alert' && counted(e), e.run?.ok && 'investigated'], btn('Open', { act: 'prod-open', sm: true, attrs: `data-id="${esc(e.id)}" aria-label="Open · ${esc(e.title)}"` }));
  const notes = [
    d.failed && `<p class="attn-text" role="alert">The last look failed: ${esc(d.failed)}</p>`,
    d.read?.alerts && `<p class="k-meta">Alerts could not be read: ${esc(d.read.alerts)}</p>`,
    d.read?.total > d.read?.read && `<p class="k-meta">The last look read the newest ${d.read.read} of ${lines(d.read.total)}, so a rare error can be missing.</p>`,
  ].filter(Boolean).join('');
  return `${head}${notes}
    ${shown ? errorCard(shown, d) : d.failed ? '' : emptyCard(d.lookedAt ? 'Nothing new in production. Errors that are there every day stay quiet.' : 'HQ looks every 5 minutes while a page is open.')}
    ${others.length ? `<div class="k-card flush">${others.slice(0, SHOWN).map(line).join('')}</div>` : ''}
    ${fold('More errors', others.slice(SHOWN).map(line))}
    ${fold('Loudest known errors today', d.loudest.map(e => row(e, [`${lines(e.today)} today`], act('Take up', 'restore', e))))}
    ${fold('Not a problem', d.hidden.map(e => row(e, [`hidden ${ago(e.at)}`], act('Restore', 'restore', e))))}`;
}

const found = id => state.current.production.errors.find(e => e.id === id);
function leave() {
  if (location.hash === PAGE) return rerender();
  location.hash = PAGE;
}

async function write(path, id, said, undo) {
  try { await post(path, { id }); } catch (e) { return fail(e); }
  toast(said, '', undo);
  leave();
}
const restore = id => write('/api/prod-errors/restore', id, 'Back in the list');

function investigate(id) {
  const e = found(id), repo = e.repo ?? document.querySelector('#prod-repo')?.value;
  if (!repo) return toast('Choose the repository first.', 'error');
  return runDialog({ key: `error-${id}` }, { kind: 'investigate', id, repo });
}

function describe(e, days) {
  const day = at => new Date(at).toLocaleDateString('sv-SE');
  return [e.reason === 'alert' ? `An alert in Grafana since ${day(e.firstAt)}.` : `Seen on ${day(e.lastAt)}: ${whyShown(e, days)}`, [`Service: ${e.service || 'unknown'}`, e.versions.length && `versions: ${e.versions.join(', ')}`].filter(Boolean).join(', '),
    e.run?.ok && `Investigation by an agent, not checked:\n\n${e.run.result}`, e.samples[0] && `${e.kind === 'alert' ? 'Alert' : 'Newest log line'}:\n\n\`\`\`\n${e.samples[0].text}\n\`\`\``].filter(Boolean).join('\n\n').slice(0, 19_000);
}

async function ticketDialog(id) {
  const e = found(id), first = !state.n;
  let repos;
  try { ({ repos } = await get('/api/settings/repos')); } catch (x) { return fail(x); }
  dialog({
    title: 'Create local work from a production error', confirm: 'Create work',
    body: `${localWorkForm(state.ctx.settings, repos, first, { title: e.title.slice(0, 160), description: describe(e, state.current.production.days), selected: [e.repo] })}
      <label><input type="checkbox" name="expected"> Expected behaviour: log it as a warning, so it stops counting as an error</label>
      <p class="hint muted">The error leaves this list. It comes back when it shows up in a new version after this work is done.</p>`,
    run: async form => {
      const fields = await localWorkFields(state.ctx, form, state.n);
      if (form.has('expected')) fields.description = `This is expected behaviour. Log it as a warning instead of an error.\n\n${fields.description}`;
      const { key, n } = await post('/api/prod-errors/ticket', { ...fields, id });
      if (first) state.ctx.emit('select-sprint', n);
      state.newWork = { key, task: form.get('task') };
      location.hash = tHref(key);
      return `Created ${key}`;
    },
  });
}

export const prodActions = {
  open: id => { location.hash = `${PAGE}/${id}`; },
  look: async (_, button) => {
    button.disabled = true;
    try { await post('/api/prod-errors/look', {}); } catch (e) { fail(e); }
    rerender();
  },
  hide: id => write('/api/prod-errors/hide', id, found(id).kind === 'alert' ? 'Hidden until you restore it.' : 'Hidden. It comes back only if it gets three times louder.', () => restore(id)),
  restore,
  investigate,
  ticket: ticketDialog,
  stop: id => { const { run } = found(id); return stopRunDialog({ ...run, finishedAt: run.at }); },
};
