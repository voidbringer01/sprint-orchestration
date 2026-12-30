import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const browser = [process.env.HQ_DEMO_BROWSER, 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].find(b => b && existsSync(b));
const sleep = ms => new Promise(r => setTimeout(r, ms));

export const until = (test, what) => `(async () => {
  for (let i = 0; i < 100; i++) { const r = (${test})(); if (r) return r; await new Promise(r => setTimeout(r, 200)); }
  throw new Error(${JSON.stringify(`timed out waiting for ${what}`)} + ' at ' + location.hash + ' (' + document.querySelectorAll('main .k-skel').length + ' skeleton rows left, ' + (document.querySelector('main')?.innerText.trim().length ?? 'no') + ' characters in main: ' + JSON.stringify(document.querySelector('main')?.innerText.trim().slice(0, 120)) + ')');
})()`;
const click = (selector, text = '') => until(`() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})]
  .find(e => !${JSON.stringify(text)} || e.textContent.trim() === ${JSON.stringify(text)}); el?.click(); return !!el; }`, `${selector} ${text}`);
const fill = (selector, value) => until(`() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false;
  el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true; }`, selector);
const pick = (selector, text) => until(`() => { const el = document.querySelector(${JSON.stringify(selector)});
  const o = el && [...el.options].find(o => o.text.includes(${JSON.stringify(text)})); if (!o) return false;
  el.value = o.value; el.dispatchEvent(new Event('change', { bubbles: true })); return true; }`, `${selector} option ${text}`);
const loaded = until(`() => { const m = document.querySelector('main');
  return m && m.innerText.trim().length > 80 && !document.querySelector('main .k-skel'); }`, 'the page to load');

export const SHOTS = [
  { name: 'approaches', hash: '#/sprint/t/4033/repos', h: 1050, steps: [
    fill('[name=first]', 'Stream the CSV directly from the export endpoint.'),
    fill('[name=second]', 'Build the CSV in a worker and return a download link.'),
    fill('[name=input0]', 'Which fields may support agents export?'), fill('[name=output0]', 'CSV columns and access rules'),
    fill('[name=input1]', 'How should the page handle a large export?'), fill('[name=output1]', 'Download states and error handling'),
    "document.querySelector('[name=second]').scrollIntoView({block:'center'})",
  ] },
  { name: 'planning', hash: '#/sprint', h: 1200, steps: [
    click('[data-plan=capacity]'), until(`() => document.querySelector('#planning')?.innerText.includes('Reviewer capacity')`, 'the reviewer capacity'),
  ] },
  { name: 'approval', hash: '#/sprint/prs/orders-service/221', steps: [
    click('[data-decision=approve]'), until(`() => /Revision [a-f0-9]{12}/.test(document.querySelector('#k-dialog')?.innerText)`, 'reviewed revision'),
  ] },
  { name: 'task-history', hash: '#/sprint/t/4033/repos', w: 1680, steps: [
    until(`() => { const slot = [...document.querySelectorAll('[data-task-repo]')].find(el => el.innerText.includes('Inconsistent tests'));
      if (!slot) return false;
      slot.querySelectorAll('details').forEach(d => d.open = true);
      slot.scrollIntoView({block:'center'}); return slot.innerText.includes('Partial TAP report'); }`, 'TAP history'),
  ] },
  { name: 'coverage', hash: '#/sprint/t/4033/tests', steps: [
    click('[data-review]'), fill('textarea[name=reason]', 'The assertion checks that the customer export path appears in the route table.'),
  ] },
  { name: 'changes', hash: '#/sprint/t/4122/changes', w: 1680, h: 1050, steps: [
    click('[data-rv=read]'), until(`() => document.querySelector('.rv-pane h2')?.textContent === 'ScenarioRunner.java' && document.querySelector('.rv-code')`, 'the second file'),
    click('.rv-l.is-add .rv-n', '29'), fill('.rv-note textarea', 'Put the run into the customer name too. Two runs of this scenario create customers with the same name.'),
    click('.rv-note [type=submit]'), until(`() => document.querySelector('.rv-note [data-rv=edit]')`, 'the saved note'),
    "document.querySelector('.rv-head').scrollIntoView(); scrollBy(0, -80)",
  ] },
  { name: 'agent-budget', hash: '#/sprint/t/4094/changes/1', h: 1250, steps: [
    click('[data-act=triage]'), click('input[name=agent][value=claude]'),
    until(`() => document.querySelector('#run-range')?.innerText.includes('3 runs') && document.querySelector('[name=checkedQuota]:enabled') && !document.querySelector('#run-blocked').textContent`, 'cost range and quota retry'),
  ] },
  { name: 'settings', hash: '#/settings', h: 970 },
  { name: 'settings-project', hash: '#/settings/project' },
  { name: 'sessions', hash: '#/agents/sessions', steps: [click('button, a', 'All')] },
  { name: 'agents', hash: '#/agents' },
  { name: 'usage', hash: '#/agents/usage', h: 1000 },
  { name: 'board', hash: '#/sprint', w: 1680, h: 1060 },
  { name: 'today', hash: '#/today', h: 1350,
    steps: [until(`() => document.body.innerText.includes('Meetings today')`, 'calendar')] },
  { name: 'ticket', hash: '#/sprint/t/4033', h: 1000 },
  { name: 'answer', hash: '#/sprint/t/4033', h: 1000,
    steps: [click('button', 'Answer'), fill('textarea[name=answer]', 'Reuse customer.read for now; a separate customer.export permission comes with DEMO-4150.')] },
  { name: 'local-tasks', hash: '#/sprint/t/4033/repos', w: 1680, h: 1250, steps: [
    click('.task-controls button:enabled', 'Run task'), click('#k-dialog button[type=submit]', 'Run'),
    until(`() => document.querySelector('.task-log')?.innerText.includes('exit 0')`, 'local test run'),
    "document.querySelector('.task-log').scrollIntoView({block:'nearest'})",
  ] },
  { name: 'ticket-repos', hash: '#/sprint/t/4094/repos', w: 1680, h: 1150 },
  { name: 'fix-build', hash: '#/sprint/t/4094', steps: [click('button', 'Fix the failing build with subagents'),
    until(`() => document.querySelector('#k-dialog[open]')`, 'the start dialog')] },
  { name: 'test-plan', hash: '#/sprint/t/4094/tests', h: 1500 },
  { name: 'search', hash: '#/sprint', steps: [`dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))`,
    until(`() => document.querySelector('#palette').open`, 'the palette'), fill('#pq', 'reconnect'), until(`() => document.querySelector('#pl .search-heading')`, 'search results')] },
  { name: 'prs', hash: '#/sprint/prs', h: 760 },
  { name: 'pr-review', hash: '#/sprint/prs/orders-service/221', h: 760 },
  { name: 'production', hash: '#/sprint/findings', h: 1100, steps: [
    until(`() => { const row = [...document.querySelectorAll('main .k-list-row')].find(el => el.innerText.includes('OrderMissingException')); row?.querySelector('button').click(); return !!row; }`, 'the new error'),
    until(`() => document.querySelector('.prod-error h3')?.innerText.includes('OrderMissingException')`, 'its card'),
    click('[data-act=prod-investigate]'), click('input[name=agent][value=claude]'), click('[name=checkedQuota]:enabled'), click('#k-dialog [type=submit]:enabled'),
    until(`() => document.querySelector('.prod-error')?.innerText.includes('Suggested fix:')`, 'the answer'),
  ] },
  { name: 'standup', hash: '#/sprint/standup', h: 1000 },
  { name: 'flow', hash: '#/sprint/flow', h: 860 },
  { name: 'plan-sprint', hash: '#/sprint', steps: [click('[data-act=newsprint]'), pick('select[name=pickSprint]', 'Sprint 58')] },
];

