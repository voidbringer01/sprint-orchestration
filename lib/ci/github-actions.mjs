import { githubRepo, webHost } from '../github-repo.mjs';

const name = 'GitHub Actions';
const isFailed = state => ['FAILURE', 'ABORTED'].includes(state);
const stateOf = run => run.status !== 'completed' ? 'RUNNING'
  : ['success', 'neutral', 'skipped'].includes(run.conclusion) ? 'SUCCESS'
  : ['cancelled', 'stale'].includes(run.conclusion) ? 'ABORTED' : 'FAILURE';
const validFile = file => typeof file === 'string' && /^[^/\\\r\n]+\.ya?ml$/i.test(file);
const conflict = message => Object.assign(new Error(message), { status: 409 });

function workflowInputs(raw, branch) {
  if (!raw) return {};
  let inputs;
  try { inputs = JSON.parse(raw); } catch { throw conflict('Workflow inputs must be a JSON object.'); }
  if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs) ||
    Object.values(inputs).some(v => !['string', 'boolean', 'number'].includes(typeof v)))
    throw conflict('Use a JSON object with string, number or boolean workflow inputs.');
  return Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, typeof v === 'string' ? v.replaceAll('{branch}', () => branch) : v]));
}

export function createGitHubActions({ token, api = 'https://api.github.com', repoJobs = {}, refs = {} } = {}) {
  const host = webHost(api), url = new URL(api).protocol + '//' + host;
  const stats = { requests: 0, lastAt: null, lastError: null, lastErrorAt: null, ttlMinutes: 5 };
  const cache = new Map();
  const slug = ref => ref && [ref.owner, ref.name].every(x => /^[\w.-]+$/.test(x) && !/^\.{1,2}$/.test(x)) ? ref.owner + '/' + ref.name : null;
  const repoOf = (repo, origin) => slug(typeof origin === 'string' ? githubRepo(origin, host) : origin ?? refs[repo]);
  const workflow = file => file ? '/workflows/' + encodeURIComponent(file) : '';

  async function request(path, body) {
    stats.requests++;
    try {
      const response = await fetch(api.replace(/\/+$/, '') + path, {
        headers: { authorization: 'Bearer ' + token, accept: 'application/vnd.github+json', 'content-type': 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(20000),
        ...(body && { method: 'POST', body: JSON.stringify(body) }),
      });
      stats.lastAt = Date.now();
      if (!response.ok) throw new Error(name + ' HTTP ' + response.status + (response.status === 422
        ? ' — check workflow_dispatch, branch and inputs.'
        : ' — check repository access, workflow filename, rate limits and Actions ' + (body ? 'write' : 'read') + ' permission.'));
      const result = body ? null : await response.json();
      stats.lastError = null;
      return result;
    } catch (e) {
      Object.assign(stats, { lastError: e.message, lastErrorAt: Date.now() });
      throw Object.assign(new Error(e.message), { status: 502 });
    }
  }

  function repoJobsOf(repo, base, origin) {
    const id = repoOf(repo, origin);
    if (!id) return null;
    const config = repoJobs[repo] ?? {};
    const link = file => url + '/' + id + '/actions' + workflow(file);
    return { ci: link(config.ci), multibranch: true, ciBuildsArtifact: false,
      artifact: validFile(config.artifact) ? link(config.artifact) : null,
      deploy: validFile(config.deploy) ? link(config.deploy) : null };
  }

  function branchJob(repo, branch, ref) {
    const jobs = repoJobsOf(repo, null, ref);
    return jobs && jobs.ci + '?query=' + encodeURIComponent('branch:' + branch);
  }

  // History and branch status share one page. Never forward credentials to a web link.
  async function runs(job, fresh, sha) {
    const u = new URL(job);
    const branch = u.searchParams.get('query').slice('branch:'.length);
    const path = '/repos' + u.pathname + '/runs?' + new URLSearchParams({ branch, per_page: '30' });
    const hit = cache.get(path);
    if (sha && hit && hit.sha !== sha) fresh = true;
    if (hit && (hit.pending || (!fresh && hit.until > Date.now()))) return hit.promise;
    const entry = { pending: true, sha };
    entry.promise = request(path).then(({ workflow_runs }) => {
      const builds = workflow_runs.map(r => ({ number: r.run_number, state: stateOf(r), url: r.html_url,
        at: r.created_at, sha: r.head_sha, workflow: r.workflow_id, name: r.name, conclusion: r.conclusion }));
      entry.pending = false;
      entry.until = Date.now() + ((sha && !builds.some(b => b.sha === sha)) || builds.some(b => b.state === 'RUNNING') || !builds.length ? 30000 : 300000);
      return builds;
    }).catch(e => {
      if (cache.get(path) === entry) cache.delete(path);
      throw e;
    });
    cache.set(path, entry);
    return entry.promise;
  }

  async function lastBuild(job, { fresh = false, sha } = {}) {
    if (!token || !job) return null;
    try {
      const builds = await runs(job, fresh, sha);
      const head = sha || builds[0]?.sha;
      // Keep the latest attempt per workflow on this commit. A green sibling cannot hide a failure.
      const latest = new Map();
      for (const b of builds) if (b.sha === head && !latest.has(b.workflow)) latest.set(b.workflow, b);
      const group = [...latest.values()];
      return group.find(b => b.state === 'FAILURE') ?? group.find(b => b.state === 'RUNNING') ??
        group.find(b => b.state === 'ABORTED') ?? group[0] ?? { none: true };
    } catch (e) { return { error: e.message }; }
  }

  async function buildFailure(link) {
    if (!token) return null;
    const u = new URL(link);
    if (u.origin !== url || !/^\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+$/.test(u.pathname)) return null;
    const { jobs } = await request('/repos' + u.pathname + '/jobs?per_page=100');
    const failed = jobs.filter(j => isFailed(stateOf(j)));
    return { url: link, stages: failed.map(j => j.name), tests: [], failCount: null, tail: '',
      errors: failed.flatMap(j => (j.steps ?? []).filter(s => isFailed(stateOf(s))).map(s => j.name + ' → ' + s.name)) };
  }

  async function runJob(repo, kind, branch, origin) {
    const id = repoOf(repo, origin), config = repoJobs[repo];
    if (!token || !id || !branch || !['deploy', 'artifact'].includes(kind) || !validFile(config?.[kind]))
      throw conflict('Check GitHub access, base branch and workflow in Settings → Builds.');
    const inputs = workflowInputs(config[kind + 'Params'], branch);
    await request('/repos/' + id + '/actions' + workflow(config[kind]) + '/dispatches', { ref: branch, inputs });
    cache.clear();
    return { queued: repoJobsOf(repo, branch, origin)[kind] };
  }

  async function rerun(repo, branch, origin, id) {
    const slug = repoOf(repo, origin);
    if (!token || !slug || !branch || !Number.isSafeInteger(id) || id < 1) throw conflict('Missing original workflow or repository.');
    await request('/repos/' + slug + '/actions' + workflow(id) + '/dispatches', { ref: branch });
    cache.clear();
  }

  async function check() {
    if (!token) return { ok: false, text: 'Save the GitHub token in Settings → Services.' };
    try {
      const user = await request('/user');
      return { ok: true, text: 'Signed in as ' + user.login + '. Actions permissions depend on the repository.' };
    } catch (e) { return { ok: false, text: e.message }; }
  }

  return { name, url, configured: () => !!token, clearCache: () => cache.clear(), stats, check, isFailed,
    branchJob, repoJobsOf, lastBuild, buildFailure, runJob, rerun,
    jobBuilds: async (job, { fresh = false } = {}) => token && job ? runs(job, fresh).catch(() => []) : [],
    failureSummary: (repo, last, d) => [name, repo, last.name, '#' + last.number, last.state, last.url,
      ...(d?.errors.length ? d.errors : d?.stages ?? [])].join(' ').slice(0, 1500) };
}
