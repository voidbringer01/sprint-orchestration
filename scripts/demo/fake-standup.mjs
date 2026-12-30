/** What the fake agents answer to HQ's standup, sprint review and investigation prompts (lib/prompts.mjs), else null. */
export function standupAnswer(prompt, how = 'ok') {
  if (/^.* logs an error in production: /.test(prompt)) return `Cause: The payment callback can arrive before the order is saved, so the lookup finds nothing.
Evidence: src/main/java/com/acme/orders/payment/PaymentCallback.java:41 throws when the order is missing.
Suggested fix: Retry the lookup for a few seconds before the callback fails.
Not checked: how long the save takes in production. A trace of one payment would show it.`;
  if (!/^Reword my notes for (today's standup|the sprint review)/.test(prompt)) return null;
  if (how === 'prose') return 'Your standup sounds fine to me, but I did not follow the format.';
  const notes = JSON.parse(/^Notes:\n(\[[\s\S]*?^\])/m.exec(prompt)[1]);
  return JSON.stringify({ tickets: notes.map(({ key, status, next, waiting }) => ({ key, status: `Demo wording: ${status}`, next, waiting })) });
}
