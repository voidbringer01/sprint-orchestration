export const writes = kind => ['implement', 'fixbuild', 'rework'].includes(kind);
/** Runs that belong to a page and not to a ticket. */
export const ownPage = kind => ['standup', 'guide', 'investigate'].includes(kind);
/** The key of runs about a pull request that belongs to no ticket: "<repo>-PR<id>". */
export const isPrKey = key => /-PR\d+$/.test(key ?? '');
