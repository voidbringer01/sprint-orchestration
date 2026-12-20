/** The sections of a brief as a local plan names them. */
export const labels = { problem: 'Problem', who: 'Who', success: 'Success measure', scope: 'Out of scope', risk: 'Risk', impact: 'Code impact' };

export function brief(idea, draft) {
  const parts = [draft?.story || idea.problem || idea.evidence];
  if (draft?.repos.length) parts.push('Repositories: ' + draft.repos.join(', '));
  for (const [key, label] of Object.entries(labels)) {
    if (idea[key] && idea[key] !== parts[0]) parts.push(label + '\n' + idea[key]);
  }
  for (const q of idea.questions) parts.push(q.question + '\n' + (q.answer || 'Unanswered'));
  return parts.join('\n\n');
}
