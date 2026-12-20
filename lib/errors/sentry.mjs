const error = (status, message) => Object.assign(new Error(message), { status });
const slug = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(value);
const short = value => typeof value === 'string' && value.trim() && value.length <= 200;

export function createSentry({ organization, project, repo, token, request = fetch }) {
  const configured = () => !!token && slug(organization) && slug(project);
  async function issues(query, limit) {
    if (!configured()) throw error(409, 'Configure Sentry in Settings → Services.');
    const params = new URLSearchParams({ project, query, sort: 'new', limit, statsPeriod: '90d' });
    const url = 'https://sentry.io/api/0/organizations/' + organization + '/issues/?' + params;
    const response = await request(url, { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (!response?.ok) throw error(502, response ? 'Sentry HTTP ' + response.status + '. Check project access and rate limits.' : 'Sentry unavailable.');
    const rows = await response.json().catch(() => null);
    if (!Array.isArray(rows)) throw error(502, 'Invalid Sentry response.');
    return { rows, partial: rows.length >= limit || /rel="next";\s*results="true"/.test(response.headers.get('link') ?? '') };
  }
  async function forRelease(version) {
    if (typeof version !== 'string' || !/^[a-zA-Z0-9_@.+-]{1,200}$/.test(version) || version.toLowerCase() === 'latest')
      throw error(400, 'Enter an exact release version, for example api@1.2.3+42.');
    const result = await issues('firstRelease:"' + version + '"', 100);
    const rows = [];
    for (const item of result.rows) {
      const id = item?.shortId || item?.id, count = Number(item?.count);
      if (!short(id) || !short(item.title) || item.project?.slug !== project ||
          (item.firstRelease?.version && item.firstRelease.version !== version) ||
          !short(item.firstSeen) || !Number.isFinite(Date.parse(item.firstSeen)) || !Number.isSafeInteger(count) || count < 1) continue;
      rows.push({ id, version, repo: short(repo) ? repo.trim() : project, symptom: item.title.trim(), count,
        firstSeen: new Date(item.firstSeen).toISOString() });
    }
    return { rows, partial: result.partial || rows.length !== result.rows.length };
  }
  async function check() {
    try {
      await issues('', 1);
      return { ok: true, text: 'Connected to Sentry project ' + project };
    } catch (e) { return { ok: false, text: e.message }; }
  }
  return { configured, check, forRelease };
}
