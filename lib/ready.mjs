export function readyCheck(draft) {
  const findings = [];
  const error = text => findings.push({ level: 'error', text });
  const criteria = String(draft.criteria ?? '').trim();
  if (!draft.title?.trim() || !draft.story?.trim()) error('Add a title and user story.');
  if (!criteria) error('Add acceptance criteria.');
  else if (!/\bgiven\b[\s\S]+\bwhen\b[\s\S]+\bthen\b\s+\S/i.test(criteria)) error('Use Given, When and Then in the acceptance criteria.');
  if (draft.size === 'XL') error('Split this XL ticket into smaller tickets.');
  else if (!['S', 'M', 'L'].includes(draft.size)) error('Choose a size.');
  if (!draft.repos?.length || !draft.impact?.trim()) error('Identify the affected repositories and describe the code impact.');
  if (draft.questions?.some(q => !q.answer?.trim())) error('Answer the open questions.');
  for (const line of [draft.story, criteria]) {
    const vague = line?.match(/\b(fast|better|easy|etc)\b/i);
    if (vague && !/\d/.test(line)) {
      findings.push({ level: 'warning', text: 'Replace “' + vague[0] + '” with a measurable outcome.' });
      break;
    }
  }
  return findings;
}
