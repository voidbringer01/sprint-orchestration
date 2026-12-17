// Preloaded only by the picker test server. No request leaves the process.
const unassigned = { number: 42, title: 'Read | comments', labels: [{ name: 'UI' }], assignees: [], state: 'open' };
const assigned = { number: 7, title: 'Review', labels: [], assignees: [{ login: 'ada' }], state: 'open' };
const pull = { number: 9, pull_request: {} };
const comments = [], created = [];
globalThis.fetch = async (url, init) => {
  const { pathname, searchParams } = new URL(url);
  if (pathname === '/user') return Response.json({ login: 'ada' });
  if (!pathname.startsWith('/repos/acme/app/')) throw new Error('Wrong repository');
  if (pathname.endsWith('/issues')) {
    if (init.method === 'POST') {
      const { title, body } = JSON.parse(init.body);
      const issue = { number: 43 + created.length, title, body, state: 'open', labels: [], assignees: [] };
      created.push(issue);
      return Response.json(issue, { status: 201 });
    }
    if (searchParams.get('state') !== 'open') return new Response(null, { status: 400 });
    if (searchParams.get('assignee') === 'ada') return Response.json([assigned]);
    return Response.json(searchParams.get('page') === '1' ? [assigned, ...Array(99).fill(pull)] : [unassigned, ...created]);
  }
  if (pathname.endsWith('/comments')) {
    if (init.method === 'POST') {
      comments.push({ id: comments.length + 1, body: JSON.parse(init.body).body, created_at: new Date().toISOString(), user: { login: 'ada' } });
      return Response.json(comments.at(-1), { status: 201 });
    }
    return Response.json(comments);
  }
  const issue = [unassigned, assigned, pull, ...created].find(i => pathname.endsWith('/' + i.number));
  if (issue && init.method === 'PATCH') issue.state = JSON.parse(init.body).state;
  return issue ? Response.json(issue) : new Response(null, { status: 404 });
};
