import { discover, digest } from '../../lib/services/task-commands.mjs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, cpSync, readFileSync, writeFileSync, appendFileSync, readdirSync, existsSync, realpathSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { seedWorkspace } from '../../lib/setup.mjs';
import { decisionEntry } from '../../lib/decisions.mjs';
import { DEMO_FEATURES, seedFeatures } from './features.mjs';
import { LINKS } from './mock/grafana.mjs';
import { guideFile, renderGuide } from '../../lib/repo-guide.mjs';
import * as simulator from './simulator-code.mjs';
import { requirementsOf, withRequirements } from '../../lib/requirements.mjs';

const FIXTURE = fileURLToPath(new URL('../../test/fixtures/hq/', import.meta.url));
const FAKE_CLAUDE = fileURLToPath(new URL('fake-claude.mjs', import.meta.url));

// The port is a folder of its own: `hq-demo-4790` reads as ticket DEMO-4790, and every session in it would count for that ticket.
export const liveRoot = port => join(realpathSync.native(tmpdir()), 'hq-demo', String(port)); // git reports long paths, not 8.3 names

export function demoPaths(root = process.env.HQ_DEMO_ROOT ?? 'C:\\code') {
  root = resolve(root);
  const repos = join(root, 'demo');
  return { root, ws: join(root, 'hq'), repos, worktrees: join(repos, '_worktrees'), claude: join(root, 'claude'), codex: join(root, 'codex-sessions'), copilot: join(root, 'copilot-sessions'), remotes: join(repos, '_remote') };
}

export const serverEnv = (paths, port) => {
  const config = join(paths.ws, '.config');
  return {
    ...process.env, PORT: String(port), HQ_WORKSPACE: paths.ws, HQ_REPOS_ROOT: paths.repos, HQ_WORKTREES: paths.worktrees, CLAUDE_PROJECTS: paths.claude,
    HQ_SETTINGS: join(config, 'settings.json'), HQ_SECRETS: join(config, 'secrets.bin'), HQ_VAULT: join(config, 'vault.bin'), HQ_NOTES_DATA: join(paths.ws, 'notes'),
    HQ_LEGACY_ENV: 'off', HQ_FETCH_MINUTES: '0',
    HQ_DEMO_AGENTS: '1', CODEX_SESSIONS: paths.codex, COPILOT_SESSIONS: paths.copilot, HQ_CLAUDE: join(paths.root, 'fake-claude.cmd'), HQ_RUN_TIMEOUT_MS: '60000',
  };
};

