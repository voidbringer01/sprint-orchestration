// Queue logic of a review session. Pure, so it is unit-tested without the UI.
const keyOf = (entry) => `${entry.collectionId}/${entry.itemId}`;

export const startSession = (queue) => ({ queue: [...queue], index: 0, revealed: false, log: [], requeued: [] });
export const currentEntry = (s) => s.queue[s.index] || null;
export const isFinished = (s) => s.index >= s.queue.length;
export const reveal = (s) => ({ ...s, revealed: true });

// Drops the current entry (its item was deleted or moved away during the session).
export const skip = (s) => ({ ...s, queue: s.queue.filter((_, i) => i !== s.index), revealed: false });

export function rate(s, rating, at) {
  const entry = currentEntry(s);
  if (!entry) return s;
  const key = keyOf(entry);
  // "Again" brings the item back once more at the end of this session.
  const requeue = rating === 'again' && !s.requeued.includes(key);
  return {
    queue: requeue ? [...s.queue, entry] : s.queue,
    index: s.index + 1,
    revealed: false,
    log: [...s.log, { ...entry, rating, at, requeue }],
    requeued: requeue ? [...s.requeued, key] : s.requeued,
  };
}

export function undo(s) {
  const last = s.log.at(-1);
  if (!last) return s;
  const tail = s.queue.at(-1);
  const dropTail = last.requeue && tail && keyOf(tail) === keyOf(last);
  return {
    queue: dropTail ? s.queue.slice(0, -1) : s.queue,
    index: s.index - 1,
    revealed: false,
    log: s.log.slice(0, -1),
    requeued: last.requeue ? s.requeued.filter((k) => k !== keyOf(last)) : s.requeued,
  };
}

export function summary(s) {
  const final = new Map();
  for (const entry of s.log) final.set(keyOf(entry), entry.rating);
  const counts = { total: final.size, again: 0, hard: 0, good: 0, easy: 0 };
  for (const rating of final.values()) counts[rating]++;
  return counts;
}
