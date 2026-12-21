// Reviewer capacity of a sprint: the CODEOWNERS owners of what each open ticket's branches change, against the slots in the settings.
import { git } from '../git.mjs';
import { isDone } from '../checks.mjs';
import { CODEOWNERS_PATHS, ownersOf, parseCodeowners } from '../codeowners.mjs';
import { parseSlots, reviewCapacity } from '../capacity.mjs';

export function createCapacity({ ticketRepos, slots, today }) {
  async function changedOwners(r) {
    const { ref, baseRef } = r.state;
    if (!ref || !baseRef) return [];
    const there = (await git(r.path, ['ls-tree', '--full-tree', '--name-only', baseRef, '--', ...CODEOWNERS_PATHS])).split('\n');
    const file = CODEOWNERS_PATHS.find(p => there.includes(p));
    if (!file) return [];
    const [text, files] = await Promise.all([git(r.path, ['show', `${baseRef}:${file}`]),
      git(r.path, ['diff', '--name-only', '--no-renames', '-z', `${baseRef}...${ref}`])]);
    return ownersOf(parseCodeowners(text), files.split('\0').filter(Boolean)).map(o => o.owner);
  }
  const ownersOfTicket = async t => (await Promise.all((await ticketRepos(t)).map(r => changedOwners(r).catch(() => [])))).flat();

  return {
    async of(sprint) {
      const open = sprint.tickets.filter(t => !isDone(t));
      const owners = Object.fromEntries(await Promise.all(open.map(async t => [t.key, await ownersOfTicket(t)])));
      return reviewCapacity(sprint.tickets, { owners, slots: parseSlots(slots()), release: sprint.end ?? null, today: today() });
    },
  };
}
