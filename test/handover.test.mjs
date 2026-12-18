import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderHandover, planSteps } from '../lib/handover.mjs';

const view = {
  key: 'DEMO-7', title: 'Export a report', readmeStatus: 'in progress', issueUrl: 'https://tracker.example.com/browse/DEMO-7', planPath: 'sprint-3/DEMO-7.md',
  plan: { status: 'in progress', questions: [{ text: 'Q1 Which format? — Ada', open: true }, { text: 'Q2 Who? ANSWERED: Bo', open: false }] },
  md: '# DEMO-7: Export a report\n\n## Plan\n1. Endpoint.\n2. Button.\n\n## Testing\n- L1\n',
  testPlan: '| 1 | ✅ |\n| 2 | ❌ |\n| 3 | ⏳ |\n| 4 | ✅ |\n',
  workflow: { blocked: false, steps: [
    { label: 'Plan', state: 'done' }, { label: 'Implement', state: 'skipped' },
    { label: 'Review', state: 'current', attention: '2 change requests' }, { label: 'Pull request', state: 'todo' }] },
  sessions: [{ lastBuild: { ok: true, at: '2026-12-01T09:00:00Z', command: 'mvn verify' } }, { lastBuild: { ok: false, at: '2026-12-02T10:30:00Z', command: 'npm test' } }],
  repos: [
    { name: 'api', planned: true, conflicts: [{ key: 'DEMO-9', branch: 'feature/DEMO-9', files: ['a.txt'] }],
      state: { stage: 'pushed', branch: 'feature/DEMO-7', ahead: 2, behind: 1, baseRef: 'origin/develop', worktree: 'C:\\wt\\DEMO-7-api', dirty: 1, unpushed: 0 },
      remote: { status: { prs: [{ id: 12, title: 'DEMO-7 Export', state: 'OPEN', url: 'https://example.com/pr/12', approvals: ['Ada'], changesRequested: [], comments: 3, conflicts: 0 }], builds: [] },
        jenkins: { last: { number: 18, state: 'FAILURE', url: 'https://jenkins.example.com/18' } } } },
    { name: 'web', planned: false, state: { stage: 'planned' }, remote: null },
  ],
};

test('handover: status, next step, progress, plan steps, open questions, repos with PR and CI, last local build', () => {
  assert.equal(renderHandover(view, new Date('2026-12-03T08:15:00Z')), `# Handover: DEMO-7 Export a report

_Written by Sprint HQ on 2026-12-03 08:15 UTC from the plan, git, the code host and CI._

- **Status:** in progress
- **Ticket:** https://tracker.example.com/browse/DEMO-7
- **Plan:** \`sprint-3/DEMO-7.md\`
- **Next:** Review (2 change requests)

## Progress

- [x] Plan
- [x] Implement (skipped)
- [ ] Review ← next
- [ ] Pull request

Test plan: 2 passed · 1 failed · 1 not run yet.

## Plan steps

1. Endpoint.
2. Button.

## Open questions

- Q1 Which format? — Ada

## Repositories

### api
- Stage: pushed · \`feature/DEMO-7\` · 2 commits ahead of and 1 behind origin/develop
- Local: worktree \`C:\\wt\\DEMO-7-api\` · 1 uncommitted change
- PR: [#12 DEMO-7 Export](https://example.com/pr/12) · open · 1 approval · 3 comments
- CI: [build #18](https://jenkins.example.com/18) failed
- Conflicts with DEMO-9 (\`feature/DEMO-9\`) in \`a.txt\`

### web (not in the plan)
- Stage: planned · no branch yet

## Last local build

Failed on 2026-12-02 10:30 UTC: \`npm test\`
`);
});

test('handover of a bare ticket: no plan, no repos, no workflow, nothing open', () => {
  const md = renderHandover({ key: 'DEMO-8', title: 'Spike', readmeStatus: '', planPath: 'sprint-3/DEMO-8.md', repos: [] }, new Date('2026-12-03T08:15:00Z'));
  assert.match(md, /\*\*Status:\*\* unknown/);
  assert.match(md, /## Open questions\n\nNone\./);
  assert.match(md, /No repos for this ticket yet\.\n$/);
  assert.doesNotMatch(md, /Progress|Plan steps|Next|Last local build|Ticket:/);
  assert.match(renderHandover({ ...view, done: true }), /\*\*Next:\*\* nothing, the ticket is done/);
});

test('planSteps: only the Plan section, also when it is the last one', () => {
  assert.equal(planSteps('## Plan steps\nno\n## Plan\n1. a\n2. b\n'), '1. a\n2. b');
  assert.equal(planSteps('## Goal\nx\n'), '');
});
