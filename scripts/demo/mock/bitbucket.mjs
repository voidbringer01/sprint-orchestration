import { join } from 'node:path';
import { execFileOff } from '../../../lib/offthread.mjs';
import { H, iso, json } from './common.mjs';

const user = (name, uuid = `{${name}}`) => ({ display_name: name, uuid, nickname: name.split(' ')[0].toLowerCase() });
const ME = user('Sam Demo', '{me}');
const ADA = user('Ada Lovelace'), GRACE = user('Grace Hopper'), ALAN = user('Alan Turing'), LINUS = user('Linus Example');

// The branches as the demo's bare repo has them, so a PR's head is a commit the ticket worktree knows; a push moves it.
async function readHeads(repo) {
  if (!process.env.HQ_REPOS_ROOT) return;
  const { stdout } = await execFileOff('git', ['--git-dir', join(process.env.HQ_REPOS_ROOT, '_remote', 'acme', `${repo}.git`), 'for-each-ref', '--format=%(refname:lstrip=2) %(objectname:short=12)', 'refs/heads'],
    { windowsHide: true }).catch(() => ({ stdout: '' }));
  const heads = new Map(stdout.split('\n').filter(Boolean).map(l => l.split(' ')));
  for (const { source } of PRS[repo] ?? []) source.commit.hash = heads.get(source.branch.name) ?? source.commit.hash;
}
const pr = (id, repo, branch, title, { state = 'OPEN', author = ME, people = [], comments = 0, tasks = 0, created = 30 * H, mergeHash, head = `abc${id}def`, to = 'develop', conflicts = false } = {}) => ({
  id, title, state, created_on: iso(created), updated_on: iso(created / 3), comment_count: comments, task_count: tasks, author,
  links: { html: { href: `https://bitbucket.org/acme/${repo}/pull-requests/${id}` } },
  source: { branch: { name: branch }, commit: { hash: head } }, destination: { branch: { name: to } },
  merge_commit: mergeHash ? { hash: mergeHash } : null, conflicts,
  participants: people.map(([u, st], i) => ({ user: u, role: 'REVIEWER', state: st, approved: st === 'approved',
    participated_on: st ? iso((st === 'approved' ? 10 - i : 19) * H) : null })),
  reviewers: people.map(([u]) => u),
});
const seedPrs = () => ({
  'orders-service': [
    pr(212, 'orders-service', 'bugfix/DEMO-4109', 'DEMO-4109 Handle a repeated payment callback', { state: 'MERGED', people: [[ALAN, 'approved'], [LINUS, 'approved']], comments: 3, created: 8 * 24 * H, mergeHash: 'm212' }),
    pr(219, 'orders-service', 'feature/DEMO-4094', 'DEMO-4094 events-lib 2.4', { people: [[LINUS, 'approved'], [GRACE, 'approved']], comments: 1, created: 50 * H }),
    pr(221, 'orders-service', 'feature/DEMO-4140', 'DEMO-4140 Retry policy for the payment client', { author: LINUS, people: [[ME, null], [ALAN, null]], comments: 4, created: 20 * H }),
  ],
  'billing-service': [pr(87, 'billing-service', 'feature/DEMO-4094', 'DEMO-4094 events-lib 2.4', { people: [[LINUS, 'changes_requested'], [GRACE, null]], comments: 6, tasks: 1, created: 48 * H })],
  'inventory-service': [pr(64, 'inventory-service', 'feature/DEMO-4094', 'DEMO-4094 events-lib 2.4', { people: [[LINUS, 'approved']], created: 30 * H })],
  'notification-service': [pr(41, 'notification-service', 'feature/DEMO-4094', 'DEMO-4094 events-lib 2.4', { people: [[GRACE, null], [LINUS, null]], created: 4 * 24 * H, conflicts: true })],
  'customer-service': [pr(133, 'customer-service', 'feature/DEMO-4087', 'DEMO-4087 Address validation for EU postcodes', { author: GRACE, people: [[ME, null], [LINUS, 'approved']], comments: 6, created: 70 * H })],
});
const seedComments = () => ({
  'billing-service/87': [
    { id: 1, user: LINUS, created_on: iso(20 * H), content: { raw: 'The reconnect test still waits a fixed 5 s. Can it wait on the consumer state instead?' }, inline: { path: 'src/test/java/ReconnectIT.java', to: 42 } },
    { id: 2, user: LINUS, created_on: iso(19 * H), content: { raw: 'Please drop the explicit jackson version now that events-lib 2.4 brings it.' }, inline: { path: 'pom.xml', to: 61 } },
    { id: 3, user: ME, created_on: iso(18 * H), content: { raw: 'Agreed, it should wait on the consumer state. I will change it with the jackson cleanup.' },
      inline: { path: 'src/test/java/ReconnectIT.java', to: 42 }, parent: { id: 1 } },
    { id: 4, user: GRACE, created_on: iso(17 * H), content: { raw: 'OrderEventsIT sleeps before it reads as well, so it fails on a slow agent.' } },
    { id: 5, user: LINUS, created_on: iso(16 * H), content: { raw: 'Not for this PR: the broker tests need one helper that waits for the consumer.' } },
    { id: 6, user: GRACE, created_on: iso(15 * H), content: { raw: 'Typo in the changelog.' }, resolution: { type: 'comment_resolution', user: ME } },
    { id: 7, user: GRACE, created_on: iso(14 * H), content: { raw: 'events-lib is pinned here and again in the parent pom. Keep the version in one property, or the two drift apart on the next upgrade.' },
      inline: { path: 'pom.xml', to: 61 }, resolution: { type: 'comment_resolution', user: ME } },
    { id: 8, user: ME, created_on: iso(13 * H), content: { raw: 'Done: one events-lib.version property.' }, inline: { path: 'pom.xml', to: 61 }, parent: { id: 7 } },
  ],
});
let PRS, COMMENTS, nextId = 300;
export function reset() { [PRS, COMMENTS] = [seedPrs(), seedComments()]; }
reset();
export async function state() {
  await Promise.all(Object.keys(PRS).map(readHeads));
  return { prs: PRS, comments: COMMENTS };
}
const refuse = message => json({ type: 'error', error: { message } }, 400);
const touch = p => Object.assign(p, { updated_on: new Date().toISOString() });

