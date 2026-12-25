// Jenkins jobs per repo (Settings → Builds → Jenkins jobs per repo): CI (often a multibranch pipeline), artifact and deploy.
// Bitbucket commit statuses miss builds that fail before Jenkins reports them, so the branch job is the truth.
import { createHash } from 'node:crypto';

const TTL = 5 * 60_000; // as long as the scheduler waits between two looks (services/polls.mjs); a running build is asked again after 30 s
const FAILED = ['FAILURE', 'UNSTABLE', 'ABORTED'];
export const isFailed = state => FAILED.includes(state);

// A pipeline can check out multiple repositories. The order of the SCM actions is not evidence.
export function buildRevision(actions) {
  const revisions = new Set(actions?.map(a => a?.lastBuiltRevision?.SHA1).filter(Boolean));
  if (revisions.size === 1) return [...revisions][0];
}
// Plain-text console: strip ANSI colours and Jenkins' hidden console notes (ESC[8mha:////…ESC[0m).
// oxlint-disable-next-line no-control-regex
const clean = s => s.replace(/\x1b\[8mha:\/\/\/\/[^\x1b]*\x1b\[0m/g, '').replace(/\x1b\[[0-9;]*m/g, '');

const params = (text, branch) => Object.fromEntries(String(text ?? '').split(/[\s,]+/).filter(Boolean)
  .map(p => p.split('=')).filter(([k, v]) => k && v !== undefined).map(([k, v]) => [k, v.replaceAll('{branch}', branch)]));

/** One line for a prompt: where and why a Jenkins build failed. */
export function failureSummary(repo, last, d) {
  return [`Jenkins ${repo} build #${last.number} ${last.state.toLowerCase()} (${last.url})`,
    d?.stages.length && `failed stage: ${d.stages.join(', ')}`,
    d?.tests.length && `failing tests: ${d.tests.map(t => t.name).slice(0, 10).join(', ')}`,
    // The generic lines say nothing; the real error (e.g. which artifact is missing) sits at the end of a long line.
    d?.errors.length && `log errors: ${d.errors.filter(e => !/BUILD FAILURE|^Finished:|script returned exit code/.test(e)).slice(-3).map(e => e.slice(0, 450)).join(' | ')}`,
  ].filter(Boolean).join('; ').slice(0, 1500); // several repos must still fit the 8000-character prompt
}

/**
 * A client for one Jenkins: url, user + API token, and the jobs per repo
 * (repo folder -> { ci, multibranch, ciBuildsArtifact, artifact, artifactParams, deploy, deployParams }; URLs absolute or relative to url).
 */
export function createJenkins({ url, user, token, repoJobs } = {}) {
  const site = String(url ?? '').replace(/\/+$/, '');
  const jobs = repoJobs && typeof repoJobs === 'object' ? repoJobs : {};
  const authHeader = user && token ? `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}` : null;
  const auth = () => authHeader;

  /** For the Sync page: real requests for branch builds, the last answer and the last error. */
  const stats = { requests: 0, lastAt: null, lastError: null, lastErrorAt: null, ttlMinutes: TTL / 60_000 };
  const cache = new Map(); // url -> { at, promise }

  const jobUrl = u => {
    const s = String(u ?? '').trim();
    if (!s) return null;
    return `${/^https?:\/\//.test(s) ? s.replace(/\/+$/, '') : `${site}/${s.replace(/^\/+|\/+$/g, '')}`}/`;
  };

  /** The CI job of a branch: <ci>/job/<branch, encoded twice as Jenkins does>/ for a multibranch pipeline, else <ci>/. null when not set. */
  function branchJob(repo, branch) {
    const c = jobs[repo], ci = jobUrl(c?.ci);
    if (!ci) return null;
    return c.multibranch === false ? ci : `${ci}job/${encodeURIComponent(encodeURIComponent(branch))}/`;
  }

  /** Configured jobs of a repo, resolved: { ci, artifact, deploy } (artifact = the base branch's CI job when CI builds it). */
  function localJob(value) {
    const job = jobUrl(value);
    if (!job) return null;
    try { return new URL(job).origin === new URL(site).origin ? job : null; } catch { return null; }
  }

  function repoJobsOf(repo, base) {
    const c = jobs[repo];
    if (!c) return null;
    const environments = [];
    for (const entry of String(c.otherDeploys ?? '').split(';').slice(0, 10)) {
      const [environment, path] = entry.split('=').map(s => s.trim());
      const deploy = localJob(path);
      if (environment && deploy && environment !== c.environment && deploy !== jobUrl(c.deploy) &&
          !environments.some(x => x.environment === environment || x.deploy === deploy)) environments.push({ environment, deploy });
    }
    return { ...(environments.length && { environments }), ci: jobUrl(c.ci), multibranch: c.multibranch !== false, ciBuildsArtifact: !!c.ciBuildsArtifact,
      artifact: c.ciBuildsArtifact ? (base ? branchJob(repo, base) : jobUrl(c.ci)) : jobUrl(c.artifact), deploy: jobUrl(c.deploy),
      ...(c.environment && localJob(c.deploy) && { environment: c.environment, releaseOwner: c.releaseOwner, smoke: localJob(c.smoke),
        smokeConfig: createHash('sha256').update(JSON.stringify([base, c.smokeParams])).digest('hex') }) };
  }

  const details = new Map(); // finished build url -> promise (a finished build never changes)
  const get = (url, opts = {}) => fetch(url, { headers: { authorization: auth() }, signal: AbortSignal.timeout(20_000), ...opts });

  /** Last `bytes` of a build log, without downloading all of it (Jenkins reports the size in X-Text-Size). */
  async function logTail(buildUrl, bytes = 200_000) {
    const probe = await get(`${buildUrl}logText/progressiveText?start=999999999999`);
    const size = Number(probe.headers.get('x-text-size'));
    await probe.text();
    const r = await get(`${buildUrl}logText/progressiveText?start=${Number.isFinite(size) ? Math.max(0, size - bytes) : 0}`);
    return r.ok ? clean(await r.text()) : '';
  }

  /**
   * Why a build failed: failed stages (Pipeline Stage View), failed tests (test report), error lines and the last
   * lines of the log. null without credentials.
   */
  async function buildFailure(buildUrl) {
    if (!auth()) return null;
    if (!details.has(buildUrl)) {
      const p = Promise.all([
        get(`${buildUrl}wfapi/describe`).then(r => (r.ok ? r.json() : null)).catch(() => null),
        get(`${buildUrl}testReport/api/json?tree=failCount,suites[cases[className,name,status,errorDetails]]`).then(r => (r.ok ? r.json() : null)).catch(() => null),
        logTail(buildUrl).catch(() => ''),
      ]).then(([wf, tr, log]) => {
        const lines = log.split(/\r?\n/).filter(l => l.trim() && !l.startsWith('[Pipeline]'));
        const boilerplate = /^\[ERROR\]\s*$|full stack trace|Re-run Maven|For more information about the errors|\[Help \d+\] http|^\[ERROR\] -> \[Help/;
        const errors = [...new Set(lines.filter(l => /\[ERROR\]|\bERROR\b|FAILURE|Exception|\berror:/.test(l) && !boilerplate.test(l.trim())).map(l => l.trim()))].slice(-25);
        return {
          url: buildUrl,
          stages: (wf?.stages ?? []).filter(s => FAILED.includes(s.status) || s.status === 'FAILED').map(s => s.name),
          failCount: tr?.failCount ?? null,
          tests: (tr?.suites ?? []).flatMap(s => s.cases ?? []).filter(c => c.status === 'FAILED' || c.status === 'REGRESSION').slice(0, 20)
            .map(c => ({ name: `${c.className}.${c.name}`, error: String(c.errorDetails ?? '').split('\n')[0].slice(0, 300) })),
          errors,
          tail: lines.slice(-60).join('\n'),
        };
      });
      details.set(buildUrl, p);
      p.catch(() => details.delete(buildUrl));
    }
    return details.get(buildUrl);
  }

  /**
   * Last build of a branch job: { number, state: 'SUCCESS'|'FAILURE'|'UNSTABLE'|'ABORTED'|'RUNNING', url, at }.
   * null without credentials; { none: true } when the branch has no job or no build yet; { error } otherwise.
   */
  async function lastBuild(jobUrl, { fresh = false } = {}) {
    if (!auth()) return null;
    const url = `${jobUrl}lastBuild/api/json?tree=number,result,building,timestamp,url,actions[lastBuiltRevision[SHA1]]`;
    const hit = cache.get(url);
    if (hit && !fresh && Date.now() - hit.at < TTL) return hit.promise;
    stats.requests++;
    const promise = fetch(url, { headers: { authorization: auth(), accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
      .then(async r => {
        stats.lastAt = Date.now();
        if (r.status !== 404 && !r.ok) Object.assign(stats, { lastError: `HTTP ${r.status}`, lastErrorAt: Date.now() });
        if (r.status === 404) return { none: true };
        if (r.status === 401 || r.status === 403) return { error: `Jenkins ${r.status} — check JENKINS_USER / JENKINS_TOKEN (an API token from your Jenkins user → Security)` };
        if (!r.ok) return { error: `Jenkins ${r.status}` };
        const b = await r.json();
        if (b.building) setTimeout(() => cache.delete(url), 30_000).unref?.();
        const sha = buildRevision(b.actions);
        return { ...(sha && { sha }), number: b.number, state: b.building ? 'RUNNING' : b.result ?? 'RUNNING', url: b.url, at: b.timestamp ? new Date(b.timestamp).toISOString() : null };
      })
      .catch(e => {
        if (!hit) cache.delete(url);
        Object.assign(stats, { lastError: `unreachable: ${e.message}`, lastErrorAt: Date.now() });
        return { error: `Jenkins unreachable: ${e.message}` };
      });
    // Past the TTL the last answer is served while the new one loads (a running build's entry is dropped after 30 s instead);
    // `fresh` waits for the new one. A failed request never replaces an answer.
    if (hit) {
      hit.at = Date.now();
      promise.then(b => { if (!b.error && cache.get(url) === hit) cache.set(url, { at: Date.now(), promise }); });
      return fresh ? promise : hit.promise;
    }
    cache.set(url, { at: Date.now(), promise });
    return promise;
  }

  /** Queues a repo's artifact or deploy job for a branch (with its parameters, {branch} filled in); retries once with a crumb if Jenkins wants one. */
  async function runJob(repo, kind, branch) {
    if (!auth()) throw Object.assign(new Error('Jenkins is not set up: Settings → Builds → Jenkins.'), { status: 409 });
    const job = repoJobsOf(repo, branch)?.[kind];
    if (!job) throw Object.assign(new Error(`No ${kind} job for ${repo}: Settings → Builds → Jenkins jobs per repo.`), { status: 409 });
    const c = jobs[repo];
    const p = kind === 'artifact' && c.ciBuildsArtifact ? {} : params(c[kind + 'Params'], branch);
    return queue(job, p, kind, repo);
  }

  async function rerun(repo, branch) {
    const job = branchJob(repo, branch);
    if (!auth() || !job || jobs[repo].multibranch === false) throw Object.assign(new Error('Use a configured multibranch CI job.'), { status: 409 });
    return queue(job, {}, 'CI', repo);
  }

  async function queue(job, p, kind, repo) {
    const url = Object.keys(p).length ? `${job}buildWithParameters?${new URLSearchParams(p)}` : `${job}build`;
    const post = headers => fetch(url, { method: 'POST', headers: { authorization: auth(), ...headers }, signal: AbortSignal.timeout(20_000) });
    let r = await post({});
    if (r.status === 403) {
      const c = await fetch(`${site}/crumbIssuer/api/json`, { headers: { authorization: auth() }, signal: AbortSignal.timeout(15_000) });
      if (c.ok) {
        const { crumbRequestField, crumb } = await c.json();
        r = await post({ [crumbRequestField]: crumb, cookie: (c.headers.get('set-cookie') ?? '').split(';')[0] });
      }
    }
    if (!r.ok) throw Object.assign(new Error(`Jenkins ${r.status}: could not start the ${kind} job of ${repo}${r.status === 403 ? ' (your Jenkins user may not build this job)' : ''}`), { status: 502 });
    cache.delete(`${job}lastBuild/api/json?tree=number,result,building,timestamp,url,actions[lastBuiltRevision[SHA1]]`);
    return { queued: r.headers.get('location') };
  }

  /** Recent builds of a job, newest first: [{ number, state, url, at }]. [] without credentials or job. */
  async function jobBuilds(job) {
    if (!auth()) return [];
    const r = await get(`${job}api/json?tree=builds[number,queueId,result,building,timestamp,url,artifacts[relativePath],actions[lastBuiltRevision[SHA1]]]{0,30}`).catch(() => null);
    if (!r?.ok) return [];
    const { builds = [] } = await r.json();
    return builds.map(b => {
      const commit = buildRevision(b.actions);
      const artifact = b.artifacts?.[0]?.relativePath;
      return { ...(b.queueId != null && { queueId: b.queueId }), ...(artifact && { artifact }), ...(commit && { sha: commit }), number: b.number, state: b.building ? 'RUNNING' : b.result ?? 'RUNNING', url: b.url, at: new Date(b.timestamp).toISOString() };
    });
  }

  /** Settings > Test: Jenkins' "who am I" for these credentials. */
  async function check() {
    if (!auth()) return { ok: false, text: 'No user or token: enter both and save first.' };
    try {
      const r = await fetch(`${site}/me/api/json`, { headers: { authorization: auth() }, signal: AbortSignal.timeout(10_000) });
      return r.ok ? { ok: true, text: `Jenkins at ${site} accepts the token.` } : { ok: false, text: `Jenkins answered HTTP ${r.status}.` };
    } catch (e) { return { ok: false, text: `Jenkins at ${site} did not answer (${e.cause?.code ?? e.message}).` }; }
  }

  return { name: 'Jenkins', url: site, configured: () => !!auth(), clearCache: () => { cache.clear(); details.clear(); }, stats, check,
    isFailed, failureSummary, branchJob, repoJobsOf, lastBuild, jobBuilds, buildFailure, runJob, rerun };
}