export async function storeSecrets(base) {
  const secrets = { ...Object.fromEntries(['BITBUCKET_TOKEN', 'JENKINS_TOKEN', 'TRACKER_TOKEN', 'WIKI_TOKEN', 'SENTRY_TOKEN', 'GRAFANA_TOKEN'].map(name => [name, 'demo'])), CALENDAR_URL: 'https://calendar.example.com/private-demo/basic.ics' };
  for (const [name, value] of Object.entries(secrets)) {
    const r = await fetch(`${base}api/settings/secret`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hq': '1' }, body: JSON.stringify({ name, value }) });
    if (!r.ok) throw new Error(`could not store the demo ${name}: HTTP ${r.status}`);
  }
}

export const day = (offset, hhmm = '09:00') => `${new Date(Date.now() + offset * 864e5).toLocaleDateString('sv-SE')}T${hhmm}:00`;
const hoursAgo = h => new Date(Date.now() - h * 36e5).toISOString();

const gitEnv = date => ({ ...process.env, GIT_AUTHOR_NAME: 'Sam Demo', GIT_AUTHOR_EMAIL: 'dev@example.com', GIT_COMMITTER_NAME: 'Sam Demo',
  GIT_COMMITTER_EMAIL: 'dev@example.com', GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
const git = (cwd, args, date = day(-21)) => execFileSync('git', ['-C', cwd, ...args], { env: gitEnv(date), stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();

function commit(cwd, file, text, msg, date) {
  mkdirSync(dirname(join(cwd, file)), { recursive: true });
  writeFileSync(join(cwd, file), text);
  git(cwd, ['add', '-A'], date);
  git(cwd, ['commit', '-q', '-m', msg], date);
}

function repo(p, name, base, remotes) {
  const bare = join(remotes, 'acme', `${name}.git`);
  mkdirSync(bare, { recursive: true });
  git(bare, ['init', '-q', '--bare', '-b', base]);
  mkdirSync(p, { recursive: true });
  git(p, ['init', '-q', '-b', base]);
  commit(p, 'README.md', `# ${name}\n`, 'Initial import', day(-71));
  if (name === 'web-app') {
    const scripts = {
      test: 'node export.test.cjs',
      lint: 'node -e "console.error(\'Demo lint failure: unused variable\'); process.exitCode = 1"',
      build: 'node -e "const timer = setInterval(() => console.log(\'Building export assets...\'), 1000); setTimeout(() => clearInterval(timer), 45000)"',
    };
    commit(p, 'package.json', JSON.stringify({ name, private: true, scripts }, null, 2), 'Build setup', day(-23, '10:00'));
  } else commit(p, 'pom.xml', `<project><artifactId>${name}</artifactId></project>\n`, 'Build setup', day(-23, '10:00'));
  git(p, ['remote', 'add', 'origin', `https://bitbucket.org/acme/${name}.git`]);
  // HQ reads the configured URL (acme/<repo>); git fetches and pushes the bare repo (pushInsteadOf beats a global one), never bitbucket.org.
  for (const key of ['insteadOf', 'pushInsteadOf']) git(p, ['config', `url.${join(remotes, 'acme').replace(/\\/g, '/')}/.${key}`, 'https://bitbucket.org/acme/']);
  git(p, ['config', 'user.email', 'dev@example.com']);
  push(p, base);
}
const push = (p, branch) => git(p, ['push', '-q', 'origin', branch], git(p, ['log', '-1', '--format=%cI', branch]));

function buildRepos({ ws, repos, worktrees, remotes }) {
  for (const f of readdirSync(join(ws, 'sprint-57')).filter(f => /^DEMO-\d+\.md$/.test(f)))
    for (const [, name, base] of readFileSync(join(ws, 'sprint-57', f), 'utf8').matchAll(/^\| [\w-]+[^|]*\| `[^`]*\\demo\\([\w-]+)` \| (\w+)/gm))
      if (!existsSync(join(repos, name))) repo(join(repos, name), name, base, remotes);
  const at = name => join(repos, name);

  let p = at('orders-service');
  git(p, ['checkout', '-q', '-b', 'bugfix/DEMO-4109']);
  commit(p, 'src/PaymentCallbackHandler.java', 'class PaymentCallbackHandler {}\n', 'DEMO-4109 Handle a repeated payment callback', day(-9, '11:20'));
  commit(p, 'src/test/PaymentCallbackIT.java', 'class PaymentCallbackIT {}\n', 'DEMO-4109 Integration test: two callbacks in a row', day(-9, '15:05'));
  push(p, 'bugfix/DEMO-4109');
  git(p, ['checkout', '-q', 'develop']);
  git(p, ['merge', '-q', '--no-ff', '-m', 'Merged in bugfix/DEMO-4109 (pull request #212)', 'bugfix/DEMO-4109'], day(-7, '10:00'));
  push(p, 'develop');

  p = at('inventory-service');
  commit(p, 'src/stock/StockService.java', 'class StockService {}\n', 'Keep the stock per article', day(-22));
  commit(p, 'src/reservations/ReservationService.java', 'class ReservationService {}\n', 'Reserve stock for open orders', day(-15));
  push(p, 'develop');

  for (const [i, name] of ['orders-service', 'billing-service', 'inventory-service', 'notification-service'].entries()) {
    p = at(name);
    git(p, ['checkout', '-q', '-b', 'feature/DEMO-4094']);
    commit(p, 'pom.xml', `<project><artifactId>${name}</artifactId><events-lib>2.4.0</events-lib></project>\n`, 'DEMO-4094 events-lib 2.4', day(i > 1 ? -2 : -3, `1${i}:30`));
    push(p, 'feature/DEMO-4094');
    git(p, ['checkout', '-q', 'develop']);
  }

  p = at('customer-service');
  commit(p, '.bitbucket/CODEOWNERS', '# Who reviews what\nsrc/  @linus privacy@example.com @acme/data\npom.xml  @acme/platform\n', 'Add code owners', day(-20));
  push(p, 'develop');
  git(p, ['checkout', '-q', '-b', 'feature/DEMO-4033']);
  commit(p, 'src/ExportController.java', 'class ExportController {}\n', 'DEMO-4033 Export endpoint (streams JSON)', day(-2, '14:10'));
  commit(p, 'src/ExportService.java', 'class ExportService {}\n', 'DEMO-4033 Collect profile, addresses and consents', day(-1, '10:40'));
  push(p, 'feature/DEMO-4033');
  git(p, ['checkout', '-q', 'develop']);
  const web = join(worktrees, 'DEMO-4033-web-app');
  git(at('web-app'), ['worktree', 'add', '-q', '-b', 'feature/DEMO-4033', web, 'develop']);
  commit(web, 'src/customer/ExportButton.tsx', 'export const ExportButton = () => null;\n', 'DEMO-4033 Export button on the customer page', day(-1, '16:00'));
  commit(web, 'src/routes.tsx', "export const routes = ['/customers/:id/export'];\n", 'DEMO-4033 Route to the export page', day(-1, '16:30'));
  commit(web, 'docs/decisions/DEMO-4033.md', `# DEMO-4033 decisions

${decisionEntry({ date: day(-9).slice(0, 10), decision: 'Export only the visible columns', learned: true })}

${decisionEntry({ date: day(-3).slice(0, 10), decision: 'Export one CSV file per customer', why: 'Support opens it in Excel', alternatives: 'A ZIP file with one JSON file per service',
    id: 'decision-export-csv', owner: 'Ada Lovelace', revisit: day(-1).slice(0, 10) })}
`, 'DEMO-4033 Record the export format', day(-1, '16:35'));
  commit(web, 'export.test.cjs', `const assert = require('node:assert/strict');
const routes = require('node:fs').readFileSync('src/routes.tsx', 'utf8');
assert.ok(routes.includes('/customers/:id/export'));
console.log('ok 1 - Customer export route is registered');
console.log('1..1');
`, 'Check customer export routing', day(-1, '16:45'));
  // Both add src/routes.tsx: Check branch conflicts on the Repos page has a pair to show.
  p = at('web-app');
  git(p, ['checkout', '-q', '-b', 'feature/DEMO-4123']);
  commit(p, 'src/routes.tsx', "export const routes = ['/holidays/:id/edit'];\n", 'DEMO-4123 Routes to edit and delete a holiday', hoursAgo(5));
  git(p, ['checkout', '-q', 'develop']);

  git(at('billing-service'), ['worktree', 'add', '-q', join(worktrees, 'DEMO-4094-billing-service'), 'feature/DEMO-4094']);

  const put = (dir, files) => { for (const [file, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); } };
  p = at('simulator-common');
  put(p, simulator.before);
  commit(p, 'core/README.md', '# core\n\nRuns the scenarios.\n', 'Scenario runner', day(-20));
  push(p, 'develop');
  for (const name of ['simulator-common', 'payment-simulator'])
    git(at(name), ['worktree', 'add', '-q', '-b', 'feature/DEMO-4122', join(worktrees, `DEMO-4122-${name}`), 'develop']);
  const sc = join(worktrees, 'DEMO-4122-simulator-common');
  for (const [file, text] of Object.entries(simulator.committed))
    commit(sc, file, text, `DEMO-4122 ${file.endsWith('Test.java') ? 'Test CustomerFactory' : 'CustomerFactory: one customer per scenario'}`, hoursAgo(3));
  put(sc, simulator.uncommitted);

  // Teammates' PRs waiting for my review: Review with agent fetches their branches.
  p = at('orders-service');
  git(p, ['checkout', '-q', '-b', 'feature/DEMO-4140']);
  commit(p, 'src/main/java/com/acme/orders/payment/RetryPolicy.java', 'class RetryPolicy {}\n', 'DEMO-4140 Retry policy with exponential backoff', hoursAgo(22));
  commit(p, 'src/main/java/com/acme/orders/payment/PaymentClient.java', 'class PaymentClient {}\n', 'DEMO-4140 Retry the payment client calls', hoursAgo(21));
  push(p, 'feature/DEMO-4140');
  git(p, ['checkout', '-q', 'develop']);
  p = at('customer-service');
  git(p, ['checkout', '-q', '-b', 'feature/DEMO-4087']);
  commit(p, 'src/PostcodeValidator.java', 'class PostcodeValidator {}\n', 'DEMO-4087 Validate EU postcodes per country', hoursAgo(72));
  push(p, 'feature/DEMO-4087');
  git(p, ['checkout', '-q', 'develop']);
  // The review worktree of a PR merged since: the PRs page offers to remove it.
  git(at('orders-service'), ['worktree', 'add', '-q', '--detach', join(worktrees, 'review-orders-service-PR212'), 'bugfix/DEMO-4109']);
  return { reviewed: git(at('orders-service'), ['rev-parse', 'feature/DEMO-4140']) };
}

const review = commit => ({
  meta: { repo: 'orders-service', id: 221, title: 'DEMO-4140 Retry policy for the payment client', url: 'https://bitbucket.org/acme/orders-service/pull-requests/221',
    author: 'Linus Example', source: 'feature/DEMO-4140', destination: 'develop', commit, rules: 'ponytail-review + code-review' },
  'ponytail-review': { summary: 'Retry policy works, but it retries non-idempotent POSTs and the backoff has no ceiling.', findings: [
    { file: 'src/main/java/com/acme/orders/payment/PaymentClient.java', line: 57, severity: 'blocker', category: 'bug',
      issue: 'POST /charges is retried on a read timeout: a slow but successful charge is charged twice.',
      suggested_fix: 'Retry only idempotent calls, or send an Idempotency-Key header with the charge.', detected_pattern: 'retry-non-idempotent' },
    { file: 'src/main/java/com/acme/orders/payment/RetryPolicy.java', line: 23, severity: 'major', category: 'bug',
      issue: 'Backoff doubles without a ceiling: attempt 8 waits over 2 minutes while the HTTP request thread is held.',
      suggested_fix: 'Cap the delay (e.g. 5 s) and the total time.', detected_pattern: 'unbounded-backoff' }] },
  'code-review': { summary: 'One test gap; otherwise fine.', findings: [
    { file: 'src/test/java/com/acme/orders/payment/PaymentClientTest.java', line: null, severity: 'minor', category: 'tests',
      issue: 'No test for the give-up path after the last attempt.', suggested_fix: 'Add a test that the last failure is rethrown with the attempt count.',
      detected_pattern: 'missing-failure-test' }] },
});

export function settings({ repos, worktrees }) {
  const instance = { name: 'Demo', projectKey: 'DEMO', baseBranch: 'develop', featurePrefix: 'feature/', bugPrefix: 'bugfix/',
    reposRoot: repos, worktreesRoot: worktrees, gitWorkspace: 'acme', onboarded: true, reviewSlots: '@acme/data: Mon 1, Tue 1, Wed 1, Thu 1, Fri 1' };
  const jobs = Object.fromEntries(['orders-service', 'billing-service', 'inventory-service', 'notification-service', 'customer-service', 'web-app', 'simulator-common']
    .map(r => [r, { ci: `job/${r}`, artifact: `job/${r}-artifact`, artifactParams: 'BRANCH={branch}', deploy: 'job/deploy-test', deployParams: `SERVICE=${r}` }]));
  return { instance, profile: 'default', profiles: { default: { name: 'Default', features: DEMO_FEATURES, workspaces: {
    bitbucket: { user: 'dev@example.com' },
    jenkins: { url: 'https://jenkins.example.com', user: 'sam', repos: jobs },
    tracker: { type: 'jira', url: 'https://tracker.example.com', user: 'dev@example.com' },
    wiki: { url: 'https://wiki.example.com', user: 'dev@example.com', space: 'ACME' },
    sentry: { organization: 'acme', project: 'orders-service' },
    grafana: LINKS,
    gitfetch: { minutes: 0 },
    claude: { ticketUsd: 1, writeRunUsd: 0.3 },
  } } } };
}

// A workflow step kept in the workspace (docs/workflow.md): a script action that only reads git.
const SMOKE_STEP = `import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export default {
  label: 'Smoke test on test',
  create: () => ({
    after: 'done',
    hint: 'Check the deployed services by hand once the ticket is done; mark the step done when they answer.',
    actions: [{ label: 'Show the last commit per repo', shows: 'Runs git log -1 in each repo of the ticket.', primary: true,
      run: async ({ repos }) => {
        const lines = await Promise.all(repos.map(async r => {
          const { stdout } = await promisify(execFile)('git', ['-C', r.worktree ?? r.path, 'log', '-1', '--format=%h %s']).catch(e => ({ stdout: e.message }));
          return \`\${r.name}: \${stdout.trim()}\`;
        }));
        return lines.join('\\n') || 'The ticket has no repos.';
      } }],
  }),
};
`;

function buildWorkspace(paths) {
  const { ws } = paths;
  const s = settings(paths);
  seedWorkspace(ws, s.instance, { gitInit: true });
  mkdirSync(join(ws, 'templates', 'presets'), { recursive: true });
  cpSync(new URL('posttask.md', import.meta.url), join(ws, 'templates', 'presets', 'posttask.md'));
  appendFileSync(join(ws, '.gitignore'), '.mcp.json\n'); // HQ adds it at its start, after the commits below
  cpSync(join(FIXTURE, 'product'), join(ws, 'product'), { recursive: true });
  cpSync(join(FIXTURE, 'sprint-57'), join(ws, 'sprint-57'), { recursive: true });
  cpSync(join(FIXTURE, 'REPOS.md'), join(ws, 'REPOS.md'));
  for (const file of [join(ws, 'REPOS.md'), ...readdirSync(join(ws, 'sprint-57')).map(f => join(ws, 'sprint-57', f))])
    writeFileSync(file, readFileSync(file, 'utf8').replaceAll('C:\\code\\', `${paths.root}\\`));
  writeFileSync(join(ws, '.config', 'settings.json'), JSON.stringify(s, null, 2));
  const { reviewed } = buildRepos(paths);
  for (const [kind, body] of Object.entries(review(reviewed))) writeFileSync(join(ws, 'reviews', `orders-service-PR221.${kind}.json`), JSON.stringify(body, null, 2));

  const readme = join(ws, 'sprint-57', 'README.md');
  const edit = (file, fn) => writeFileSync(file, fn(readFileSync(file, 'utf8')));
  edit(readme, t => t.replace(/\d{4}-\d{2}-\d{2} → \d{4}-\d{2}-\d{2}/, `${day(-11).slice(0, 10)} → ${day(3).slice(0, 10)}`));
  edit(join(ws, 'sprint-57', 'DEMO-4061.md'), t => t.replace('## Goal',
    `- **Blocked by:** DEMO-4094\n- **Estimate:** 2 days\n- **Needed by:** ${day(3).slice(0, 10)}\n\n## Goal`));
  edit(join(ws, 'sprint-57', 'DEMO-4122.md'), t => t.replace('## Repositories', `## Acceptance criteria\n${simulator.criteria.map(c => `- ${c}`).join('\n')}\n\n## Repositories`));
  edit(join(ws, 'sprint-57', 'DEMO-4094.md'), t => t.replace('## Goal', '- **Estimate:** 1 day\n\n## Goal'));
  edit(join(ws, 'sprint-57', 'DEMO-4033.md'), t => t.replace('## Acceptance criteria',
    '## Acceptance criteria\n- Register the customer export route at /customers/:id/export')
    .replace('## Risks / notes', '## Risks / notes\n- File format: see [decision-export-csv].'));
  writeFileSync(join(ws, 'sprint-57', 'DEMO-4033-pages.json'), JSON.stringify([
    { id: '98311', title: 'Customer data export: specification', url: 'https://wiki.example.com/wiki/spaces/ACME/pages/98311' }], null, 2) + '\n');
  writeFileSync(join(ws, 'sprint-57', 'DEMO-4033-pr.md'), `# customer-service: DEMO-4033 Export endpoint for customer data

Customers can ask for the data we keep about them. This adds \`GET /customers/{id}/export\`, which streams the profile,
the addresses and the consents as one CSV file.

## Testing
- Unit tests for the collector; integration test with a customer without addresses.

Ticket: https://tracker.example.com/browse/DEMO-4033

# web-app: DEMO-4033 Export button on the customer page

Adds the button that downloads the export of customer-service.
`);
  writeFileSync(join(ws, 'sprint-57', 'DEMO-4094-test-plan.md'), `# DEMO-4094 test plan: Event consumers → events-lib 2.4

Plan: [DEMO-4094.md](DEMO-4094.md) · PRs: orders-service #219, billing-service #87, inventory-service #64, notification-service #41

Result legend: ✅ pass · ❌ fail · ⏳ not run yet · ➖ n/a

## Test cases

| # | Case | Level | Steps | Expected | Result |
|---|---|---|---|---|---|
| T1 | Every service builds on events-lib 2.4 | L1 | \`mvn verify\` per repo | green | ✅ |
| T2 | Consumer reads again after a broker restart | L2 | restart the local broker, send one event | the event is handled once | ❌ |
| T3 | No duplicate invoice on a redelivered event | L2 | send InvoiceCreated twice | one invoice | ✅ |
| T4 | Consumers on the test environment survive a broker failover | L4 | fail the broker over after deploy | no consumer stops | ⏳ |

## Results log

### ${day(-1).slice(0, 10)}: L1 and L2 on the ticket branches
- T2 ❌ in billing-service: ReconnectIT waits a fixed 5 s and the consumer is still RECONNECTING (build #18).
`);
  writeFileSync(join(ws, 'sprint-57', 'DEMO-4109-release.md'), `RELEASE INFO:
- Config/ENV: none
- Secrets: none
- DB/seed: none
- Runtime data: none
- Index/data formats: none
- Order/dependencies: orders-service only
- Manual steps + check: none; a repeated payment callback logs "callback already handled" and answers 200
- Environments: verified on test
- Rollback: redeploy the previous orders-service version

HQ flag | repeat-callback | Ada Lovelace | ${day(-1).slice(0, 10)} | pending | No order stuck for two weeks | ${day(-7).slice(0, 10)}
`);
  mkdirSync(join(ws, 'workflows'), { recursive: true });
  writeFileSync(join(ws, 'workflows', 'DEMO-4109.json'), `${JSON.stringify({ marks: { testplan: { state: 'skipped', at: hoursAgo(8 * 24) } }, history: [] }, null, 2)}\n`);
  lastSprint(ws);
  mkdirSync(join(ws, 'adapters', 'workflow'), { recursive: true });
  writeFileSync(join(ws, 'adapters', 'workflow', 'smoke.mjs'), SMOKE_STEP);
  git(ws, ['add', '-A'], day(-4, '08:00'));
  git(ws, ['commit', '-q', '-m', 'Sprint 57 plans'], day(-4, '08:00'));

  const setStatus = (key, status, row = status) => {
    edit(join(ws, 'sprint-57', `${key}.md`), t => t.replace(/^- \*\*Status:\*\* .*$/m, `- **Status:** ${status}`));
    edit(readme, t => t.replace(new RegExp(`(\\| ${key} \\|(?:[^|]*\\|){3}) [^|]* \\|`), `$1 ${row} |`));
  };
  setStatus('DEMO-4033', 'in progress', 'in progress — 3 open questions for Ada');
  setStatus('DEMO-4122', 'in progress');
  for (const key of ['DEMO-4122', 'DEMO-4123']) edit(join(ws, 'sprint-57', `${key}.md`), t => t.replace(/^- \*\*Status:\*\* .*$/m, '$&\n- **Review team:** @acme/data'));
  git(ws, ['add', '-A'], hoursAgo(5));
  git(ws, ['commit', '-q', '-m', 'Start DEMO-4033 and DEMO-4122'], hoursAgo(5));
  writeEvents(ws);
}

// One done ticket in an earlier sprint: the reusable checklist compares two.
function lastSprint(ws) {
  const dir = join(ws, 'sprint-56'), at = hoursAgo(17 * 24);
  mkdirSync(dir);
  writeFileSync(join(dir, 'README.md'), `# DEMO Sprint 56 — ${day(-25).slice(0, 10)} → ${day(-12).slice(0, 10)}

| Ticket | Title | Type / SP | Repos | Status | Plan |
|---|---|---|---|---|---|
| DEMO-4031 | Show the invoice number in the order history | story / 2 | orders-service | done | [plan](DEMO-4031.md) |
`);
  writeFileSync(join(dir, 'DEMO-4031.md'), `# DEMO-4031: Show the invoice number in the order history

- **Ticket:** https://tracker.example.com/browse/DEMO-4031
- **Type / SP / Priority:** story / 2 / Medium
- **Status:** done

## Goal
A customer finds the invoice of an order without asking support.

## Plan
1. Add the invoice number to the order history.
`);
  const marks = Object.fromEntries(['plan', 'implement', 'review', 'testplan', 'pr', 'feedback', 'done', 'release', 'posttask'].map(id => [id, { state: 'done', at }]));
  writeFileSync(join(ws, 'workflows', 'DEMO-4031.json'), `${JSON.stringify({ marks, history: [] }, null, 2)}\n`);
}

// What HQ would have logged before the demo starts: earlier tickets' status moves give the Kanban flow its cycle times,
// and the sprint's CI and PR history gives the risk radar its "since".
function writeEvents(ws) {
  const status = (daysAgo, key, to) => ({ at: hoursAgo(daysAgo * 24), kind: 'hq.ticket.status', key, text: `Status → ${to}` });
  const pr = (hours, kind, key, repo, id, text) => ({ at: hoursAgo(hours), kind, key, repo, ref: String(id), url: `https://bitbucket.org/acme/${repo}/pull-requests/${id}`, text: `${repo} PR #${id}${text}` });
  const past = [[4001, 60, 55], [4004, 52, 50], [4008, 45, 38], [4012, 40, 36], [4017, 33, 31], [4020, 28, 21], [4026, 24, 22], [4031, 20, 17]]
    .flatMap(([n, from, to]) => [status(from, `DEMO-${n}`, 'in progress'), status(to, `DEMO-${n}`, 'done')]);
  const events = [...past,
    status(10, 'DEMO-4109', 'in progress'), status(7, 'DEMO-4109', 'done'),
    pr(9 * 24, 'pr.opened', 'DEMO-4109', 'orders-service', 212, ' opened'),
    pr(8 * 24, 'pr.approved', 'DEMO-4109', 'orders-service', 212, ' approved (1)'),
    pr(7.5 * 24, 'pr.merged', 'DEMO-4109', 'orders-service', 212, ' merged'),
    status(9, 'DEMO-4094', 'in progress'), status(3, 'DEMO-4094', 'PR'),
    status(5 / 24, 'DEMO-4033', 'in progress'), status(5 / 24, 'DEMO-4122', 'in progress'),
    pr(4 * 24, 'pr.opened', 'DEMO-4094', 'notification-service', 41, ' opened'),
    pr(50, 'pr.opened', 'DEMO-4094', 'orders-service', 219, ' opened'),
    pr(48, 'pr.opened', 'DEMO-4094', 'billing-service', 87, ' opened'),
    { at: hoursAgo(19), kind: 'ci.failed', key: 'DEMO-4094', repo: 'billing-service', url: 'https://jenkins.example.com/job/billing-service/job/feature%252FDEMO-4094/18/', text: 'CI failed on billing-service' },
    pr(19, 'pr.changes', 'DEMO-4094', 'billing-service', 87, ': changes requested'),
  ].sort((a, b) => a.at.localeCompare(b.at));
  mkdirSync(join(ws, 'events'), { recursive: true });
  for (const [month, list] of Map.groupBy(events, e => e.at.slice(0, 7)))
    writeFileSync(join(ws, 'events', `${month}.jsonl`), list.map(e => JSON.stringify(e)).join('\n') + '\n');
}

const slug = p => p.replace(/[^A-Za-z0-9]/g, '-');
const say = text => ({ content: [{ type: 'text', text }], stop: 'end_turn' });
const note = text => ({ content: [{ type: 'text', text }] });
const tool = (id, name, input, text) => ({ content: [...(text ? [{ type: 'text', text }] : []), { type: 'tool_use', id, name, input }], stop: 'tool_use' });

function transcript(dir, { cwd, branch, title, lines }) {
  const id = randomUUID();
  const folder = join(dir, slug(cwd));
  mkdirSync(folder, { recursive: true });
  const base = { cwd, gitBranch: branch, sessionId: id, entrypoint: 'cli', version: '2.1.0' };
  const out = [{ type: 'custom-title', customTitle: title, sessionId: id }];
  for (const [i, [minutesAgo, kind, body]] of lines.entries()) {
    const timestamp = new Date(Date.now() - minutesAgo * 60_000).toISOString();
    if (kind === 'user') out.push({ ...base, type: 'user', timestamp, message: { role: 'user', content: body } });
    else if (kind === 'result') out.push({ ...base, type: 'user', timestamp, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: body.id, content: body.text }] } });
    else out.push({ ...base, type: 'assistant', timestamp, message: { id: `msg_${id}_${i}`, role: 'assistant', model: 'claude-opus-5-5', stop_reason: body.stop, content: body.content,
      usage: { input_tokens: 900 + i * 310, output_tokens: 600 + i * 420, cache_creation_input_tokens: 4200, cache_read_input_tokens: 38000 + i * 5100 } } });
  }
  // The server reads a known transcript only past its last offset, so a re-stamp is a new session in a new file.
  writeFileSync(join(folder, `${id}.jsonl`), out.map(o => JSON.stringify(o)).join('\n') + '\n');
  return id;
}

export function writeSessions({ ws, repos, worktrees, claude } = demoPaths()) {
  // The running server watches this folder, and a watcher does not survive its folder being deleted.
  mkdirSync(claude, { recursive: true });
  for (const f of readdirSync(claude)) rmSync(join(claude, f), { recursive: true, force: true });
  const ids = {}, session = (name, o) => { ids[name] = transcript(claude, o); };
  const sc = join(worktrees, 'DEMO-4122-simulator-common'), web = join(worktrees, 'DEMO-4033-web-app');
  session('demo-4122', { cwd: sc, branch: 'feature/DEMO-4122', title: 'DEMO-4122 CustomerFactory', lines: [
    [95, 'user', 'DEMO-4122: Implement the plan in sprint-57/DEMO-4122.md. Work in the ticket worktrees; ask me before anything leaves this machine.'],
    [94, 'a', tool('t1', 'Read', { file_path: join(ws, 'sprint-57', 'DEMO-4122.md') })],
    [94, 'result', { id: 't1', text: '# DEMO-4122 …' }],
    ...[87, 80, 73, 66].map(m => [m, 'a', note('Adding CustomerFactory to the simulators.')]),
    [60, 'a', tool('t2', 'Bash', { command: 'mvn -q verify' }, 'CustomerFactory is in; running the core module tests.')],
    [57, 'result', { id: 't2', text: '[INFO] BUILD SUCCESS' }],
    [50, 'user', 'Use it in the scenario runner too.'],
    ...[44, 37, 30, 23, 16, 9].map(m => [m, 'a', note('Looking at how ScenarioRunner picks its customers.')]),
    [0, 'a', tool('t3', 'Edit', { file_path: join(sc, 'core/src/main/java/com/acme/simulator/ScenarioRunner.java'), old_string: 'customerId(1)', new_string: 'customers.create()' },
      'Replacing the hard-coded ids in ScenarioRunner with CustomerFactory.')],
  ] });
  session('demo-4033', { cwd: web, branch: 'feature/DEMO-4033', title: 'DEMO-4033 Export button', lines: [
    [180, 'user', 'DEMO-4033: Implement the plan in sprint-57/DEMO-4033.md.'],
    ...[172, 165, 158, 151].map(m => [m, 'a', note('Wiring the export endpoint to the button.')]),
    [145, 'user', 'Keep the button disabled while the export runs.'],
    ...[138, 130, 125].map(m => [m, 'a', note('The button shows a spinner while it runs.')]),
    [120, 'a', tool('u1', 'Write', { file_path: join(web, 'src', 'customer', 'ExportButton.tsx'), content: '…' })],
    [119, 'result', { id: 'u1', text: 'ok' }],
    [24, 'a', say('The endpoint in customer-service and the button are done. Before I touch config-repo I need two answers (also written to the plan as Q1 and Q2):\n\n'
      + '1. Which permission guards the export: a new `customer.export`, or the existing `customer.read`?\n2. Do order lines go into the export, or only the customer record?\n\n'
      + 'Answer them on the ticket page and tell me to continue.')],
  ] });
  session('demo-4123', { cwd: join(repos, 'calendar-service'), branch: 'develop', title: 'DEMO-4123 holidays', lines: [
    [40, 'user', 'DEMO-4123: Implement the plan in sprint-57/DEMO-4123.md.'],
    [7, 'a', tool('v1', 'Bash', { command: `git -C ${join(repos, 'calendar-service')} worktree add ${join(worktrees, 'DEMO-4123-calendar-service')} -b feature/DEMO-4123 origin/develop` },
      'Creating the ticket worktree.')],
  ] });
  session('demo-4094', { cwd: join(repos, 'orders-service'), branch: 'feature/DEMO-4094', title: 'DEMO-4094 events-lib 2.4', lines: [
    [26 * 60, 'user', 'DEMO-4094: Implement the plan in sprint-57/DEMO-4094.md.'],
    [25 * 60, 'a', tool('w1', 'Bash', { command: 'mvn -q verify' })],
    [25 * 60 - 4, 'result', { id: 'w1', text: '[INFO] BUILD SUCCESS' }],
    [24 * 60, 'a', say('All four services are on events-lib 2.4 and pushed. PR descriptions are in sprint-57.')],
  ] });
  session('demo-planning', { cwd: ws, branch: 'main', title: 'Sprint 57 planning', lines: [
    [3 * 24 * 60, 'user', 'Plan sprint 57: DEMO-4033, DEMO-4061, DEMO-4094, DEMO-4109, DEMO-4122, DEMO-4123.'],
    [3 * 24 * 60 - 30, 'a', say('Plans are written; the board is in sprint-57/README.md.')],
  ] });
  writeFileSync(join(ws, '.config', 'demo-sessions.json'), JSON.stringify(ids, null, 2));
  return ids;
}

// The demo's paths come from %~dp0: cmd reads a batch file in the OEM code page and expands %, so a path written into it could break.
export function fakeClaude(root) {
  cpSync(FAKE_CLAUDE, join(root, 'fake-claude.mjs'));
  for (const f of ['fake-standup.mjs', 'fake-guide.mjs']) cpSync(join(FAKE_CLAUDE, '..', f), join(root, f));
  writeFileSync(join(root, 'fake-claude.cmd'), ['@echo off', 'chcp 65001 >nul', 'set "HQ_FAKE_CLAUDE_DIR=%~dp0"', 'set "CLAUDE_PROJECTS=%~dp0claude"',
    `"${process.execPath.replaceAll('%', '%%')}" "%~dp0fake-claude.mjs" %*`, ''].join('\r\n'));
}

// The sprint's plans become the one Kanban board; a row done a month ago is ready to archive.
function toKanban(ws) {
  const file = join(ws, '.config', 'settings.json'), s = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...s, instance: { ...s.instance, method: 'kanban' } }, null, 2));
  git(ws, ['mv', 'sprint-57', 'board']);
  const readme = join(ws, 'board', 'README.md'), edit = fn => writeFileSync(readme, fn(readFileSync(readme, 'utf8')));
  edit(t => t.replace(/^# .*$/m, '# DEMO board'));
  git(ws, ['commit', '-q', '-am', 'Move to one Kanban board'], hoursAgo(4));
  edit(t => t.replace(/^(\| DEMO-4061 \|.*\n)/m, '$1| DEMO-4012 | Show the order number in the payment mail | story / 1 | notification-service | done |  |\n'));
  git(ws, ['commit', '-q', '-am', 'DEMO-4012 done'], day(-30));
}

function seedHistory({ ws, worktrees }, quota) {
  const runs = join(ws, 'runs');
  mkdirSync(runs, { recursive: true });
  [0.06, 0.09, 0.04, 0.03, 0.03].forEach((costUsd, i) => {
    if (i === 3 && !quota) return;
    const startedAt = hoursAgo(30 + i), key = 'DEMO-4094';
    const id = startedAt.slice(0, 10) + '_' + key + '_demo' + i;
    const run = { id, key, startedAt, finishedAt: startedAt, kind: 'triage', agent: 'claude', costUsd,
      about: 'Triage billing-service build #18', ok: i < 3, interrupted: i === 4, result: 'Checked the broker reconnect test.' };
    if (i === 3) Object.assign(run, { costUnknown: true, quota: { rejected: true }, error: 'Provider limit reached' });
    writeFileSync(join(runs, id + '.json'), JSON.stringify(run));
  });
  const checked = withRequirements(simulator.agentReview, simulator.answer, requirementsOf({ md: readFileSync(join(ws, 'sprint-57', 'DEMO-4122.md'), 'utf8') }));
  for (const f of checked.findings) if (f.category === 'requirement') f.code = '    System.out.println("started " + name);';
  const reviewed = hoursAgo(1), reviewId = reviewed.slice(0, 10) + '_DEMO-4122_demo';
  writeFileSync(join(runs, reviewId + '.json'), JSON.stringify({ id: reviewId, key: 'DEMO-4122', startedAt: reviewed, finishedAt: reviewed, kind: 'review', agent: 'claude', costUsd: 0,
    repo: 'simulator-common', branch: 'feature/DEMO-4122', about: 'Review of simulator-common', ok: true, result: simulator.agentReview.summary, review: checked,
    commit: git(join(worktrees, 'DEMO-4122-simulator-common'), ['rev-parse', 'HEAD']) }));
  const cwd = join(worktrees, 'DEMO-4033-web-app'), head = git(cwd, ['rev-parse', 'HEAD']);
  const test = discover({ cwd, head }).choices.find(c => c.id === 'test');
  if (!test) return;
  const commandId = digest([test.id, test.command, test.script, test.source]);
  const history = ['passed', 'failed', 'failed'].map((state, i) => {
    const started = Date.parse(hoursAgo(i + 1));
    return { id: 'demo-export-' + i, key: 'DEMO-4033', repo: 'web-app', task: 'test', head, dirty: 0,
      commandId, environment: 'win32 x64 Node 22', started, ended: started + 1500, state, code: i ? 1 : 0,
      casesIncomplete: i === 2, cases: [{ name: 'Customer export route is registered', passed: !i }] };
  });
  writeFileSync(join(ws, '.config', 'task-history.json'), JSON.stringify(history));
}

/** One guide that the code has moved away from, one that was replaced twice. */
function seedGuides({ ws, repos }) {
  const write = (name, rev, days, replaced, purpose, parts) => {
    mkdirSync(join(ws, 'ref', 'repos'), { recursive: true });
    writeFileSync(join(ws, guideFile(name)), renderGuide({ name, commit: git(join(repos, name), ['rev-parse', rev]).trim(), date: day(days).slice(0, 10), replaced,
      text: `## Purpose\n\n${purpose}\n\n## Main parts\n\n${parts}\n\n## How they connect\n\nIt reads and sends events with the events-lib library, so no other service calls it directly.\n\n## Contributing\n\nSee \`README.md\`.` }));
  };
  write('inventory-service', 'origin/develop~1', -22, [], 'Knows how many of each article are in the warehouse. The orders service and the web app use it.', '- `src/stock`: the stock per article and what changes it.');
  write('billing-service', 'origin/develop', -4, [{ date: day(-4).slice(0, 10), wrong: 'The list of libraries named an old version' }, { date: day(-19).slice(0, 10), wrong: 'The list of libraries was not complete' }],
    'Writes the invoice for a paid order and mails it.', '- `pom.xml`: the build and the libraries it uses.');
}

export function buildDemo(paths = demoPaths(), { kanban = false, quota = false } = {}) {
  for (const d of [paths.ws, paths.repos, paths.claude, paths.codex, paths.copilot, join(paths.root, 'calls.jsonl'), join(paths.root, 'claude.json')]) rmSync(d, { recursive: true, force: true });
  for (const d of [paths.worktrees, paths.codex, paths.copilot]) mkdirSync(d, { recursive: true });
  buildWorkspace(paths);
  seedHistory(paths, quota);
  seedGuides(paths);
  if (kanban) toKanban(paths.ws);
  seedFeatures(paths.ws, kanban ? { dir: 'board', n: 1 } : { dir: 'sprint-57', n: 57 });
  git(paths.ws, ['add', '-A'], hoursAgo(4));
  git(paths.ws, ['commit', '-q', '-m', 'Product ideas, a success measure and a reply'], hoursAgo(4));
  writeSessions(paths);
  fakeClaude(paths.root);
  return paths;
}
