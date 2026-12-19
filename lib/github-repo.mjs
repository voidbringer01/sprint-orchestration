/** The web host that goes with an API URL: api.github.com → github.com, https://ghe.example.com/api/v3 → ghe.example.com. */
export function webHost(api = 'https://api.github.com') {
  const u = new URL(api);
  return u.hostname === 'api.github.com' ? 'github.com' : u.host;
}

/** "https://github.com/o/r.git" | "git@github.com:o/r.git" | "ssh://git@github.com/o/r" → { owner, name } on `host`, else null. */
export function githubRepo(originUrl, host = 'github.com') {
  const h = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`(?:^|[@/])${h}[/:]([^/\\s]+)\\/([^/\\s]+?)(?:\\.git)?\\/?$`, 'i').exec(originUrl ?? '');
  return m ? { owner: m[1], name: m[2] } : null;
}
