import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { workspaceDir } from '../../project.mjs';

const withTimeout = (promise, ms) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms).unref?.()),
]);

const recent = new WeakMap(); // workspace module -> { key, at, s, run }: its last summary and the one running
const RECENT_MS = 5 * 60_000, IMPATIENT_MS = 300;
const INBOX_FILE = root => join(root || workspaceDir(), '.config', 'today-inbox.json');
const defaultInbox = () => ({ done: {}, snoozeUntil: {} });

export function readInbox(root) {
  try {
    const raw = JSON.parse(readFileSync(INBOX_FILE(root), 'utf8'));
    return { done: raw?.done ?? {}, snoozeUntil: raw?.snoozeUntil ?? {} };
  } catch { return defaultInbox(); }
}

function writeInbox(root, state) {
  const file = INBOX_FILE(root);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(state, null, 2));
}

const waitingId = x => `${x.workspace ?? ''}|${x.kind ?? ''}|${x.title ?? ''}|${x.link ?? x.href ?? ''}`;
const waitingWhen = x => Date.parse(x.since ?? '') || Number.MAX_SAFE_INTEGER;
const withFields = (x, workspace) => {
  const link = x.link ?? x.href ?? null;
  return {
    ...x,
    workspace,
    kind: x.kind ?? 'session',
    link,
    ...(x.href == null && link ? { href: link } : {}),
    blocksOthers: !!x.blocksOthers,
  };
};
const visible = (x, inbox, now) => {
  const id = x.id ?? waitingId(x);
  if (inbox.done[id]) return false;
  const snooze = Date.parse(inbox.snoozeUntil[id] ?? '');
  return Number.isNaN(snooze) || snooze <= now;
};

export function updateInbox(root, patch = {}) {
  const { id, done, snoozeUntil } = patch;
  if (!id) throw new Error('Need an item id.');
  const inbox = readInbox(root);
  if (Object.hasOwn(patch, 'done')) {
    if (done == null) delete inbox.done[id];
    else inbox.done[id] = !!done;
  }
  if (Object.hasOwn(patch, 'snoozeUntil')) {
    if (snoozeUntil == null) delete inbox.snoozeUntil[id];
    else inbox.snoozeUntil[id] = new Date(snoozeUntil).toISOString();
  }
  writeInbox(root, inbox);
  return inbox;
}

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
  const inbox = readInbox(ctx?.root);
  const now = Date.now();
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
  const waiting = entries.flatMap(([id, s]) => (s.ok ? (s.waiting ?? []).map(x => withFields(x, id)) : []))
    .map(x => ({ ...x, id: x.id ?? waitingId(x) }))
    .filter(x => visible(x, inbox, now))
    .sort((a, b) => Number(!!b.blocksOthers) - Number(!!a.blocksOthers) || waitingWhen(a) - waitingWhen(b));
  const jobs = entries.flatMap(([id, s]) => (s.ok ? (s.jobs ?? []).map(x => ({ ...x, workspace: id })) : []));
  return { at: new Date().toISOString(), workspaces, waiting, jobs };
}
