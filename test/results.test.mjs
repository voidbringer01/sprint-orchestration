import test from 'node:test';
import assert from 'node:assert/strict';
import { buildResult, ticketResult } from '../lib/results.mjs';

const build = (at, state) => ({ at: `2026-12-0${at}T10:00:00.000Z`, state, failed: ['FAILURE', 'UNSTABLE', 'ABORTED'].includes(state) });

test('the first finished build of each branch, and every failed one', () => {
  const api = [build(4, 'SUCCESS'), build(3, 'FAILURE'), build(2, 'RUNNING'), build(5, 'UNSTABLE')];
  const web = [build(6, 'RUNNING'), build(3, 'SUCCESS')];
  assert.deepEqual(buildResult([api, web]), { first: { passed: 1, of: 2 }, failed: 2 }, 'a running build is not the first result');
  assert.deepEqual(buildResult([[build(1, 'RUNNING')], []]), { first: { passed: 0, of: 0 }, failed: 0 });
});

test('a ticket: sessions of every agent, tokens, models, fix run verdicts and requested changes', () => {
  const sessions = [
    { agent: 'claude', tokens: { total: 1200 }, models: ['claude-opus-5-5', 'claude-haiku-4-5'] },
    { agent: 'codex', tokens: { total: 300 }, models: ['gpt-6.3-astra'] },
    { agent: 'copilot', tokens: { total: 0 } },
  ];
  const runs = [
    { kind: 'fixbuild', ok: true, verdict: 'green', model: 'claude-sonnet-5-5' },
    { kind: 'fixbuild', ok: true, verdict: 'red', model: '' },
    { kind: 'fixbuild', ok: true },
    { kind: 'fixbuild', ok: false },
    { kind: 'review', ok: true, model: 'claude-opus-5-5' },
  ];
  const activity = [[{ what: 'changes requested' }, { what: 'commented' }, { what: 'changes requested' }], [{ what: 'approved' }]];
  assert.deepEqual(ticketResult({ sessions, runs, builds: [[build(1, 'FAILURE'), build(2, 'SUCCESS')]], activity }), {
    sessions: 3, tokens: 1500, models: ['claude-haiku-4-5', 'claude-opus-5-5', 'claude-sonnet-5-5', 'gpt-6.3-astra'],
    builds: { first: { passed: 0, of: 1 }, failed: 1 }, fixRuns: { passed: 1, failed: 1, waiting: 1 }, changesRequested: 2,
  });
});

test('without CI or a code host their numbers are not available, not zero', () => {
  const r = ticketResult({ sessions: [] });
  assert.equal(r.builds, null);
  assert.equal(r.changesRequested, null);
  assert.deepEqual([r.sessions, r.tokens, r.models], [0, 0, []]);
});
