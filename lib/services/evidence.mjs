import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { digest } from './task-commands.mjs';
import { parseCriteria } from '../parse.mjs';
import { git } from '../git.mjs';
import { randomUUID } from 'node:crypto';
import { execFileOff } from '../offthread.mjs';

const snapshot = t => digest([t.md, t.testPlan]);

export function criteriaOf(md = '') {
  return parseCriteria(md ?? '').map(c => c.text).filter(Boolean);
}

function caseResult(entry, receipt, freshness) {
  if (freshness !== 'current' || !entry.source?.trim() || !receipt || receipt.id !== entry.run ||
      receipt.head !== entry.head || receipt.repo !== entry.repo || receipt.task !== 'test' || receipt.casesIncomplete) return 'unknown';
  const matches = receipt.cases?.filter(c => c.name === entry.test);
  if (matches?.length !== 1) return 'unknown';
  return matches[0].passed === false ? 'failed' : matches[0].passed === true ? 'passed' : 'unknown';
}

const binding = e => digest([e.linkId, e.revision, e.criterion, e.test, e.source, e.run, e.repo, e.head]);

// A case proves only its own result. Coverage requires a separate review of this exact link.
export function assertionVerdict(entry, receipt, freshness, exclusions = []) {
  const result = caseResult(entry, receipt, freshness);
  if (freshness !== 'current') return 'unknown';
  if (exclusions.some(e => e.check?.result === 'violated')) return 'unmet';
  if (!entry.review?.reason || entry.review.binding !== binding(entry)) return 'unknown';
  if (result === 'failed') return 'unmet';
  if (exclusions.some(e => e.check?.result !== 'clear')) return 'unknown';
  return result === 'passed' && receipt.state === 'passed' ? 'met' : 'unknown';
}

async function sourceLine(cwd, entry) {
  const match = /^([^:\\]+):([1-9]\d*)$/.exec(entry.source);
  if (!cwd || !match || !/^[a-f0-9]{40,64}$/.test(entry.head) || match[1].split('/').some(p => !p || p === '..' || p === '.')) return false;
  const content = await git(cwd, ['cat-file', 'blob', entry.head + ':' + match[1]], { maxBuffer: 2 ** 20 }).catch(() => '');
  return !content.includes('\0') && content.split('\n')[Number(match[2]) - 1]?.trim();
}

// A caller posting to localhost cannot supply the desktop user's decision.
// Keep all ticket and repository text out of the PowerShell command.
async function confirmCoverage(message) {
  const script = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd()))
[System.Windows.Forms.MessageBox]::Show($text, 'Sprint HQ - Verify coverage', 'YesNo', 'Question', 'Button2').ToString()`;
  const result = await execFileOff('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, timeout: 120000 }, Buffer.from(message).toString('base64')).catch(() => null);
  return result?.stdout.trim() === 'Yes';
}

export function createEvidence({ dir, tasks, enabled, httpError, confirm = confirmCoverage }) {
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
      return { ...entry, freshness, result: caseResult(entry, receipt, freshness), binding: binding(entry),
        assertion: assertionVerdict(entry, receipt, freshness, exclusions) };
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
    const entry = { linkId: randomUUID(), criterion: field('criterion'), test: field('test'), source: field('source'),
      revision: data.revision, run: receipt.id, repo: receipt.repo, head: receipt.head, state: receipt.state };
    const entries = load(t).filter(e => e.criterion !== entry.criterion || e.test !== entry.test);
    if (entries.length >= 200) throw httpError(409, 'This ticket already has 200 evidence links.');
    return persist(t, [entry, ...entries]);
  }
  async function review(t, b) {
    if (!enabled()) throw httpError(409, 'Enable Local task history first.');
    const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
    if (!reason || reason.length > 400) throw httpError(400, 'Explain how this test checks the requirement.');
    const entry = (await view(t))?.entries.find(e => e.binding === b.binding);
    if (!entry || !criteriaOf(t.md).includes(entry.criterion)) throw httpError(409, 'Select a current plan criterion.');
    const { repos } = await tasks.list(t);
    const repo = repos.find(r => r.name === entry.repo);
    const line = await sourceLine(repo?.cwd, entry);
    if (!line) throw httpError(409, 'Cite an existing nonempty source line at the tested commit, such as tests/export.js:42.');
    if (entry.review || entry.result === 'unknown')
      throw httpError(409, 'Refresh and select a current, unreviewed TAP case.');
    const quote = value => JSON.stringify(value);
    const message = [t.key + ' · ' + entry.repo + ' @ ' + entry.head, 'Requirement ' + quote(entry.criterion),
      'Test ' + quote(entry.test), quote(entry.source) + ' · ' + quote(line.slice(0, 500)) + (line.length > 500 ? '…' : ''),
      'Reviewer explanation ' + quote(reason), 'Have you checked the source and verified that this test covers this requirement?'].join('\n\n');
    if (!await confirm(message)) throw httpError(409, 'Desktop confirmation was declined or unavailable. Coverage remains unknown.');
    const data = await view(t);
    const current = data?.entries.find(e => e.binding === b.binding);
    if (!current || current.result === 'unknown') throw httpError(409, 'Refresh and select a current, unique TAP case.');
    const entries = load(t);
    const saved = entries.find(e => binding(e) === b.binding);
    if (!saved || saved.review) throw httpError(409, 'This link changed. Refresh first.');
    saved.review = { binding: b.binding, reason, at: new Date().toISOString() };
    return persist(t, entries);
  }
  function persist(t, entries) {
    mkdirSync(dir, { recursive: true });
    const path = file(t);
    writeFileSync(path + '.tmp', JSON.stringify(entries));
    renameSync(path + '.tmp', path);
    return { saved: true };
  }
  return { view, save, review };
}
