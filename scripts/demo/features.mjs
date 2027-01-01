import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fromThread } from '../../lib/findings.mjs';
import { defineMeasure, observe, scheduleCheckin } from '../../lib/measure.mjs';
import { saveDraft } from '../../lib/reply.mjs';
import { groupOf } from '../../lib/prod-errors.mjs';
import { BACK } from './mock/grafana.mjs';
import { createIdea, readIdea, saveIdea } from '../../lib/ws/product/ideas.mjs';

// Off here: github replaces the demo's Bitbucket, and codexapp starts a real app on your machine.
export const DEMO_FEATURES = Object.fromEntries(['copilot', 'calendar', 'sentry', 'proderrors', 'runs', 'runreviews', 'competition', 'delegation', 'workers', 'taskhistory',
  'deadlines', 'unblock', 'wipwarn', 'waits', 'reviewcap', 'product', 'demand', 'assumptions', 'examples', 'slices', 'sharingreview', 'measure', 'replies',
  'reminders', 'flagreviews', 'releasedrafts', 'decisionaudit', 'playbooks', 'repoguides', 'requirements', 'securityreview'].map(id => [id, true]));

const date = offset => new Date(Date.now() + offset * 864e5).toLocaleDateString('sv-SE');
const iso = offset => new Date(Date.now() + offset * 864e5).toISOString();

const demand = (job, sourceId, kind, segment, more = {}) => ({ job, sourceId, kind, segment, targets: '', released: '', reason: '', ...more });

function seedIdeas(ws) {
  const exports = 'Export filtered orders', repeat = 'Repeat a past order';
  saveIdea(ws, { ...readIdea(ws, 'export-orders'), date: iso(-21),
    demand: demand(exports, 'shop-14', 'customer', 'retail', { targets: 'retail, warehouse', reason: 'The first export had no filters' }),
    examples: [{ input: 'Page size 2', action: 'Export the filtered orders', expected: 'All 5 matching orders, 1041 to 1045' },
      { input: 'A filter that matches nothing', action: 'Export the filtered orders', expected: 'A CSV with only the header row' }],
    trials: [{ minutes: 12, success: true }, { minutes: 25, success: false }],
    peer: { url: 'https://example.com/shop/exports', verdict: 'keep', capability: 'Saved export filters', reason: 'Managers export the same list every morning.' },
    assumptions: [
      { claim: 'Managers open the CSV in Excel.', owner: 'Ada Lovelace', expiry: date(-2), check: 'Ask three store managers.', outcome: '' },
      { claim: 'One export has at most 10,000 rows.', owner: 'Alan Turing', expiry: date(10), check: 'Count the orders of the largest store.', outcome: 'Largest store: 6,200 orders a month.' }],
    designs: [{ source: exports, first: 'Export the filtered orders as CSV', later: 'Send the export by mail every morning', reason: 'The CSV alone already ends the manual cleanup.',
      shared: 'The query filters in orders-api', alternative: 'A PDF report, rejected: managers sort and sum the rows.', status: 'pending' }] });
  const add = (title, source, evidence, days, fields = {}) => {
    const { id } = createIdea(ws, { title, source, evidence });
    saveIdea(ws, { ...readIdea(ws, id), date: iso(days), ...fields });
  };
  add('Download the order list', 'Product', 'Export button on the order list.', -90, { problem: 'Orders can only be read on the page.',
    demand: demand(exports, 'team-product', 'internal', 'retail', { released: date(-60) }) });
  add('Order again from the order history', 'Support', 'We buy the same twelve articles every week.', -6, { problem: 'Typing a repeated order takes ten minutes.',
    demand: demand(repeat, 'shop-03', 'customer', 'retail') });
  add('Copy an old order into the basket', 'Sales', 'Can I start from last month\'s order?', -3, { problem: 'A new order always starts empty.',
    demand: demand(repeat, 'shop-11', 'customer', 'warehouse') });
  add('Show the delivery window on the order page', 'Support', 'Customers call to ask when the parcel arrives.', -1);
}

/** What the optional features keep in the workspace. `dir` and `n` are the sprint's folder and number, also on a Kanban board. */
export function seedFeatures(ws, { dir, n }) {
  const save = (file, body) => {
    mkdirSync(dirname(join(ws, file)), { recursive: true });
    writeFileSync(join(ws, file), `${JSON.stringify(body, null, 2)}\n`);
  };
  seedIdeas(ws);

  const key = 'DEMO-4109';
  let measure = defineMeasure(null, key, { statement: 'No order stays unpaid after a second payment callback.', task: 'Search for orders in PAYMENT_PENDING after 24 hours',
    unit: 'orders per week', counts: 'Paid orders that still show as pending', decision: 'Remove the repair job when it stays at 0', by: date(7), baseline: { value: 14, at: date(-12), note: 'Before the fix' } }, date(-12));
  measure = observe(measure, 'followup', { value: 1, at: date(-2), note: 'First week after the release' }, date(-2));
  save(`measures/${key}.json`, scheduleCheckin(measure, { question: 'Did customers still report unpaid orders?', owner: 'Ada Lovelace', due: date(-1) }, date(-7)));
  save(`replies/${key}.json`, saveDraft(null, key, { requester: 'Grace Hopper', source: 'Support mail about order 1042',
    text: 'Hello Grace,\n\nan order no longer stays unpaid when the payment provider calls back twice. Could you check your next order?' }, `${dir}/${key}-release.md`, date(-6)));

  const id = randomUUID(), at = iso(-0.5);
  const thread = fromThread({ repo: 'billing-service', pr: 87, path: 'pom.xml', line: 61, url: 'https://bitbucket.org/acme/billing-service/pull-requests/87', comments: [
    { author: 'Grace Hopper', text: 'Keep the version in one property, or the two drift apart on the next upgrade.' }, { author: 'Sam Demo', text: 'Done: one events-lib.version property.' }] });
  save(`findings/${id}.json`, { id, state: 'reminder', createdAt: at, titles: ['Keep library versions in one property'],
    origins: [{ at, by: 'review', id: 'bitbucket/acme/billing-service/87/7', key: 'DEMO-4094', ...thread }], remind: { repo: 'billing-service', paths: ['pom.xml'], owners: [], at } });

  const error = groupOf(BACK);
  save(`errors/${error.id}.json`, { id: error.id, kind: 'log', state: 'ticket', reason: 'new', service: error.service, title: error.title, days: [], today: 9, busiest: 0, versions: [BACK.version],
    firstAt: iso(-20), lastAt: iso(-16), shownAt: iso(-20), samples: [], ticket: { key } });

  // The copy a session got before the page was edited, so Sharing review shows what changed since.
  save(`wiki-cache/${n}-DEMO-4033-98311.json`, { version: 3, url: 'https://wiki.example.com/wiki/spaces/ACME/pages/98311', markdown: '# Goal\n\nA customer can ask for **all data** we store about them and gets it as one CSV file.' });
}