function decide(p, decision) {
  if (p.state !== 'OPEN') return refuse(`The pull request is ${p.state.toLowerCase()}.`);
  if (decision === 'decline') return json(touch(Object.assign(p, { state: 'DECLINED', closed_by: ME })));
  if (p.author.uuid === ME.uuid) return refuse(`You can't ${decision === 'approve' ? 'approve' : 'request changes on'} your own pull request.`);
  let mine = p.participants.find(x => x.user.uuid === ME.uuid);
  if (!mine) p.participants.push(mine = { user: ME, role: 'PARTICIPANT' });
  const st = decision === 'approve' ? 'approved' : 'changes_requested';
  Object.assign(mine, { state: st, approved: st === 'approved', participated_on: new Date().toISOString() });
  return json(touch(p));
}

const SMALL_DIFF = `diff --git a/README.md b/README.md
--- a/README.md
+++ b/README.md
@@ -12,3 +12,4 @@ ## Configuration
 | Variable | Default |
 |---|---|
 | TIMEOUT_MS | 2000 |
+| RETRIES | 3 |
`;
const lines = (n, at) => Array.from({ length: n }, (_, i) => `+${at[i] ?? (i % 5 ? `  // retry setup, step ${i}` : '')}`).join('\n');
const added = (path, n, at) => `diff --git a/${path} b/${path}
new file mode 100644
--- /dev/null
+++ b/${path}
@@ -0,0 +1,${n} @@
${lines(n, at)}
`;
const PAY = 'java/com/acme/orders/payment';
const DIFFS = {
  'orders-service/221': added(`src/main/${PAY}/PaymentClient.java`, 64, { 0: 'class PaymentClient {', 54: '  Receipt charge(Charge charge) {', 55: '    // slow answers count as failures', 56: '    return retry.call(() -> http.post("/charges", charge));', 57: '  }', 63: '}' })
    + added(`src/main/${PAY}/RetryPolicy.java`, 32, { 0: 'class RetryPolicy {', 21: '  Duration delay(int attempt) {', 22: '    return base.multipliedBy(1L << attempt);', 23: '  }', 31: '}' })
    + added(`src/test/${PAY}/PaymentClientTest.java`, 18, { 0: 'class PaymentClientTest {', 11: '  @Test', 12: '  void chargesAfterOneFailure() {', 13: '    assertThat(client.charge(charge)).isEqualTo(receipt);', 14: '  }', 17: '}' }),
  'billing-service/87': `diff --git a/pom.xml b/pom.xml
--- a/pom.xml
+++ b/pom.xml
@@ -55,9 +55,9 @@
     <dependency>
       <groupId>com.example</groupId>
       <artifactId>events-lib</artifactId>
-      <version>2.3.1</version>
+      <version>2.4.0</version>
     </dependency>
     <dependency>
       <artifactId>jackson-databind</artifactId>
       <version>2.17.0</version>
     </dependency>
diff --git a/src/main/java/InvoiceListener.java b/src/main/java/InvoiceListener.java
--- a/src/main/java/InvoiceListener.java
+++ b/src/main/java/InvoiceListener.java
@@ -18,7 +18,8 @@ public class InvoiceListener {
 
   @EventHandler
   public void on(InvoiceCreated event) {
-    invoices.save(event.invoice());
+    if (!invoices.exists(event.id()))
+      invoices.save(event.invoice());
   }
 
   @Override
diff --git a/src/test/java/ReconnectIT.java b/src/test/java/ReconnectIT.java
new file mode 100644
--- /dev/null
+++ b/src/test/java/ReconnectIT.java
@@ -0,0 +1,46 @@
${Array.from({ length: 46 }, (_, i) => `+${{ 0: 'class ReconnectIT {', 38: '  @Test', 39: '  void readsAgainAfterTheBrokerComesBack() throws Exception {', 40: '    broker.restart();', 41: '    Thread.sleep(5_000);', 42: '    broker.send(invoice("A-1"));', 43: '    assertThat(listener.received()).contains("A-1");', 44: '  }', 45: '}' }[i] ?? (i % 6 ? `  // set up the broker, step ${i}` : '')}`).join('\n')}
`,
};

export async function handle(url, init) {
  const m = /\/repositories\/acme\/([\w-]+)\/(.*)$/.exec(url.pathname);
  if (url.pathname === '/2.0/user') return json(ME);
  if (!m) return null;
  const [, repo, rest] = m;
  if (/^pullrequests(\/\d+)?$/.test(rest) && init?.method !== 'POST') await readHeads(repo);
  const all = PRS[repo] ?? [];
  if (rest === 'effective-default-reviewers') return json({ values: [ADA, GRACE, ME].map(u => ({ user: u, reviewer_type: 'repository' })) });
  if (rest === 'pullrequests' && init?.method === 'POST') {
    const sent = JSON.parse(init.body), from = sent.source?.branch?.name, to = sent.destination?.branch?.name;
    if (!sent.title?.trim() || !from || !to) return refuse('A pull request needs a title, a source branch and a destination branch.');
    const people = [ADA, GRACE, ALAN, LINUS].filter(u => (sent.reviewers ?? []).some(r => r.uuid === u.uuid));
    // Ids go on after a reset: HQ keeps reviews and events by PR id, as Bitbucket never reuses one.
    const made = touch(pr(nextId++, repo, from, sent.title, { people: people.map(u => [u, null]), to }));
    made.created_on = made.updated_on;
    (PRS[repo] ??= []).unshift(made);
    await readHeads(repo);
    return json(made, 201);
  }
  if (rest === 'pullrequests') {
    const q = url.searchParams.get('q');
    if (q) { const b = /"(.*)"/.exec(q)[1]; return json({ values: all.filter(p => p.source.branch.name === b) }); }
    return json({ values: all.filter(p => p.state === 'OPEN') });
  }
  let c;
  const one = /^pullrequests\/(\d+)(\/mergeability\/checks|\/merge)?$/.exec(rest), p = one && all.find(x => x.id === Number(one[1]));
  if (p && one[2] === '/merge') {
    if (p.state !== 'OPEN') return refuse(`The pull request is ${p.state.toLowerCase()}.`);
    if (p.conflicts) return refuse('You can\'t merge until you resolve all merge conflicts.');
    return json(touch(Object.assign(p, { state: 'MERGED', merge_commit: { hash: `m${p.id}` }, closed_by: ME })));
  }
  if (p && one[2]) {
    const given = p.participants.filter(x => x.approved).length, red = p.id === 87, enforced = repo !== 'inventory-service';
    const check = (kind, ok, needs, has) => ({ type: 'standard_merge_check', status: ok ? 'PASSED' : 'FAILED', required: enforced, blocking: enforced && !ok, check: { kind }, requirement: { [kind]: needs }, observed: { count: has } });
    return json({ values: [{ type: 'pullrequest_state_check', status: 'PASSED', blocking: false, state: p.state }, p.conflicts ? { type: 'git_mergeability_check', status: 'FAILED', blocking: true, reason: 'conflicts' } : { type: 'git_mergeability_check', status: 'PASSED', blocking: false, reason: 'clean' },
      check('minimum_approvals', given >= 2, 2, given), check('minimum_successful_builds', !red, 1, red ? 0 : 1)] });
  }
  if (p) return json({ ...p, destination: { ...p.destination, branch: { ...p.destination.branch, merge_strategies: ['merge_commit', 'squash'], default_merge_strategy: 'squash' } } });
  if (/^commit\/[^/]+\/reports$/.test(rest)) return json({ values: [{ uuid: 'demo', title: 'Quality gate', result: 'FAILED' }] });
  if (/^commit\/[^/]+\/reports\/demo\/annotations$/.test(rest)) return json({ size: 1, values: [{ path: 'src/export.js', line: 42, summary: 'Check pagination' }] });
  if (/^commit\/[^/]+\/statuses$/.test(rest) || /^pullrequests\/\d+\/statuses$/.test(rest)) {
    const failed = repo === 'billing-service';
    return json({ values: [{ state: failed ? 'FAILED' : 'SUCCESSFUL', name: `${repo} CI`, url: `https://jenkins.example.com/job/${repo}/`, updated_on: iso(5 * H) }] });
  }
  c = /^pullrequests\/(\d+)\/diffstat$/.exec(rest);
  if (c) return json({ values: all.find(x => x.id === Number(c[1]))?.conflicts ? [{ type: 'diffstat', status: 'merge conflict', old: { path: 'pom.xml' }, new: { path: 'pom.xml' } }] : [] });
  c = /^pullrequests\/(\d+)\/comments$/.exec(rest);
  if (c && init?.method === 'POST') {
    const sent = JSON.parse(init.body), list = COMMENTS[`${repo}/${c[1]}`] ??= [];
    list.push({ id: 100 + list.length, user: ME, created_on: new Date().toISOString(), ...sent });
    const on = all.find(x => x.id === Number(c[1]));
    if (on) on.comment_count++;
    return json(list.at(-1), 201);
  }
  if (c) return json({ values: (COMMENTS[`${repo}/${c[1]}`] ?? []).map(x => ({ ...x, links: { html: { href: `https://bitbucket.org/acme/${repo}/pull-requests/${c[1]}/_/diff#comment-${x.id}` } } })) });
  c = /^pullrequests\/(\d+)\/diff$/.exec(rest);
  if (c) return new Response(DIFFS[`${repo}/${c[1]}`] ?? SMALL_DIFF, { headers: { 'content-type': 'text/plain' } });
  c = /^pullrequests\/(\d+)\/activity$/.exec(rest);
  if (c) {
    const p = all.find(x => x.id === Number(c[1]));
    if (!p) return json({ type: 'error', error: { message: 'Pull request not found' } }, 404);
    return json({ values: [
      { update: { date: p.created_on, state: 'OPEN', author: p.author } },
      ...p.participants.filter(x => x.state === 'approved').map(x => ({ approval: { date: x.participated_on, user: x.user } })),
      ...p.participants.filter(x => x.state === 'changes_requested').map(x => ({ changes_requested: { date: x.participated_on, user: x.user } })),
      ...(COMMENTS[`${repo}/${c[1]}`] ?? []).map(x => ({ comment: x })),
      ...(p.state === 'OPEN' ? [] : [{ update: { date: p.updated_on, state: p.state, author: p.closed_by ?? p.author } }]),
    ] });
  }
  c = /^pullrequests\/(\d+)\/(approve|request-changes|decline)$/.exec(rest);
  if (c) { const target = all.find(x => x.id === Number(c[1])); return target ? decide(target, c[2]) : json({ type: 'error', error: { message: 'Pull request not found' } }, 404); }
  return null;
}

