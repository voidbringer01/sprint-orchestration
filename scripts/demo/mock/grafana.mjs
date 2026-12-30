import { json } from './common.mjs';

const DAY = 864e5, MIN = 60_000;
const query = { refId: 'A', query: 'level:ERROR AND environment:production', queryType: 'lucene', metrics: [{ type: 'logs', id: '1' }], timeField: '@timestamp', datasource: { type: 'grafana-opensearch-datasource', uid: 'logs' } };
const explore = (uid, q) => `https://grafana.example.com/explore?schemaVersion=1&panes=${encodeURIComponent(JSON.stringify({ a: { datasource: uid, queries: [q] } }))}`;
export const LINKS = { link: explore('logs', query), metrics: explore('prom', { refId: 'A', expr: 'up', datasource: { type: 'prometheus', uid: 'prom' } }) };

const stack = (type, message, at) => `com.acme.${type}: ${message}\n\tat ${at}\n\tat com.acme.http.Dispatcher.handle(Dispatcher.java:88)`;
/** today, before: lines per day. The billing error has a ticket that is done, see BACK. */
const ERRORS = [
  { service: 'orders-service', version: '2.4.0', today: 40, before: 0, message: i => `Payment ${8800 + i} has no order, mail ada${i}@example.com`, stack: m => stack('orders.OrderMissingException', m, 'com.acme.orders.payment.PaymentCallback.apply(PaymentCallback.java:41)') },
  { service: 'inventory-service', version: '5.1.2', today: 180, before: 20, message: i => `Stock sync for warehouse ${i % 9} timed out after 30 s`, stack: m => stack('inventory.SyncTimeoutException', m, 'com.acme.inventory.StockSync.run(StockSync.java:112)') },
  { service: 'billing-service', version: '1.9.0', today: 12, before: 0, message: i => `Second callback for invoice ${7000 + i} rejected`, stack: m => stack('billing.DuplicateCallbackException', m, 'com.acme.billing.Callbacks.accept(Callbacks.java:57)') },
  { service: 'customer-service', version: '3.0.1', today: 110, before: 120, message: i => `Postcode ${10_000 + i} is not valid`, stack: () => '' },
  { service: 'notification-service', version: '1.2.0', today: 35, before: 40, message: i => `Mail provider answered 429, retry in ${i % 60} s`, stack: () => '' },
];
export const BACK = { service: 'billing-service', message: ERRORS[2].message(1), stack: ERRORS[2].stack(ERRORS[2].message(1)), version: '1.8.0' };

function lines(now) {
  const midnight = Math.floor(now / DAY) * DAY, last = now - 3 * MIN;
  return ERRORS.flatMap(e => Array.from({ length: 15 }, (_, ago) => ({ ago, n: ago ? e.before : e.today })).flatMap(({ ago, n }) => Array.from({ length: n }, (_, i) => {
    const from = ago ? midnight - ago * DAY : Math.max(midnight, last - 5 * 60 * MIN), to = ago ? from + DAY : last, message = e.message(i);
    return { at: Math.round(to - ((to - from) * i) / n) - (ago ? 1 : 0), service: e.service, version: e.version, message, stack: e.stack(message) };
  }))).sort((a, b) => b.at - a.at);
}

const quoted = (text, field) => [...text.matchAll(new RegExp(`${field.replaceAll('.', '\\.')}:"((?:\\\\.|[^"])*)"`, 'g'))].map(m => m[1].replace(/\\(.)/g, '$1'));
const matches = (l, q) => quoted(q, 'service.name').every(s => l.service === s) && quoted(q, 'message').every(p => l.message.includes(p)) && quoted(q, 'error.stack_trace').every(x => l.stack.includes(x));
const frame = columns => ({ schema: { fields: columns.map(([name, type, , labels]) => ({ name, type, ...(labels && { labels }) })) }, data: { values: columns.map(c => c[2]) } });

function answer(q, from, to, all) {
  if (q.expr) {
    if (!q.expr.includes('inventory-service')) return [];
    const labels = { pod: 'inventory-service-7c9d-x2x4q', ...(q.expr.includes('reason') && { reason: 'OOMKilled' }) };
    return [frame([['Time', 'time', [to]], ['Value', 'number', [q.expr.includes('reason') ? 1 : 3], labels]])];
  }
  const rows = all.filter(l => l.at >= from && l.at <= to && matches(l, q.query));
  if (q.metrics[0].type === 'raw_data') {
    const top = rows.slice(0, Number(q.metrics[0].settings.size));
    return [frame([['@timestamp', 'time', top.map(l => l.at)], ['service.name', 'string', top.map(l => l.service)], ['service.version', 'string', top.map(l => l.version)], ['message', 'string', top.map(l => l.message)], ['error.stack_trace', 'string', top.map(l => l.stack)]])];
  }
  const days = [];
  for (let d = Math.floor(from / DAY) * DAY; d <= to; d += DAY) days.push(d);
  return [frame([['Time', 'time', days], ['Value', 'number', days.map(d => rows.filter(l => l.at >= d && l.at < d + DAY).length + (q.query.includes('level:ERROR') ? 0 : 5000))]])];
}

export function reset() {}
/** Queries are POST requests that change nothing. */
export const reads = url => url.pathname === '/api/ds/query';

export function handle(url, init) {
  const now = Date.now();
  if (reads(url)) {
    const { from, to, queries } = JSON.parse(init.body), all = lines(now);
    return json({ results: Object.fromEntries(queries.map(q => [q.refId, { frames: answer(q, Number(from), Number(to), all) }])) });
  }
  if (url.pathname === '/api/alertmanager/grafana/api/v2/alerts') return json([{ fingerprint: 'a1b2c3d4e5f60718', status: { state: 'active' }, startsAt: new Date(now - 25 * MIN).toISOString(),
    labels: { alertname: 'PodRestarts', service: 'inventory-service' }, annotations: { summary: 'inventory-service restarts again and again', description: 'A pod restarted 3 times in one hour. Last reason: OOMKilled.' } }]);
  if (url.pathname === '/api/prometheus/grafana/api/v1/rules') return json({ data: { groups: [{ name: 'pods', rules: [{ name: 'PodRestarts', type: 'alerting' }] }] } });
  return null;
}
