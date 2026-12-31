// What a security review answered, as findings like those of any review (pure). Who could attack, how and what it leads to become part of
// the text of a finding, so that the review screen, the inbox and a session show them without knowing about this kind.
import { jsonIn, parseFindings } from './parse.mjs';

const str = v => String(v ?? '').trim();

/** { summary, findings } as parseFindings gives them; one that names no attacker or no way to use it is marked as unproven. */
export function parseSecurity(text) {
  const answer = jsonIn(text);
  if (!Array.isArray(answer?.findings)) return null;
  const findings = answer.findings.map(f => {
    if (!f?.issue) return f;
    const who = str(f.attacker), how = str(f.attack), proven = who && how, impact = str(f.impact);
    return { ...f, category: proven ? 'security' : 'security, unproven',
      issue: [str(f.issue), who && `Who: ${who}`, how && `How: ${how}`, impact && `Impact: ${impact}`, !proven && 'Unproven: the agent did not say who could use this and how.'].filter(Boolean).join('\n') };
  });
  return parseFindings(JSON.stringify({ ...answer, findings }));
}

/** The agent review of a change (or null) together with a run that reviewed its security (or none), each finding with an id of its own. */
export function withSecurity(review, run) {
  if (!run) return review;
  const own = run.review.findings.map((f, i) => ({ ...f, id: `${run.id}:${i}` }));
  return { ...review, id: `${review?.id ?? ''}+${run.id}`, total: (review?.total ?? 0) + own.length, findings: [...own, ...review?.findings ?? []], security: { at: run.finishedAt, summary: run.review.summary } };
}
