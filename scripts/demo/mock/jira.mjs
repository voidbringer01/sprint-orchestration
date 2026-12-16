import { H, now, json, day } from './common.mjs';

const ST = { todo: ['To Do', 'new'], prog: ['In Progress', 'indeterminate'], review: ['In Review', 'indeterminate'], done: ['Done', 'done'] };
const status = st => ({ name: ST[st][0], statusCategory: { key: ST[st][1] } });
const issue = (key, summary, type, st, description = null) => ({ key, fields: { summary, issuetype: { name: type, subtask: false }, status: status(st), description } });
const TRANSITIONS = [['11', 'Start progress', 'prog'], ['21', 'Send to review', 'review'], ['31', 'Done', 'done'], ['41', 'Reopen', 'todo']]
  .map(([id, name, to]) => ({ id, name, to: status(to) }));
// Long enough to pass the context file's 6000 characters, so sessions see the cut note.
const EXPORT_SPEC = `h2. Goal
A customer can ask for *all data* we keep about them (GDPR art. 15) and gets one ZIP within 24 hours.

h2. Acceptance criteria
# {{GET /customers/{id}/export}} answers 202 and starts a background job.
# The job collects profile, addresses, consents and orders, and mails a download link that expires after 7 days.
# The export is in the audit log: who asked, when, which files.
# A second request while one runs answers 409.

h2. Field mapping
||File||Field||Source||Notes||
${Array.from({ length: 120 }, (_, i) => `|${['profile', 'addresses', 'consents', 'orders', 'payments'][i % 5]}.json|field_${String(i + 1).padStart(2, '0')}|${['customer-service', 'orders-service', 'billing-service'][i % 3]}|${i % 7 ? 'as stored' : 'masked: only the last four digits'}|`).join('\n')}

h2. Out of scope
* Deleting the data (DEMO-4061 follows up).
* Exports for other people than the customer.

{panel:title=Open}Which permission guards the export? See the wiki page "Customer data export: specification".{panel}`;
const seedActive = () => [
  issue('DEMO-4109', 'Order stuck after a second payment callback', 'Bug', 'done'),
  issue('DEMO-4094', 'Event consumers → events-lib 2.4', 'Task', 'review', `h3. Why
events-lib 2.4 fixes the consumer that stops after a broker restart ({{EventConsumer#reconnect}}).

h3. Scope
* orders-service
* billing-service
* inventory-service
* notification-service

{code:xml}<artifactId>events-lib</artifactId>
<version>2.4.0</version>{code}`),
  issue('DEMO-4033', 'Export a customer\'s data on request', 'Story', 'prog', EXPORT_SPEC),
  issue('DEMO-4122', 'Test simulators create their own customers', 'Story', 'prog'),
  issue('DEMO-4123', 'Edit and delete public holidays', 'Story', 'todo'),
  issue('DEMO-4061', 'Distributed tracing for all services', 'Story', 'todo'),
  issue('DEMO-4131', 'Holiday import fails for leap years', 'Bug', 'todo'),
];
const jiraTime = t => new Date(t).toISOString().replace('Z', '+0000');
const SAM = { accountId: 'me', displayName: 'Sam Demo' }, ADA_J = { accountId: 'ada', displayName: 'Ada Lovelace' };
const LINUS_J = { accountId: 'linus', displayName: 'Linus Example' }, GRACE_J = { accountId: 'grace', displayName: 'Grace Hopper' };
const seedNext = () => [
  issue('DEMO-4150', 'Show the export history on the customer page', 'Story', 'todo'),
  issue('DEMO-4151', 'Rate-limit the export endpoint', 'Task', 'todo'),
  issue('DEMO-4158', 'Invoice PDF misses the VAT number', 'Bug', 'todo'),
];
const seedWorklogs = () => [
  { key: 'DEMO-4033', id: '900', author: SAM, started: jiraTime(day(0, '00:05')), timeSpentSeconds: 1800 },
  // A teammate's time on the same ticket today: the Log work draft must not take it off mine.
  { key: 'DEMO-4033', id: '901', author: ADA_J, started: jiraTime(day(0, '07:30')), timeSpentSeconds: 3600 },
  // The day the tracker contract kit asks about.
  { key: 'DEMO-4033', id: '902', author: SAM, started: '2026-12-01T09:00:00.000+0000', timeSpentSeconds: 5400 },
];
const seedComments = () => ({
  'DEMO-4033': [
    { id: '10501', author: GRACE_J, created: jiraTime(now - 26 * H), body: 'The button design is on the wiki page; the spinner is fine.' },
    { id: '10502', author: ADA_J, created: jiraTime(now - 3 * H), body: '[~accountid:me] legal wants consents in the export as well. Can you confirm the ZIP layout with them before the review?' },
  ],
  'DEMO-4094': [{ id: '10480', author: LINUS_J, created: jiraTime(now - 18 * H), body: 'billing-service still fails ReconnectIT on the branch build, see build #18.' }],
});
const TYPES = [['10001', 'Story'], ['10002', 'Task'], ['10004', 'Bug'], ['10003', 'Sub-task', true]].map(([id, name, subtask = false]) => ({ id, name, subtask }));
let ACTIVE, NEXT, WORKLOGS, COMMENTS, CREATED, nextKey = 4200;
export function reset() {
  [ACTIVE, NEXT, WORKLOGS, COMMENTS, CREATED] = [seedActive(), seedNext(), seedWorklogs(), seedComments(), []];
}
reset();
export const state = () => ({ issues: [...ACTIVE, ...NEXT, ...CREATED].map(i => ({ key: i.key, status: i.fields.status.name })), comments: COMMENTS, worklogs: WORKLOGS, created: CREATED });

