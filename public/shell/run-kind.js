export const writes = kind => ['implement', 'fixbuild', 'rework'].includes(kind);
/** Runs that belong to a page and not to a ticket. */
export const ownPage = kind => ['standup', 'guide', 'investigate'].includes(kind);
