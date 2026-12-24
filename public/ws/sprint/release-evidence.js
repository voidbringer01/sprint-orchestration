// Aggregate-only, local, read-only. No inference from a deploy job to a running version.
const percent = n => (100 * n).toFixed(2) + '%';
const name = s => typeof s === 'string' && /^[\w@.+/-]{1,120}$/.test(s);

export function compareCanary(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 50) throw new Error('Use 1–50 paired segments.');
  const seen = new Set();
  const sum = { pilot: [0, 0, 0], control: [0, 0, 0] };
  const describe = ([n, success, failure]) => n + ' attempts · ' + percent(success / n) + ' completed · ' + percent(failure / n) + ' timed out';
  const lines = [];
  let sparse = false;
  for (const row of rows) {
    if (!name(row?.segment) || seen.has(row.segment)) throw new Error('Provide a unique name for each segment.');
    seen.add(row.segment);
    lines.push(row.segment);
    for (const group of ['pilot', 'control']) {
      const values = row[group];
      if (!Array.isArray(values) || values.length !== 3 || values.some(x => !Number.isInteger(x) || x < 0 || x > 1e9) ||
          !values[0] || values[1] + values[2] > values[0]) throw new Error('Use [attempts, completed, timed out] with disjoint outcomes and positive attempts for each group.');
      if (values[0] < 100 || values[2] < 5 || values[1] < 5) sparse = true;
      values.forEach((x, i) => { sum[group][i] += x; });
      lines.push('  ' + group + ' · ' + describe(values));
    }
  }
  const mix = rows.some(r => Math.abs(r.pilot[0] / sum.pilot[0] - r.control[0] / sum.control[0]) > 0.05 + Number.EPSILON);
  const adjusted = (group, i) => rows.reduce((total, r) => total + r[group][i] / r[group][0] * (r.control[0] / sum.control[0]), 0);
  const delta = i => ((adjusted('pilot', i) - adjusted('control', i)) * 100).toFixed(2) + ' pp';
  return [
    sparse || mix ? 'Inconclusive · ' + [sparse && 'small samples or rare outcomes', mix && 'different customer mix'].filter(Boolean).join(' and ')
      : 'Descriptive comparison only. Check selection bias and uncertainty before acting.',
    'Pilot · ' + describe(sum.pilot), 'Control · ' + describe(sum.control),
    'Pilot minus control at the control mix · completed ' + delta(1) + ' · timed out ' + delta(2), '', ...lines,
  ].join('\n');
}

const instant = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 19) !== value.slice(0, 19))
    throw new Error('Use UTC timestamps such as 2026-12-14T10:00:00Z.');
  return Date.parse(value);
};

export function replayInventory(data, selected) {
  const at = instant(selected);
  if (!name(data?.environment) || !Array.isArray(data.services) || !data.services.length || data.services.length > 100 ||
      !data.services.every(name) || new Set(data.services).size !== data.services.length ||
      !Array.isArray(data.receipts) || data.receipts.length > 2000) throw new Error('Supply one environment, distinct service names and up to 2,000 receipts.');
  const ids = new Set();
  const events = data.receipts.map(r => {
    if (!name(r?.id) || ids.has(r.id) || !data.services.includes(r.service) || r.environment !== data.environment ||
        !['runtime', 'gap'].includes(r.kind)) throw new Error('Check receipt IDs, environment, services and receipt kinds.');
    ids.add(r.id);
    const start = instant(r.at);
    if (r.kind === 'gap') return { ...r, start };
    const end = instant(r.until);
    if (!name(r.version) || end <= start) throw new Error('Runtime receipts need a version and a positive coverage interval.');
    return { ...r, start, end };
  });
  return [data.environment + ' · ' + selected, ...data.services.map(service => {
    const before = events.filter(r => r.service === service && r.start <= at);
    const gap = Math.max(-Infinity, ...before.filter(r => r.kind === 'gap').map(r => r.start));
    const matches = before.filter(r => r.kind === 'runtime' && r.start > gap && at < r.end);
    const versions = new Set(matches.map(r => r.version));
    if (!versions.size) return service + ' · unknown · ' + (Number.isFinite(gap) ? 'coverage interrupted' : 'no coverage');
    if (versions.size > 1) return service + ' · unknown · conflicting receipts';
    return service + ' · ' + matches[0].version + ' · receipts ' + matches.map(r => r.id).join(', ');
  })].join('\n');
}

export const cohorts = [
  { segment: 'large', pilot: [9000, 8100, 900], control: [1000, 900, 100] },
  { segment: 'small', pilot: [1000, 990, 10], control: [9000, 8910, 90] },
];
export const inventory = { environment: 'staging', services: ['exporter', 'ui'], receipts: [
  { id: 'r1', environment: 'staging', service: 'exporter', kind: 'runtime', version: 'v2', at: '2026-12-14T08:00:00Z', until: '2026-12-14T12:00:00Z' },
  { id: 'r2', environment: 'staging', service: 'ui', kind: 'runtime', version: 'v7', at: '2026-12-14T08:00:00Z', until: '2026-12-14T12:00:00Z' },
  { id: 'manual', environment: 'staging', service: 'exporter', kind: 'gap', at: '2026-12-14T09:00:00Z' },
] };