export function handle(url, init) {
  const p = url.pathname;
  if (p === '/rest/api/2/search/jql') {
    const words = [...url.searchParams.get('jql').matchAll(/summary ~ "([^"]+)"/g)].map(m => m[1].toLowerCase());
    return json({ issues: [...ACTIVE, ...NEXT, ...CREATED].filter(i => words.every(w => i.fields.summary.toLowerCase().includes(w))) });
  }
  if (p.startsWith('/rest/agile/1.0/issue/')) {
    const i = [...ACTIVE, ...NEXT, ...CREATED].find(x => x.key === p.split('/').pop());
    if (!i) return json({ errorMessages: ['Unknown issue'] }, 404);
    const sprint = CREATED.includes(i) ? null : { name: NEXT.includes(i) ? 'DEMO Sprint 58' : 'DEMO Sprint 57' };
    return json({ ...i, fields: { ...i.fields, sprint } });
  }
  if (p === '/rest/api/2/myself') return json({ displayName: 'Sam Demo', accountId: 'me' });
  if (p === '/rest/agile/1.0/board') return json({ values: url.searchParams.get('type') === 'kanban' ? [{ id: 8, name: 'DEMO Kanban', type: 'kanban' }] : [{ id: 7, name: 'DEMO board', type: 'scrum' }] });
  if (p === '/rest/agile/1.0/board/7') return json({ id: 7, name: 'DEMO board', type: 'scrum' });
  if (p === '/rest/agile/1.0/board/8') return json({ id: 8, name: 'DEMO Kanban', type: 'kanban' });
  if (p === '/rest/agile/1.0/board/8/issue') return json({ issues: [...ACTIVE, ...NEXT, ...CREATED] });
  if (p === '/rest/agile/1.0/board/7/sprint') return json({ values: [
    { id: 57, name: 'DEMO Sprint 57', state: 'active', startDate: day(-11), endDate: day(3, '16:00') },
    { id: 58, name: 'DEMO Sprint 58', state: 'future', startDate: day(3), endDate: day(17, '16:00') }] });
  if (p === '/rest/agile/1.0/board/7/issue') return json({ issues: [...ACTIVE, ...NEXT].map(i => {
    const comments = COMMENTS[i.key] ?? [];
    return { ...i, fields: { ...i.fields, comment: { total: comments.length, comments } } };
  }) });
  if (p === '/rest/api/2/issue/createmeta/DEMO/issuetypes') return json({ issueTypes: TYPES });
  if (p === '/rest/api/2/issue' && init?.method === 'POST') {
    const { fields } = JSON.parse(init.body), type = TYPES.find(t => t.id === fields.issuetype?.id);
    if (!fields.summary?.trim() || !type) return json({ errorMessages: [], errors: fields.summary?.trim() ? { issuetype: 'Specify a valid issue type' } : { summary: 'You must specify a summary of the issue.' } }, 400);
    const key = `DEMO-${nextKey++}`;
    CREATED.push({ key, fields: { summary: fields.summary, issuetype: { name: type.name, subtask: type.subtask }, status: status('todo'), description: fields.description ?? null } });
    return json({ id: String(20000 + CREATED.length), key, self: `https://tracker.example.com/rest/api/2/issue/${key}` }, 201);
  }
  let m = /^\/rest\/agile\/1\.0\/sprint\/(\d+)\/issue$/.exec(p);
  if (m) return json({ issues: m[1] === '57' ? ACTIVE : NEXT });
  m = /^\/rest\/api\/2\/issue\/([\w-]+)(\/\w+)?$/.exec(p);
  if (m) {
    const i = [...ACTIVE, ...NEXT, ...CREATED].find(x => x.key === m[1]);
    if (!m[2]) return i ? json(i) : json({ errorMessages: ['Issue does not exist'] }, 404);
    if (!i) return json({ errorMessages: ['Issue does not exist or you do not have permission to see it.'] }, 404);
    if (m[2] === '/transitions') {
      const offered = TRANSITIONS.filter(t => t.to.name !== i.fields.status.name);
      if (init?.method !== 'POST') return json({ transitions: offered });
      const to = offered.find(t => t.id === JSON.parse(init.body).transition?.id)?.to;
      if (!to) return json({ errorMessages: [`Transition id is not valid for this issue (${i.fields.status.name}).`], errors: {} }, 400);
      i.fields.status = to;
      return new Response(null, { status: 204 });
    }
    if (m[2] === '/worklog') {
      if (!init?.method || init.method === 'GET') return json({ worklogs: WORKLOGS.filter(w => w.key === m[1]) });
      const sent = JSON.parse(init.body);
      WORKLOGS.push({ key: m[1], id: String(900 + WORKLOGS.length), author: SAM, ...sent });
      return json(WORKLOGS.at(-1), 201);
    }
    if (m[2] === '/comment') {
      if (init?.method !== 'POST') return json({ comments: COMMENTS[i.key] ?? [], total: (COMMENTS[i.key] ?? []).length });
      const list = COMMENTS[i.key] ??= [];
      list.push({ id: String(10600 + Object.values(COMMENTS).flat().length), author: SAM, created: jiraTime(Date.now()), body: JSON.parse(init.body).body });
      return json(list.at(-1), 201);
    }
  }
  return null;
}

