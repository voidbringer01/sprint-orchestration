const KEY = 'hq-scroll';

/** Where each entry of the browser history was scrolled to, so Back and a reload land there. */
export function scrollMemory({ history, storage, newId = () => crypto.randomUUID() }) {
  let seen = {}, shown = null;
  try { seen = JSON.parse(storage.getItem(KEY)) ?? {}; } catch { /* unreadable: start empty */ }
  return {
    entry() {
      if (!history.state?.entry) history.replaceState({ ...history.state, entry: newId() }, '');
      return history.state.entry;
    },
    leave(y) { if (shown) seen[shown] = y; },
    show(entry) { shown = entry; return seen[entry] ?? null; },
    save() { storage.setItem(KEY, JSON.stringify(seen)); },
  };
}
