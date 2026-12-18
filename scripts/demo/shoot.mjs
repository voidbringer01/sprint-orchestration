import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BROWSERS = [process.env.HQ_DEMO_BROWSER, 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'];
const sleep = ms => new Promise(r => setTimeout(r, ms));

const until = (test, what) => `(async () => {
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
  { name: 'settings', hash: '#/settings' },
  { name: 'settings-project', hash: '#/settings/project' },
  { name: 'sessions', hash: '#/agents/sessions', steps: [click('button, a', 'All')] },
  { name: 'agents', hash: '#/agents' },
  { name: 'usage', hash: '#/agents/usage', h: 1000 },
  { name: 'board', hash: '#/sprint', w: 1680, h: 1250 },
  { name: 'today', hash: '#/today' },
  { name: 'ticket', hash: '#/sprint/t/4033', h: 1000 },
  { name: 'answer', hash: '#/sprint/t/4033', h: 1000,
    steps: [click('button', 'Answer'), fill('textarea[name=answer]', 'Reuse customer.read for now; a separate customer.export permission comes with DEMO-4150.')] },
  { name: 'local-tasks', hash: '#/sprint/t/4033/repos', w: 1680, h: 1250, steps: [
    click('.task-controls button:enabled', 'Run task'), click('#k-dialog button[type=submit]', 'Run'),
    until(`() => document.querySelector('.task-log')?.innerText.includes('exit 0')`, 'local test run'),
    "document.querySelector('.task-log').scrollIntoView({block:'nearest'})",
  ] },
  { name: 'ticket-repos', hash: '#/sprint/t/4094/repos', w: 1680, h: 1150 },
  { name: 'fix-build', hash: '#/sprint/t/4094', steps: [click('button', 'Fix the failing build with subagents')] },
  { name: 'test-plan', hash: '#/sprint/t/4094/tests', h: 1500 },
  { name: 'search', hash: '#/sprint', steps: [`dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))`,
    until(`() => document.querySelector('#palette').open`, 'the palette'), fill('#pq', 'reconnect'), until(`() => document.querySelector('#pl .search-heading')`, 'search results')] },
  { name: 'prs', hash: '#/sprint/prs', h: 760 },
  { name: 'pr-review', hash: '#/sprint/prs/orders-service/221', h: 760 },
  { name: 'standup', hash: '#/sprint/standup', h: 1000 },
  { name: 'plan-sprint', hash: '#/sprint', steps: [click('[data-act=newsprint]'), pick('select[name=pickSprint]', 'Sprint 58')] },
];

async function devtools(browser, port, profile) {
  const proc = spawn(browser, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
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
  const waiting = new Map();
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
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
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  };
  await send('Page.enable');
  const open = async url => { const load = next('Page.loadEventFired'); await send('Page.navigate', { url }); await load; };
  // Edge's first process hands over to others and exits, so killing it leaves them holding the profile: ask the browser to close.
  const close = async () => { await Promise.race([send('Browser.close').catch(() => {}), sleep(5000)]); ws.close(); proc.kill(); };
  return { send, run, open, close };
}

export async function shoot(base, outDir, only = []) {
  const browser = BROWSERS.find(b => b && existsSync(b));
  if (!browser) throw new Error('No Edge or Chrome found; set HQ_DEMO_BROWSER to a Chromium browser.');
  const profile = mkdtempSync(join(tmpdir(), 'hq-demo-browser-'));
  const page = await devtools(browser, 9333, profile);
  try {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    mkdirSync(outDir, { recursive: true });
    for (const s of SHOTS.filter(s => !only.length || only.includes(s.name))) {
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
          if (attempt === 2) throw e;
          console.log(`${s.name}: ${e.message.split('\n')[0]}; trying again`);
        }
      }
      await sleep(1500);
      const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(outDir, `${s.name}.png`), Buffer.from(data, 'base64'));
      console.log(`saved ${s.name}.png`);
    }
  } finally {
    await page.close();
    await sleep(500);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
}
