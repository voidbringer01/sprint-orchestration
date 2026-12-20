const finished = b => b.state === 'SUCCESS' || b.failed;

/** Builds of each ticket branch, oldest first or not: [[{ at, state, failed }]] → the first finished build per branch and how many failed. */
export function buildResult(branches) {
  const firsts = branches.map(list => list.filter(finished).toSorted((a, b) => a.at.localeCompare(b.at))[0]).filter(Boolean);
  return { first: { passed: firsts.filter(b => !b.failed).length, of: firsts.length }, failed: branches.flat().filter(b => b.failed).length };
}

/**
 * What agent work on one ticket produced, as plain numbers. builds = null when CI is not set up, activity = null when the
 * code host is not; activity is one list of PR events ({ what }) per PR.
 */
export function ticketResult({ sessions = [], runs = [], builds = null, activity = null }) {
  const fixes = runs.filter(r => r.kind === 'fixbuild' && r.ok);
  return {
    sessions: sessions.length,
    tokens: sessions.reduce((sum, s) => sum + (s.tokens?.total ?? 0), 0),
    models: [...new Set([...sessions.flatMap(s => s.models ?? []), ...runs.map(r => r.model).filter(Boolean)])].sort(),
    builds: builds && buildResult(builds),
    fixRuns: { passed: fixes.filter(r => r.verdict === 'green').length, failed: fixes.filter(r => r.verdict === 'red').length, waiting: fixes.filter(r => !r.verdict).length },
    changesRequested: activity && activity.flat().filter(a => a.what === 'changes requested').length,
  };
}
