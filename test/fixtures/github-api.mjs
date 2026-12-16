// Preloaded only by the picker test server. No request leaves the process.
const unassigned = { number: 42, title: 'Read | comments', labels: [{ name: 'UI' }], assignees: [], state: 'open' };
const assigned = { number: 7, title: 'Review', labels: [], assignees: [{ login: 'ada' }], state: 'open' };
const pull = { number: 9, pull_request: {} };
globalThis.fetch = async url => {
  const { pathname, searchParams } = new URL(url);
  if (pathname === '/user') return Response.json({ login: 'ada' });
  if (!pathname.startsWith('/repos/acme/app/')) throw new Error('Wrong repository');
  if (pathname.endsWith('/issues')) {
    if (searchParams.get('state') !== 'open') return new Response(null, { status: 400 });
    if (searchParams.get('assignee') === 'ada') return Response.json([assigned]);
    return Response.json(searchParams.get('page') === '1' ? [assigned, ...Array(99).fill(pull)] : [unassigned]);
  }
  if (pathname.endsWith('/comments')) return Response.json([]);
  const issue = [unassigned, assigned, pull].find(i => pathname.endsWith('/' + i.number));
  return issue ? Response.json(issue) : new Response(null, { status: 404 });
};
