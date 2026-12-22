/** What the fake agents answer to HQ's standup prompt (lib/prompts.mjs), else null. */
export function standupAnswer(prompt, how = 'ok') {
  if (!prompt.startsWith('Reword my notes for today\'s standup')) return null;
  if (how === 'prose') return 'Your standup sounds fine to me, but I did not follow the format.';
  const notes = JSON.parse(/^Notes:\n(\[[\s\S]*?^\])/m.exec(prompt)[1]);
  return JSON.stringify({ tickets: notes.map(({ key, status, next, waiting }) => ({ key, status: `Demo wording: ${status}`, next, waiting })) });
}
