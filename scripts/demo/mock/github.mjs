import { H, iso, json } from './common.mjs';

const user = { login: 'sam-demo', name: 'Sam Demo' };
const issues = [
  [4109, 'Order stuck after a second payment callback', 'Ignore repeated payment notifications once the order is paid.'],
  [4094, 'Upgrade event consumers to events-lib 2.4', 'Consumers must reconnect after a broker restart.'],
  [4033, 'Export customer data', 'Provide a **ZIP export** of orders, addresses and consents.'],
  [4122, 'Test simulators create their own customers', 'Each simulator should create an isolated test customer.'],
  [4123, 'Edit and delete public holidays', 'Allow administrators to correct calendar entries.'],
  [4061, 'Distributed tracing for all services', 'Propagate trace IDs across all services.'],
  [4150, 'Show export history', 'List previous export requests on the customer page.'],
].map(([number, title, body]) => ({
  number, title, body, state: number === 4109 ? 'closed' : 'open',
  state_reason: number === 4109 ? 'completed' : null,
  assignees: number === 4150 ? [] : [user], labels: [{ name: number === 4109 ? 'bug' : 'enhancement' }],
}));

export function reset() { /* Read-only fixtures. */ }

export function handle({ pathname, searchParams }, init) {
  if ((init?.method ?? 'GET') !== 'GET') return null;
  if (pathname === '/user') return json(user);
  const match = /^\/repos\/([^/]+\/[^/]+)(\/issues(?:\/(\d+)(\/comments)?)?)?$/.exec(pathname);
  if (!match) return null;
  if (!match[2]) return json({ full_name: match[1], has_issues: true });
  const size = Number(searchParams.get('per_page') ?? 30);
  const start = (Number(searchParams.get('page') ?? 1) - 1) * size;
  if (!match[3]) {
    const assignee = searchParams.get('assignee');
    const state = searchParams.get('state') ?? 'open';
    return json(issues.filter(i => (state === 'all' || i.state === state)
      && (!assignee || i.assignees.some(a => a.login === assignee))).slice(start, start + size));
  }
  const issue = issues.find(i => i.number === Number(match[3]));
  if (!issue) return json({ message: 'Not Found' }, 404);
  if (!match[4]) return json(issue);
  return json([{ user: { login: 'ada' }, created_at: iso(2 * H),
    body: 'Please include a regression test for **' + issue.title + '**.' }].slice(start, start + size));
}
