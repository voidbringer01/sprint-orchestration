// Production logs, alerts and restarts through one Grafana, with a Viewer token. Logs: an OpenSearch or Elasticsearch data source; the query
// comes from an Explore link. Only the calls below are ever made, and none of them writes.
import { DAY, mask, parseExplore } from '../prod-errors.mjs';

const MAX_ROWS = 500, BATCH = 20;
const DEFAULTS = { service: 'service.name', version: 'service.version', message: 'message', stack: 'error.stack_trace' };
const error = (status, message) => Object.assign(new Error(message), { status });
const quoted = text => `"${String(text).replace(/[\\"]/g, '\\$&').replace(/\s+/g, ' ')}"`;
const sum = days => days.reduce((n, [, x]) => n + x, 0);

export function createGrafana({ link, metrics, fields = {}, token, request = fetch }) {
  const names = Object.fromEntries(Object.entries(DEFAULTS).map(([k, name]) => [k, String(fields[k] ?? '').trim() || name]));
  let logs = null, numbers = null, problem = link ? null : 'Paste the Explore link of your errors in Settings → Services.';
  try {
    if (link) logs = parseExplore(link);
    if (logs?.type && !/opensearch|elasticsearch/.test(logs.type)) problem = `The Explore link uses a ${logs.type} data source. HQ reads logs from OpenSearch or Elasticsearch.`;
    if (/ppl/i.test(logs?.query.queryType)) problem = 'The Explore link has a PPL query. Switch it to Lucene in Grafana and copy the address again.';
    if (metrics) numbers = parseExplore(metrics);
    if (numbers && numbers.url !== logs?.url) problem = 'Both Explore links must be of the same Grafana.';
    if (Object.values(names).some(name => !/^[\w@./-]{1,200}$/.test(name))) problem = 'A field name has characters that HQ cannot search for.';
  } catch (e) { problem = e.message; }
  const configured = () => !!token && !problem;
  const field = name => name.replace(/[-/]/g, '\\$&');

  async function call(path, body) {
    if (!configured()) throw error(409, problem ?? 'Save a Grafana token in Settings → Services.');
    const r = await request(logs.url + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(body && { 'content-type': 'application/json' }) },
    }).catch(e => { throw error(502, `Grafana did not answer${e.cause?.code ? ` (${e.cause.code})` : ''}.`); });
    if (r.status === 401 || r.status === 403) throw error(409, 'Grafana rejected the token, or the token may not read this.');
    const json = await r.json().catch(() => null);
    if (json?.results ? Object.values(json.results).some(x => x.error) : !r.ok) {
      throw error(502, json?.results ? 'Grafana could not run the query. Open the Explore link and check it there.' : `Grafana HTTP ${r.status}.`);
    }
    if (!json) throw error(502, 'Grafana did not answer with JSON. Check the address in the Explore link.');
    return json;
  }

  /** The frames per query. The OpenSearch plugin takes the time range of the first query for all of them, so they share one. */
  async function ask(source, queries, { from, to }) {
    const { results } = await call('/api/ds/query', { from: String(from), to: String(to), queries: queries.map((q, i) => ({ ...q, refId: `Q${i}`,
      datasource: { uid: source.uid, ...(source.type && { type: source.type }) }, intervalMs: 60_000, maxDataPoints: 1000 })) });
    return queries.map((_, i) => {
      if (!results?.[`Q${i}`]) throw error(502, 'Grafana left out an answer. Try again.');
      return results[`Q${i}`].frames ?? [];
    });
  }

  function logQuery(query, metric, bucketAggs = []) {
    const { queryType, index } = logs.query;
    return { query, ...(queryType && { queryType }), ...(index && { index }), ...(timeField() && { timeField: timeField() }), metrics: [metric], bucketAggs };
  }
  const timeField = () => logs.query.timeField ?? logs.query.bucketAggs?.find(a => a.type === 'date_histogram')?.field;
  const perDay = query => logQuery(query, { id: '1', type: 'count' }, [{ id: '2', type: 'date_histogram', ...(timeField() && { field: timeField() }), settings: { interval: '1d', min_doc_count: '0' } }]);
  const daysOf = frames => { const [at, n] = frames[0]?.data?.values ?? []; return (at ?? []).map((ms, i) => [ms, n?.[i] ?? 0]); };

  /** The newest error lines of a period, at most 500, how many there were, and the names of the fields they have. */
  async function recent(period) {
    const query = logs?.query.query ?? '';
    const [lines, count] = await ask(logs, [logQuery(query, { id: '1', type: 'raw_data', settings: { size: String(MAX_ROWS), order: 'desc' } }), perDay(query)], period);
    const columns = lines[0]?.schema?.fields ?? [], values = lines[0]?.data?.values ?? [];
    // A keyword subfield can be searched, but a line has only the field above it.
    const column = name => values[columns.findIndex(c => c.name === name)] ?? values[columns.findIndex(c => c.name === name.replace(/\.keyword$/, ''))] ?? [];
    const time = values[columns.findIndex(c => c.type === 'time')] ?? [], by = Object.fromEntries(Object.entries(names).map(([k, name]) => [k, column(name)]));
    const text = v => (v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v));
    const rows = Array.from({ length: values[0]?.length ?? 0 }, (_, i) => ({ at: new Date(time[i] ?? period.to).toISOString(),
      ...Object.fromEntries(Object.keys(names).map(k => [k, text(by[k][i])])) }));
    return { rows, total: Math.max(rows.length, sum(daysOf(count))), columns: columns.map(c => c.name) };
  }

  const search = ({ service, phrases = [], exception, all }) => [
    !all && logs.query.query?.trim() && `(${logs.query.query})`,
    service && `${field(names.service)}:${quoted(service)}`,
    ...phrases.map(p => `${field(names.message)}:${quoted(p)}`),
    exception && `${field(names.stack)}:${quoted(exception)}`,
  ].filter(Boolean).join(' AND ') || '*';

  /** Lines per day, [[ms, n]], for each error or, with `all`, for every line of a service. */
  async function counts(errors, period) {
    const days = [];
    for (let i = 0; i < errors.length; i += BATCH) days.push(...(await ask(logs, errors.slice(i, i + BATCH).map(e => perDay(search(e))), period)).map(daysOf));
    return days;
  }

  /** The alerts that fire now and are not silenced. */
  async function alerts() {
    const list = await call('/api/alertmanager/grafana/api/v2/alerts?active=true&silenced=false&inhibited=false');
    return (Array.isArray(list) ? list : []).flatMap(({ status, fingerprint, labels = {}, annotations = {}, startsAt }) => (status?.state === 'active' && /^[\w-]{1,64}$/.test(fingerprint) ? [{
      id: fingerprint, at: startsAt, service: labels.service ?? labels.app ?? labels.namespace ?? '', title: annotations.summary || labels.alertname || 'Alert', text: annotations.description ?? '' }] : []));
  }

  /** The pods of a service that restarted in the last day, from kube-state-metrics; null without a metrics link. */
  async function restarts(service, now = Date.now()) {
    if (!numbers || !service) return null;
    const pod = `pod=~"${service.replace(/[^\w-]/g, '.')}(-.*)?"`, instant = expr => ({ expr, instant: true, range: false });
    const [often, why] = await ask(numbers, [instant(`sum by (pod) (increase(kube_pod_container_status_restarts_total{${pod}}[24h])) > 0`),
      instant(`max by (pod, reason) (kube_pod_container_status_last_terminated_reason{${pod}}) > 0`)], { from: now - DAY, to: now });
    const series = frames => frames.flatMap(f => (f.schema?.fields ?? []).flatMap((c, i) => (c.labels?.pod ? [{ ...c.labels, value: f.data.values[i]?.at(-1) }] : [])));
    const reasons = series(why);
    return series(often).map(s => ({ pod: s.pod, restarts: Math.max(1, Math.round(s.value)), reason: reasons.find(r => r.pod === s.pod)?.reason ?? null }));
  }

  async function check() {
    try {
      const now = Date.now(), { rows, total, columns } = await recent({ from: now - DAY, to: now });
      const missing = ['service', 'message'].flatMap(k => (rows.length && !rows.some(r => r[k]) ? [names[k]] : []));
      if (missing.length) return { ok: false, text: `The log lines have no field ${missing.join(' and no field ')}. They have: ${columns.slice(0, 40).join(', ')}` };
      const rules = await call('/api/prometheus/grafana/api/v1/rules').then(r => (r.data?.groups ?? []).flatMap(g => g.rules ?? []).filter(x => x.type === 'alerting').length, () => null);
      const first = rows[0] && ` Newest: ${rows[0].service}: ${mask(rows[0].message).slice(0, 100)}.`;
      return { ok: true, text: `Connected to Grafana. ${total} error lines in the last day.${first ?? ''} ${rules == null ? 'Alert rules cannot be read.' : `Alert rules: ${rules || 'none, so HQ sees only what is logged'}.`}` };
    } catch (e) { return { ok: false, text: e.message }; }
  }

  return { configured, check, recent, counts, alerts, restarts };
}
