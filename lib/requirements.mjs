// What a review checks one by one: the acceptance criteria of a ticket with their "Must exclude" lines, and what the agent answered for each (pure).
// asked = { source: 'plan' | 'ticket', scope, items: [text], error }: scope = the plan's Goal and Acceptance criteria as a hash, null without a plan.
import { parseCriteria, placeOf, planScope, SEVERITIES } from './parse.mjs';

const STATUS = ['not met', 'cannot tell', 'met'];
const str = v => String(v ?? '').trim();
const listOf = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);

/** A tracker's description, Markdown or Jira markup, with its headings and lists as a plan has them. */
function asPlan(text) {
  const wiki = /^h[1-6]\.\s/m.test(text);
  return (wiki ? text.replace(/^([*#-]+)\s+/gm, (_, marks) => `${'  '.repeat(marks.length - 1)}- `).replace(/^h[1-6]\.\s+/gm, '## ') : text.replace(/^#{1,6}\s+/gm, '## '))
    .replace(/^## acceptance(?: criteria)?\s*:?\s*$/gim, '## Acceptance criteria');
}

/** What a review of the ticket asks: from its plan, or from the description its tracker has when there is no plan. */
export function requirementsOf(t, { description = '', error } = {}) {
  const criteria = !t.md ? parseCriteria(asPlan(description)) : t.criteria?.length ? t.criteria : parseCriteria(t.md).map(c => ({ ...c, exclusions: [] }));
  return { source: t.md ? 'plan' : 'ticket', scope: t.md ? planScope(t.md) : null, ...error && { error },
    items: criteria.flatMap(c => [...c.text ? [c.text] : [], ...c.exclusions.map(x => `${c.text || 'The ticket'}: must exclude ${x.text}`)]) };
}

function rowOf(text, a) {
  if (!a) return { text, status: 'cannot tell', file: '', line: null, reason: 'The agent gave no answer.' };
  const status = str(a.status).toLowerCase().replaceAll('_', ' '), row = { text, status: STATUS.includes(status) ? status : 'cannot tell', ...placeOf(a), reason: str(a.reason) };
  return row.status === 'met' && !(row.file && row.line > 0) ? { ...row, status: 'cannot tell', reason: `The agent says it is met, but names no line. ${row.reason}`.trim() } : row;
}

/** A review with the answer per requirement, what is not met first and among its findings too, so that it is fixed like them. */
export function withRequirements(review, answer, asked) {
  const given = new Map(listOf(answer?.requirements).map(a => [Number(a.n), a]));
  const rows = asked.items.map((text, i) => rowOf(text, given.get(i + 1))).sort((a, b) => STATUS.indexOf(a.status) - STATUS.indexOf(b.status));
  const unmet = rows.filter(r => r.status === 'not met').map(({ text, file, line, reason }) => ({ file, line, severity: 'major', category: 'requirement', issue: `Not met: ${text}${reason ? `\n${reason}` : ''}`, suggested_fix: '' }));
  const { source, scope, error } = asked;
  return { ...review, findings: [...unmet, ...review.findings ?? []].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity)),
    requirements: { source, scope, error, rows, notAsked: asked.items.length ? listOf(answer?.not_asked_for).map(x => ({ ...placeOf(x), change: str(x.change) })).filter(x => x.change) : [] } };
}

/** The review with why its answers may no longer hold: another commit than the one it read, or another plan. What is not known (undefined) is not compared. */
export function withStale(review, { commit, head, t }) {
  if (!review?.requirements) return review;
  const { scope } = review.requirements, stale = head && commit && !commit.startsWith(head) ? 'commit' : t && (t.md ? planScope(t.md) : null) !== scope ? 'plan' : null;
  return { ...review, requirements: { ...review.requirements, stale } };
}
