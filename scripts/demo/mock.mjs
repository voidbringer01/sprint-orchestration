// Loaded with node --import into the demo server: Bitbucket, Jenkins, Jira, GitHub, Confluence, Sentry, Grafana and an ICS calendar answer with made-up data, nothing leaves the machine.
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import * as bitbucket from './mock/bitbucket.mjs';
import * as jenkins from './mock/jenkins.mjs';
import * as github from './mock/github.mjs';
import * as jira from './mock/jira.mjs';
import * as confluence from './mock/confluence.mjs';
import * as calendar from './mock/calendar.mjs';
import * as sentry from './mock/sentry.mjs';
import * as grafana from './mock/grafana.mjs';
import { json } from './mock/common.mjs';

const realFetch = globalThis.fetch;

const FAKED = { 'api.github.com': github, 'api.bitbucket.org': bitbucket, 'jenkins.example.com': jenkins, 'tracker.example.com': jira, 'wiki.example.com': confluence, 'calendar.example.com': calendar, 'sentry.io': sentry, 'grafana.example.com': grafana };
const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]'];
export const unanswered = [], writes = [], faults = [];

export function reset() {
  for (const fake of Object.values(FAKED)) fake.reset();
  faults.length = 0; unanswered.length = 0;
}

export const state = async () => ({ bitbucket: await bitbucket.state(), jira: jira.state(), jenkins: jenkins.state(), confluence: confluence.state(), faults });
export const finishBuild = jenkins.finish;

export function addFault({ host, method = null, path = null, answer } = {}) {
  if (!FAKED[host]) throw new Error(`host is one of ${Object.keys(FAKED).join(', ')}`);
  if (!(Number.isInteger(answer) && answer >= 400 && answer < 600) && !['down', 'timeout', 'html'].includes(answer)) throw new Error("answer is an HTTP error status, 'down', 'timeout' or 'html'");
  if (path && !path.startsWith('/')) throw new Error('path is the start of a pathname, e.g. /rest/api/2/issue');
  faults.push({ host, method: method?.toUpperCase() ?? null, path, answer });
}

function faulted(answer, signal = AbortSignal.timeout(60_000)) {
  if (answer === 'down') throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) });
  if (answer === 'html') return new Response('<!DOCTYPE html><html><body><h1>Sign in</h1></body></html>', { headers: { 'content-type': 'text/html' } });
  if (answer === 'timeout') return new Promise((_, fail) => signal.aborted ? fail(signal.reason) : signal.addEventListener('abort', () => fail(signal.reason), { once: true }));
  return json({ message: `Demo fault: HTTP ${answer}`, errorMessages: [`Demo fault: HTTP ${answer}`] }, answer);
}

const asJson = text => { try { return JSON.parse(text); } catch { return text; } };
function logWrite(url, method, body, status) {
  writes.push({ seq: writes.length + 1, at: new Date().toISOString(), method, host: url.host, path: url.pathname + url.search, body: body == null ? null : asJson(String(body)), status });
  // Only the demo server keeps a file: a test run may have HQ_WORKSPACE pointing at someone's real workspace.
  if (!process.env.HQ_MOCK_PORT) return;
  try { appendFileSync(join(process.env.HQ_WORKSPACE, '.config', 'mock-writes.jsonl'), JSON.stringify(writes.at(-1)) + '\n'); }
  catch (e) { console.log('[mock] could not keep the write log:', e.message); }
}

globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input.url), method = (init?.method ?? 'GET').toUpperCase();
  const fake = FAKED[url.host];
  if (!fake && LOOPBACK.includes(url.hostname)) return realFetch(input, init);
  if (!fake) { console.log('[mock] refused', method, url.href); throw new TypeError('fetch failed', { cause: new Error(`the demo never calls ${url.host}`) }); }
  const fault = faults.find(f => f.host === url.host && (!f.method || f.method === method) && (!f.path || url.pathname.startsWith(f.path)));
  let res = null;
  try { res = fault ? null : await fake.handle(url, init); }
  catch (e) { if (method !== 'GET') logWrite(url, method, init?.body, `the fake threw: ${e.message}`); throw e; }
  if (method !== 'GET' && !fake.reads?.(url)) logWrite(url, method, init?.body, fault ? fault.answer : res?.status ?? 404);
  if (fault) return faulted(fault.answer, init?.signal);
  if (res === null) { unanswered.push(`${method} ${url.href}`); console.log('[mock] unanswered', unanswered.at(-1)); return new Response('', { status: 404 }); }
  return res;
};
