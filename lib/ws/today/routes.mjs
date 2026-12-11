const withTimeout = (promise, ms) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms).unref?.()),
]);

const recent = new WeakMap(); // workspace module -> { key, at, s, run }: its last summary and the one running
const RECENT_MS = 5 * 60_000, IMPATIENT_MS = 300;

/** A slow source (a remote service can take seconds) must not hold Today up: with a recent answer at hand it is shown after 300 ms, and the run goes on for the next poll. */
function summaryOf(mod, ctx, ms) {
  const key = JSON.stringify(ctx.settings ?? null);
  let r = recent.get(mod);
  if (r?.key !== key) recent.set(mod, r = { key });
  r.run ??= Promise.resolve().then(() => mod.summary(ctx))
    .then(s => Object.assign(r, { at: Date.now(), s }).s)
    .finally(() => { r.run = null; });
  const fallback = r.at && Date.now() - r.at < RECENT_MS ? r.s : undefined;
  if (fallback === undefined) return withTimeout(r.run, ms);
  return Promise.race([r.run, new Promise(ok => setTimeout(() => ok(fallback), IMPATIENT_MS).unref?.())]);
}

export async function aggregate(modules, ctx, ms = 2000) {
  const entries = await Promise.all(Object.entries(modules).map(async ([id, mod]) => {
    if (!mod.summary) return [id, { ok: true, waiting: [], counts: {}, jobs: [] }];
    try {
      const s = await summaryOf(mod, ctx, ms);
      return [id, { ok: true, waiting: s?.waiting ?? [], counts: s?.counts ?? {}, jobs: s?.jobs ?? [], ...(s?.card ? { card: s.card } : {}) }];
    } catch (e) {
      return [id, { ok: false, error: e.message }];
    }
  }));
  const workspaces = Object.fromEntries(entries);
  const tag = (list, id) => list.map(x => ({ ...x, workspace: id }));
  const waiting = entries.flatMap(([id, s]) => (s.ok ? tag(s.waiting, id) : []))
    .sort((a, b) => String(a.since ?? '9').localeCompare(String(b.since ?? '9')));
  const jobs = entries.flatMap(([id, s]) => (s.ok ? tag(s.jobs, id) : []));
  return { at: new Date().toISOString(), workspaces, waiting, jobs };
}
