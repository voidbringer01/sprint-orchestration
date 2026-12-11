import system from './system.mjs';
import settings from './settings.mjs';
import sprint from './sprint.mjs';
import planning from './planning.mjs';
import sessions from './sessions.mjs';
import repos from './repos.mjs';
import prs from './prs.mjs';
import tracker from './tracker.mjs';

export const ROUTE_GROUPS = [system, settings, sprint, planning, sessions, repos, prs, tracker];
