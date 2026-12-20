import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { digest } from './task-commands.mjs';
import { parseCriteria } from '../parse.mjs';

const snapshot = t => digest([t.md, t.testPlan]);

export function criteriaOf(md = '') {
  return parseCriteria(md ?? '').map(c => c.text).filter(Boolean);
}

// Read only the runner's recorded assertion. Free-form observations never enter this verdict.
export function assertionVerdict(entry, receipt, freshness, exclusions = []) {
  if (freshness !== 'current' || !entry.source?.trim() || !receipt || receipt.id !== entry.run ||
      receipt.head !== entry.head || receipt.repo !== entry.repo || receipt.task !== 'test') return 'unknown';
  const matches = receipt.cases?.filter(c => c.name === entry.test);
  if (matches?.length !== 1) return 'unknown';
  if (matches[0].passed === false) return 'unmet';
  if (exclusions.some(e => e.check?.result === 'violated')) return 'unmet';
  if (exclusions.some(e => e.check?.result !== 'clear')) return 'unknown';
  return matches[0].passed === true && receipt.state === 'passed' ? 'met' : 'unknown';
}

export function createEvidence({ dir, tasks, enabled, httpError }) {
  const file = t => join(dir, digest(t.key) + '.json');
  function load(t) {
    try { return JSON.parse(readFileSync(file(t), 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  }
  async function view(t) {
    if (!enabled()) return null;
    const { repos } = await tasks.list(t);
    // Receipts are newest first. A newer failure, cancellation or in-flight run supersedes a prior pass.
    const receipts = repos.flatMap(r => {
      const seen = new Set();
      return (r.receipts ?? []).map(receipt => {
        if (seen.has(receipt.task)) return { ...receipt, freshness: 'superseded' };
        seen.add(receipt.task);
        return receipt;
      });
    }).filter(r => r.task !== 'audit' && ['passed', 'failed'].includes(r.state));
    const revision = snapshot(t);
    const entries = load(t).map(entry => {
      const receipt = receipts.find(r => r.id === entry.run);
      const freshness = entry.revision !== revision ? 'plan changed' : receipt?.freshness ?? 'unknown';
      const exclusions = t.criteria?.filter(c => c.text === entry.criterion).flatMap(c => c.exclusions) ?? [];
      return { ...entry, freshness, assertion: assertionVerdict(entry, receipt, freshness, exclusions) };
    });
    return { revision, entries, receipts, criteria: [...new Set([...criteriaOf(t.md), ...entries.map(e => e.criterion)])] };
  }
  async function save(t, b) {
    if (!enabled()) throw httpError(409, 'Enable Local task history first.');
    const data = await view(t);
    const receipt = data.receipts.find(r => r.id === b.run);
    if (data.revision !== b.revision || receipt?.freshness !== 'current')
      throw httpError(409, 'Refresh the plan and select a result for the current clean revision.');
    function field(name) {
      const text = typeof b[name] === 'string' ? b[name].trim() : '';
      if (!text || text.length > 400) throw httpError(400, 'Enter 1–400 characters for ' + name + '.');
      return text;
    }
    const entry = { criterion: field('criterion'), test: field('test'), source: field('source'),
      revision: data.revision, run: receipt.id, repo: receipt.repo, head: receipt.head, state: receipt.state };
    const entries = load(t).filter(e => e.criterion !== entry.criterion || e.test !== entry.test);
    if (entries.length >= 200) throw httpError(409, 'This ticket already has 200 evidence links.');
    mkdirSync(dir, { recursive: true });
    const path = file(t);
    writeFileSync(path + '.tmp', JSON.stringify([entry, ...entries]));
    renameSync(path + '.tmp', path);
    return { saved: true };
  }
  return { view, save };
}