export async function devtools(port) {
  if (!browser) throw new Error('No Edge or Chrome found; set HQ_DEMO_BROWSER to a Chromium browser.');
  const profile = mkdtempSync(join(tmpdir(), 'hq-demo-browser-'));
  const proc = spawn(browser, ['--headless=new', '--disable-back-forward-cache', '--disable-background-timer-throttling', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
  let target;
  for (let i = 0; i < 100 && !target; i++) {
    await sleep(200);
    target = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json()).then(l => l.find(t => t.type === 'page')).catch(() => null);
  }
  if (!target) { proc.kill(); throw new Error(`${browser} did not open its DevTools port`); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const pending = new Map();
  let seq = 0;
  const waiting = new Map(), errors = [];
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.description ?? a.value).join(' '));
    if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); } else { waiting.get(m.method)?.(); waiting.delete(m.method); }
  };
  const next = event => new Promise(resolve => waiting.set(event, resolve));
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, m => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
  const run = async expression => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true });
    if (r.exceptionDetails) throw new Error([r.exceptionDetails.exception?.description ?? r.exceptionDetails.text, ...errors].join('\n'));
    return r.result.value;
  };
  await send('Page.enable');
  await send('Runtime.enable');
  const open = async url => { const load = next('Page.loadEventFired'); await send('Page.navigate', { url }); await load; };
  // Edge's first process hands over to others and exits, so killing it leaves them holding the profile: ask the browser to close.
  const close = async () => {
    await Promise.race([send('Browser.close').catch(() => {}), sleep(5000)]);
    ws.close();
    proc.kill();
    await sleep(500);
    // On a busy computer Edge can hold its profile for a minute; a folder left in the temp folder is no reason to fail.
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(e => console.warn(`Browser profile not deleted: ${e.message}`));
  };
  return { send, run, open, close, errors };
}

export async function shoot(base, outDir, only = [], verify = false) {
  for (const name of only) if (!SHOTS.some(s => s.name === name)) throw new Error('Unknown screen ' + name + '. Choose from ' + SHOTS.map(s => s.name).join(', '));
  const failures = [];
  const page = await devtools(9333);
  try {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    mkdirSync(outDir, { recursive: true });
    for (const s of SHOTS.filter(s => !only.length || only.includes(s.name))) {
      page.errors.length = 0;
      await page.send('Emulation.setDeviceMetricsOverride', { width: s.w ?? 1440, height: s.h ?? 900, deviceScaleFactor: 1, mobile: false });
      for (let attempt = 1; ; attempt++) {
        try {
          await page.open('about:blank');
          await page.open(base + s.hash);
          await page.run(loaded);
          await page.run(`document.head.insertAdjacentHTML('beforeend', '<style>.k-toasts{display:none!important}</style>')`);
          for (const step of s.steps ?? []) await page.run(step);
          break;
        } catch (e) {
          if (attempt === 2) throw new Error(s.name + ": " + e.message);
          console.log(`${s.name}: ${e.message.split('\n')[0]}; trying again`);
        }
      }
      await sleep(1500);
      const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(outDir, `${s.name}.png`), Buffer.from(data, 'base64'));
      if (verify) {
        if (await page.run('!document.querySelector("main")?.innerText.trim() || !!document.querySelector("main .k-skel")')) page.errors.push('Empty or unfinished screen');
        if (page.errors.length) failures.push(s.name + ' ' + page.errors.join('\n'));
      }
      console.log(`saved ${s.name}.png`);
    }
    if (failures.length) throw new Error('Failed screens: ' + failures.join('\n'));
  } finally {
    await page.close();
  }
}
