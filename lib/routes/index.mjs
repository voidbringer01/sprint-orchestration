import system from './system.mjs';
import settings from './settings.mjs';
import sprint from './sprint.mjs';
import planning from './planning.mjs';
import sessions from './sessions.mjs';
import repos from './repos.mjs';
import prs from './prs.mjs';
import tracker from './tracker.mjs';
import wiki from './wiki.mjs';
import today from './today.mjs';
import projects from './projects.mjs';
import findings from './findings.mjs';
import prodErrors from './prod-errors.mjs';
import mcp from './mcp.mjs';
import workflow from './workflow.mjs';
import pipeline from './pipeline.mjs';

export const ROUTE_GROUPS = [system, settings, sprint, planning, sessions, repos, prs, tracker, wiki, today, mcp, workflow, pipeline, findings, prodErrors, projects];