export async function archiveStatus(bytes, expected) {
  if (!expected) return 'Unverified input · check against the original inventory.';
  if (!bytes || !/^[a-f0-9]{64}$/i.test(expected)) throw new Error('Import the original JSON file and enter its 64-character SHA-256 from a trusted archive.');
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const actual = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
  if (actual !== expected.toLowerCase()) throw new Error('Archive checksum mismatch. Check the original inventory.');
  return 'File matches supplied archive SHA-256 · ' + actual;
}

export function mountReleaseEvidence(parent, historical) {
  const box = document.createElement('details');
  box.className = 'k-card k-form';
  box.open = true;
  const title = historical ? 'Which versions were running at a given time?' : 'Compare a trial group with everyone else';
  const help = historical ? 'For looking into an incident: import records of which version each service ran and when, enter a time, and HQ lists the version of each service at that moment.'
    : 'For a gradual rollout: some customers got the new version (the pilot), the rest kept the old one (the control). HQ compares how often their attempts completed or timed out, and warns when the numbers cannot be trusted.';
  const format = historical ? 'HQ does not collect these records: export them from your monitoring. Each record covers a start up to, not including, its end; enter a change nobody tracked as a gap. Without a record the version is unknown. HQ cannot check the source or notice missing records.'
    : 'For each customer segment enter [attempts, completed, timed out] for both groups, over the same time window. HQ warns below 100 attempts, below 5 of either outcome, or when the share of a segment differs by more than 5 percentage points between the groups. It shows a difference, not its cause.';
  box.innerHTML = '<summary>' + title + '</summary><p>' + help + '</p><p class="muted small">' + format + ' The data stays in this page.</p>' +
    '<button type="button" class="k-btn sm">Load example</button> <label class="k-field">Import JSON<input type="file" accept=".json"></label>' +
    '<label class="k-field">Data (JSON)<textarea rows="7" maxlength="500000"></textarea></label>' +
    (historical ? '<label class="k-field">Incident time (UTC)<input type="text" placeholder="2026-12-14T10:00:00Z"></label>' +
      '<label class="k-field">Expected SHA-256 from trusted archive (optional)<input name="checksum" maxlength="64"></label>' : '') +
    '<button type="button" class="k-btn">' + (historical ? 'Show versions' : 'Compare') + '</button><pre class="cmd" role="status"></pre>';
  const input = box.querySelector('textarea'), out = box.querySelector('pre'), file = box.querySelector('[type=file]');
  const time = box.querySelector('[type=text]'), [example, analyze] = box.querySelectorAll('button');
  const checksum = box.querySelector('[name=checksum]');
  let bytes, synthetic = false, revision = 0;
  box.oninput = e => {
    revision++;
    out.textContent = '';
    if (e.target === input) {
      bytes = undefined;
      synthetic = false;
      file.value = '';
    }
  };
  example.onclick = () => {
    if (input.value && !window.confirm('Replace the current input with synthetic data?')) return;
    revision++;
    synthetic = true;
    bytes = undefined;
    if (checksum) checksum.value = '';
    input.value = JSON.stringify(historical ? inventory : cohorts, null, 2);
    if (time) time.value = '2026-12-14T10:00:00Z';
    file.value = '';
    out.textContent = 'Synthetic example loaded.';
  };
  file.onchange = async () => {
    const source = file.files[0];
    if (!source) return;
    revision++;
    synthetic = false;
    bytes = undefined;
    out.textContent = '';
    input.value = '';
    if (source.size > 500000) { out.textContent = 'Choose a file under 500 KB.'; return; }
    try {
      const buffer = await source.arrayBuffer();
      if (file.files[0] !== source) return;
      input.value = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      bytes = buffer;
      revision++;
      out.textContent = 'File loaded. Press ' + analyze.textContent + ' to see the result.';
    } catch { out.textContent = 'Cannot read this file.'; }
  };
  analyze.onclick = async () => {
    const current = ++revision;
    try {
      const data = JSON.parse(bytes ? new TextDecoder().decode(bytes) : input.value);
      const source = synthetic ? 'Synthetic example' : historical ? await archiveStatus(bytes, checksum.value.trim()) : 'Local input';
      if (revision === current) out.textContent = source + '\n' + (historical ? replayInventory(data, time.value.trim()) : compareCanary(data));
    } catch (e) {
      if (revision === current) out.textContent = e instanceof SyntaxError ? 'Check the JSON format.' : e.message;
    }
  };
  parent.append(box);
}
