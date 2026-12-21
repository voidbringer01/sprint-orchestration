// A reply to the person who asked for a change, drafted once its release is confirmed. Pure.
//
// Stored as replies/<KEY>.json in the workspace:
//   { key, drafts: [{ requester, source, release: 'path of the release info' | null, text, saved: 'YYYY-MM-DD' }] }
// One draft per requester and one requester per draft: details of one person never go into another's reply, and there is
// no combined message. HQ never sends a draft; the user copies it.
const problem = (status, message) => Object.assign(new Error(message), { status });
const norm = text => String(text ?? '').replace(/\s+/g, ' ').trim();
const same = (a, b) => norm(a).toLowerCase() === norm(b).toLowerCase();
const named = (text, name) => new RegExp(`(^|[^\\p{L}\\p{N}])${norm(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'iu').test(text);

/** The ticket's drafts with this requester's draft saved, replacing an earlier one of the same person. */
export function saveDraft(old, key, input, release, today) {
  const requester = norm(input.requester).slice(0, 120), source = norm(input.source).slice(0, 500);
  const text = String(input.text ?? '').replace(/\r\n/g, '\n').trim().slice(0, 5000);
  if (!requester) throw problem(400, 'Enter who asked for it.');
  if (/[,;&/\n]|\band\b/i.test(requester)) throw problem(400, 'One requester per draft: write a separate reply for each person.');
  if (!source) throw problem(400, 'Enter where the request came from.');
  if (!text) throw problem(400, 'Enter the reply.');
  const others = (old?.drafts ?? []).filter(d => !same(d.requester, requester));
  const mixed = others.find(d => named(text, d.requester));
  if (mixed) throw problem(409, `The reply names ${mixed.requester}, who has a reply of their own. Keep each reply to one person.`);
  return { key, drafts: [...others, { requester, source, release, text, saved: today }] };
}
