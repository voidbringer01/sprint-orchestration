import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PIPELINE_STEPS } from '../lib/pipeline.mjs';
import { state } from '../public/ws/sprint/core.js';
import { pipelineDialog } from '../public/ws/sprint/dialogs.js';

const node = () => ({ innerHTML: '', textContent: '', hidden: false, disabled: false, append() {}, remove() {} });

/** Just enough of a page for one dialog: its selects with their chosen option, and any other element as a plain object. */
function fakePage(t, answer) {
  const nodes = new Map(), at = s => nodes.get(s) ?? nodes.set(s, node()).get(s);
  const form = { ...node(), elements: {}, querySelector: at, querySelectorAll: () => [], addEventListener: (_, paint) => { form.changed = paint; } };
  const box = { showModal() {}, close() {}, querySelector: s => (s === 'form' ? form : at(s)), set innerHTML(html) {
    box.html = html;
    for (const [, attrs, options] of html.matchAll(/<select ([^>]*)>([\s\S]*?)<\/select>/g)) {
      const values = [...options.matchAll(/<option value="([^"]*)"([^>]*)>/g)];
      form.elements[/name="([^"]+)"/.exec(attrs)[1]] = { value: (values.find(v => /\bselected\b/.test(v[2])) ?? values[0])[1], disabled: / disabled/.test(attrs) };
    }
  } };
  const posted = [];
  const fakes = {
    document: { getElementById: () => box, querySelector: s => (s === '#k-dialog form' ? form : node()), createElement: node },
    location: { hash: '' },
    fetch: async () => ({ json: async () => structuredClone(answer) }),
    FormData: class { has = k => !!form.elements[k] && !form.elements[k].disabled; get = k => (this.has(k) ? form.elements[k].value : null); },
  };
  const real = Object.fromEntries(Object.keys(fakes).map(k => [k, globalThis[k]]));
  Object.assign(globalThis, fakes);
  state.ctx = { development: true, emit() {}, api: async (path, { body }) => { posted.push({ path, body }); } };
  t.after(() => { Object.assign(globalThis, real); state.ctx = null; });
  return { form, posted, at, html: () => box.html, submit: () => form.onsubmit({ preventDefault() {} }) };
}

const runs = Object.fromEntries(PIPELINE_STEPS.filter(s => s.run).map(s => [s.id, { command: `claude -p ${s.write ? 'Edit,Write' : 'Read'}`, model: 'sonnet', blocked: '' }]));
const draft = (over = {}) => ({ configured: true, state: 'none', preferred: 'claude', runUsd: 1, ticketLimit: 5, spentTicket: 0, dayUsd: 5, spentToday: 0, minutes: 5, writeMinutes: 20,
  modes: Object.fromEntries(PIPELINE_STEPS.map(s => [s.id, s.mode])), stepUsd: Object.fromEntries(Object.keys(runs).map(id => [id, 1])),
  steps: PIPELINE_STEPS.map(({ id, label, modes, run, write }) => ({ id, label, modes, run: !!run, write: !!write })),
  agents: [{ id: 'claude', name: 'Claude Code', enabled: true, ready: true, message: 'CLI installed', stopsAtLimit: true, runs }], ...over });
const ticket = (...folders) => ({ key: 'DEMO-1', repos: folders.map(f => ({ name: f, state: { worktree: `C:\\wt\\${f}`, branch: 'feature/DEMO-1' } })) });

test('automate steps shows what may write and posts the worktree it was approved for', async t => {
  const page = fakePage(t, draft());
  await pipelineDialog(ticket('api'));
  assert.equal(page.at('[type=submit]').textContent, 'Turn on with automatic edits');
  assert.equal(page.at('#pl-write').hidden, false);
  assert.match(page.at('#pl-summary').innerHTML, /HQ does:<\/b> Implement, Review.*Changes stay uncommitted/s);
  assert.match(page.at('#pl-runs').innerHTML, /claude -p Edit,Write/);
  await page.submit();
  const [{ path, body }] = page.posted;
  assert.equal(path, '/api/pipeline');
  assert.equal(body.confirmWrites, true);
  assert.deepEqual(body.writeTarget, { name: 'api', folder: 'C:\\wt\\api', branch: 'feature/DEMO-1' });
  assert.deepEqual([body.modes.implement, body.modes.testplan, body.models.implement], ['auto', 'ask', 'sonnet']);
});

test('turning the write steps off in the dialog posts no approval to write', async t => {
  const page = fakePage(t, draft());
  await pipelineDialog(ticket('api'));
  for (const s of PIPELINE_STEPS.filter(x => x.write)) page.form.elements[s.id].value = 'off';
  page.form.changed();
  assert.equal(page.at('#pl-write').hidden, true);
  assert.match(page.at('#pl-summary').innerHTML, /Automatic runs only read files/);
  await page.submit();
  assert.deepEqual([page.posted[0].body.confirmWrites, page.posted[0].body.writeTarget], [false, undefined]);
});

test('write steps start off without a worktree, and several worktrees wait for a choice', async t => {
  const page = fakePage(t, draft());
  await pipelineDialog(ticket());
  assert.deepEqual(PIPELINE_STEPS.filter(s => s.write).map(s => page.form.elements[s.id].value), ['off', 'off', 'off']);
  await pipelineDialog(ticket('api', 'web'));
  assert.deepEqual([page.form.elements.implement.value, page.form.elements.writeTarget.value], ['auto', '']);
});

test('a stopped pipeline says why and is resumed; an agent that is not ready cannot be approved to write', async t => {
  const page = fakePage(t, draft({ state: 'stopped' }));
  await pipelineDialog({ ...ticket('api'), pipeline: { steps: [{ label: 'Review', state: 'stopped', why: 'Limit <reached>' }] } });
  assert.match(page.html(), /Stopped at Review: Limit &lt;reached&gt;/);
  assert.equal(page.at('[type=submit]').textContent, 'Resume with automatic edits');
  const offline = draft({ state: 'on' });
  offline.agents = [{ ...offline.agents[0], ready: false, message: 'CLI not found' }];
  const other = fakePage(t, offline);
  await pipelineDialog(ticket('api'));
  assert.equal(other.at('[type=submit]').disabled, true);
  assert.match(other.at('#pl-summary').innerHTML, /Would stop at once: CLI not found/);
});
