// Conformance kit for the issue tracker port (lib/tracker/index.mjs). An adapter's test calls it with its fake server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TRACKER_PORT } from '../../lib/tracker/index.mjs';

const CATEGORIES = ['todo', 'inprogress', 'done', null];
const day = d => d === null || /^\d{4}-\d{2}-\d{2}$/.test(d);
const issue = i => typeof i.key === 'string' && typeof i.summary === 'string' && typeof i.type === 'string'
  && typeof i.subtask === 'boolean' && typeof i.status === 'string' && CATEGORIES.includes(i.category);

/**
 * create(auth) builds the adapter against the fake server (no auth = no credentials). The fake has an active sprint of
 * `project` with issues assigned to me, the issue `key` with at least one transition and one comment,
 * a comment that mentions me after 2026-01-01 when capabilities.inbox is true, a work log entry of mine on `key` that
 * started on 2026-12-01 (UTC) when capabilities.worklog is true, a Kanban board of `project` with issues assigned to me, `key`
 * among them, when capabilities.kanban is true, and no `missing`.
 * With capabilities.create, `project` accepts a standalone issue and optionally a sub-task.
 */
export function trackerContract(name, { create, auth, project, key, missing }) {
  test(`${name}: tracker port without credentials: not configured, no calls`, async () => {
    const tr = create();
    for (const m of TRACKER_PORT) assert.ok(m in tr, `missing ${m}`);
    assert.equal(tr.configured(), false);
    assert.equal((await tr.check()).ok, false);
    await assert.rejects(tr.me(), e => e.status === 409, 'not set up is a 409 the page explains');
    if (tr.capabilities.create) await assert.rejects(tr.createIssue({ project, type: '1', summary: 'x' }), e => e.status === 409);
    assert.equal(typeof tr.browseUrl(key), 'string');
    assert.equal(tr.stats.requests, 0);
  });

  test(`${name}: tracker port with credentials: shapes the board drift, ticket page and planning rely on`, async () => {
    const tr = create(auth);
    assert.equal(tr.configured(), true);
    assert.equal(typeof tr.name, 'string');
    assert.equal(typeof tr.capabilities, 'object');
    assert.equal(typeof (await tr.me()).name, 'string');
    if (tr.capabilities.sprints !== false) {
      const sprints = await tr.sprints(project);
      assert.ok(sprints.length && sprints.every(s => s.id != null && typeof s.name === 'string' && ['active', 'future', 'closed'].includes(s.state)
        && day(s.start) && day(s.end) && s.issues.every(issue)));
      const active = await tr.activeSprint(project);
      assert.ok(active.sprint && typeof active.sprint.name === 'string' && day(active.sprint.start) && day(active.sprint.end));
      assert.ok(active.issues.length && active.issues.every(issue));
      const asked = tr.stats.requests;
      await tr.activeSprint(project);
      assert.equal(tr.stats.requests, asked, 'asked again at once: from the cache');
      assert.deepEqual(await tr.activeSprint(project, { fresh: true }), active);
      assert.ok(tr.stats.requests > asked, 'fresh: asks the service');
    }
    const one = await tr.issue(key);
    assert.ok(issue(one) && typeof one.description === 'string');
    await assert.rejects(tr.issue(missing), e => Number.isInteger(e.status));
    if (tr.capabilities.writes !== false) {
      const choices = await tr.statusChoices(key);
      assert.ok(choices.length && choices.every(c => typeof c.id === 'string' && typeof c.name === 'string' && typeof c.action === 'string' && CATEGORIES.includes(c.category)));
      await tr.transition(key, choices[0].id);
    }
    const comments = await tr.comments(key);
    assert.ok(comments.length && comments.every(c => typeof c.text === 'string' && !Number.isNaN(Date.parse(c.createdAt))));
    if (tr.capabilities.inbox) {
      const mentions = await tr.mentions(project, '2026-01-01T00:00:00Z');
      assert.ok(mentions.length && mentions.every(m => ['id', 'key', 'title', 'text', 'url', 'at'].every(f => typeof m[f] === 'string') && m.at === new Date(m.at).toISOString()));
    }
    if (tr.capabilities.writes !== false) await tr.addComment(key, '**Test results (HQ)**\n- passed');
    if (tr.capabilities.create) {
      const types = await tr.issueTypes(project);
      assert.ok(types.every(x => typeof x.id === 'string' && typeof x.name === 'string' && typeof x.subtask === 'boolean'));
      assert.ok(types.some(x => !x.subtask), 'at least one standalone issue type');
      for (const subtask of new Set(types.map(x => x.subtask))) {
        const made = await tr.createIssue({ project, type: types.find(x => x.subtask === subtask).id, parent: subtask ? key : null, summary: 'New', description: '- a' });
        assert.ok(typeof made.key === 'string' && made.url === tr.browseUrl(made.key));
      }
      await assert.rejects(tr.createIssue({ project, type: types[0].id, summary: ' ' }), 'no summary');
    }
    if (tr.capabilities.kanban) {
      const k = await tr.kanban(project, { doneDays: 14 });
      assert.ok(k.board && k.board.id != null && typeof k.board.name === 'string');
      assert.ok(k.issues.length && k.issues.every(issue));
      const asked = tr.stats.requests;
      await tr.kanban(project, { doneDays: 14 });
      assert.equal(tr.stats.requests, asked, 'asked again at once: from the cache');
      assert.deepEqual(await tr.kanban(project, { doneDays: 14, fresh: true }), k);
      assert.ok((await tr.kanban(project, { doneDays: 14, keys: [key, missing] })).issues.some(i => i.key === key), 'keys of the local board, one the tracker does not have');
    }
    if (tr.capabilities.worklog) {
      const day = ['2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z'];
      const entries = await tr.worklogs(key, ...day);
      assert.ok(entries.length && entries.every(w => typeof w.id === 'string' && w.started === new Date(w.started).toISOString()
        && w.started >= day[0] && w.started < day[1] && Number.isInteger(w.seconds)));
      await tr.addWorklog(key, { started: '2026-12-01T09:10:00.000Z', seconds: 900, comment: '- passed' });
      const before = tr.stats.requests;
      await tr.worklogs(key, ...day);
      assert.ok(tr.stats.requests > before, 'never from the cache: HQ asks again before it posts an entry');
    }
    assert.equal(typeof (await tr.check()).ok, 'boolean');
    assert.ok(tr.stats.requests > 0);
    tr.clearCache();
  });
}
