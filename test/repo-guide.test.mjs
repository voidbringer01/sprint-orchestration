import { execFileSync } from 'node:child_process';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normPath } from '../lib/git.mjs';
import { addTicketPlan, guidePrompt } from '../lib/prompts.mjs';
import { guideFile, keepsChanging, outdated, parseAnswer, parseGuide, renderGuide, unknownPaths } from '../lib/repo-guide.mjs';
import { createRepoGuides } from '../lib/services/repo-guides.mjs';

const TEXT = '## Purpose\n\nTakes orders.\n\n## Main parts\n\n- `src/orders`: the orders.\n\n## How they connect\n\nIt calls billing.\n\n## Contributing\n\nSee `README.md`.';
const sha = 'a'.repeat(40);

test('a guide file keeps its commit, its day and the last five replacements, and an agent cannot end the comment', () => {
  const replaced = Array.from({ length: 6 }, (_, i) => ({ date: `2026-12-0${i + 1}`, wrong: i ? `reason ${i}` : 'gone --> <b>x</b>\nnext' }));
  const md = renderGuide({ name: 'api', commit: sha, date: '2026-12-30', replaced, text: TEXT }), g = parseGuide(md);
  assert.deepEqual([g.commit, g.date, g.text, g.replaced.length, g.replaced[0].wrong], [sha, '2026-12-30', TEXT, 5, 'gone –> <b>x</b> next']);
  assert.deepEqual(parseGuide(md.replaceAll('\n', '\r\n')), g);
  assert.deepEqual(parseGuide('# api\n\nWritten by hand.\n<!-- guide: ' + sha + ' 2026-12-30 -->'), { commit: null, date: null, replaced: [], text: 'Written by hand.\n<!-- guide: ' + sha + ' 2026-12-30 -->' });
});

test('an answer is a guide with all four headings, "still right", or nothing HQ can use', () => {
  assert.deepEqual(parseAnswer(`Sure.\nWhat was wrong: src/orders moved\n\n${TEXT}\n`), { text: TEXT, wrong: 'src/orders moved' });
  assert.deepEqual(parseAnswer(TEXT), { text: TEXT, wrong: '' });
  assert.deepEqual(parseAnswer('**STILL RIGHT**'), { right: true });
  assert.equal(parseAnswer('I think it is STILL RIGHT, mostly.'), null);
  assert.equal(parseAnswer(TEXT.replace('## Contributing', 'Contributing')), null);
  assert.equal(parseAnswer(TEXT.replace('## Contributing', '```\n## Contributing\n```')), null, 'a heading in a code block is not a heading');
});

test('a guide is out of date when a path it names is gone, a folder is new beside one, or most of what it covers changed', () => {
  const before = ['README.md', 'src/orders/a.js', 'src/orders/b.js', 'src/web/x.js'];
  const why = (now, changed = [], text = TEXT) => outdated(text, { before, now, changed });
  assert.deepEqual(why(before), []);
  assert.deepEqual(why(before.filter(f => !f.includes('orders'))), ['gone: src/orders']);
  assert.deepEqual(why([...before, 'src/billing/x.js', 'src/tests/x.js', 'src/.cache/x', 'lib/y.js', 'src/orders/deep/z.js']), ['new: src/billing'], 'tests, hidden folders and other levels do not count');
  assert.deepEqual(why(before, ['src/orders/a.js', 'src/web/x.js']), [], 'one of the three files it covers');
  assert.deepEqual(why(before, ['src/orders/a.js', 'README.md']), ['more than half of the files it covers changed']);
  assert.deepEqual(why(before, before.slice(0, 2), 'Names no path.'), [], 'exactly half of the repo');
  assert.deepEqual(why(before, before.slice(0, 3), 'Names no path.'), ['more than half of the files it covers changed']);
  assert.deepEqual(why(before, [], '`nowhere/at-all` and `npm test`'), [], 'what was never there is not gone');
  assert.equal(outdated(TEXT, { before: null, now: before, changed: [] }).length, 1);
  assert.deepEqual(unknownPaths('`src/orders/`, `src/nope`, `./README.md`, `npm run x/y`, `https://example.com/a`, `word`', before), ['src/nope']);
});

test('two replacements in 90 days are often', () => {
  const at = (...dates) => keepsChanging(dates.map(date => ({ date, wrong: '' })), '2026-12-30').length;
  assert.deepEqual([at('2026-12-01'), at('2026-12-01', '2026-10-02'), at('2026-12-01', '2026-09-30')], [0, 2, 0]);
});

test('the prompts: a check may answer "still right", a shorter one names what kept changing, planning names only the guides it gets', () => {
  assert.doesNotMatch(guidePrompt('api', { text: '', why: [], avoid: [] }), /STILL RIGHT|What was wrong|undefined|false/);
  const check = guidePrompt('api', { text: TEXT, why: ['gone: src/orders'], avoid: [] });
  assert.match(check, /gone: src\/orders[\s\S]*STILL RIGHT[\s\S]*What was wrong[\s\S]*Takes orders/);
  const shorter = guidePrompt('api', { text: TEXT, why: [], avoid: [{ date: '2026-12-01', wrong: 'old versions' }] });
  assert.match(shorter, /shorter guide[\s\S]*- old versions/);
  assert.doesNotMatch(shorter, /STILL RIGHT/);
  const plan = guides => addTicketPlan({ n: 1, tickets: [] }, { keys: 'DEMO-1' }, { hq: 'C:\\hq', worktreeRoot: 'C:\\wt', guides }).prompt;
  assert.match(plan(['api', 'web']), /ref\/repos\/<repo>\.md: .*: api, web\. Give/);
  assert.doesNotMatch(plan([]), /ref\/repos/);
});

const root = mkdtempSync(join(tmpdir(), 'hq-guides-'));
after(() => rmSync(root, { recursive: true, force: true }));
const httpError = (status, message) => Object.assign(new Error(message), { status });
const refused = (p, status, text) => assert.rejects(p, e => e.status === status && text.test(e.message));

test('a guide is written from the base branch in its own worktree, and noticed when the code moves away from it', async () => {
  const hq = join(root, 'hq'), api = join(root, 'api'), worktrees = join(root, 'worktrees');
  mkdirSync(hq); mkdirSync(api);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Demo', '-c', 'user.email=test@localhost', ...args], { cwd: api, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (path, text) => { mkdirSync(join(api, path, '..'), { recursive: true }); writeFileSync(join(api, path), text); git('add', '-A'); git('commit', '-q', '-m', path); return git('rev-parse', 'HEAD'); };
  git('init', '-q', '-b', 'main');
  commit('README.md', 'x');
  let base = commit('src/orders/a.js', '1');
  git('checkout', '-q', '-b', 'mine');
  writeFileSync(join(api, 'src/orders/a.js'), 'my uncommitted work');

  const started = [];
  let run = null, day = '2026-12-01';
  const headless = { list: () => (run ? [run] : []), draft: async t => ({ about: t.subject.about, prompt: t.subject.promptWith() }), stop: async key => ({ about: key }),
    start: async t => { started.push(readFileSync(join(t.subject.r.state.worktree, 'src/orders/a.js'), 'utf8')); run = { id: `run-${started.length}`, commit: t.subject.r.state.localSha, facts: t.subject.facts, finishedAt: null }; return { about: t.subject.about }; } };
  const guides = createRepoGuides({ hq, worktreeRoot: () => worktrees, repoList: () => [{ path: api }], headless, today: () => day, redact: t => t.replaceAll('s3cret', '[redacted]'), httpError,
    scans: async () => ({ map: new Map([[normPath(api), { scan: Promise.resolve({ baseRef: 'origin/main', branches: new Map([['main', { remote: base }]]) }) }]]) }) });
  const answer = guide => { run = { ...run, ok: true, finishedAt: '2026-12-01T10:00:00Z', guide }; return run.id; };
  const save = (id, text) => guides.save({ folder: 'api', run: id, text });

  await refused(guides.view('..'), 400, /Unknown/);
  assert.throws(() => guides.stop('DEMO-1', 'x'), e => e.status === 400);
  await guides.draft('api');
  assert.ok(!existsSync(worktrees), 'the dialog alone creates nothing');
  await guides.start({ repo: 'api' });
  assert.deepEqual(started, ['1'], 'the agent reads the base branch, not my work');
  assert.deepEqual([git('branch', '--show-current'), readFileSync(join(api, 'src/orders/a.js'), 'utf8')], ['mine', 'my uncommitted work']);
  await refused(guides.start({ repo: 'api' }), 409, /already/);

  let id = answer({ text: `${TEXT}\ns3cret \`src/nope\``, wrong: '' });
  const view = await guides.view('api');
  assert.deepEqual([view.answer.unknown, /s3cret/.test(JSON.stringify(view)), view.exists], [['src/nope'], false, false]);
  await refused(save(id, 'no headings'), 400, /headings/);
  await refused(save('other', TEXT), 409, /changed/);
  await save(id, TEXT);
  assert.deepEqual(parseGuide(readFileSync(join(hq, guideFile('api')), 'utf8')), { commit: base, date: '2026-12-01', replaced: [], text: TEXT });
  await refused(save(id, TEXT), 409, /changed/);
  assert.deepEqual([await guides.due(), await guides.current()], [[], ['api']]);

  git('stash', '-q'); git('checkout', '-q', 'main');
  base = commit('src/billing/b.js', '1');
  assert.deepEqual((await guides.due()).map(g => [g.folder, g.why]), [['api', ['new: src/billing']]]);
  assert.deepEqual(await guides.current(), [], 'planning does not hear about it');
  rmSync(join(worktrees, 'guide-api'), { recursive: true });
  await guides.start({ repo: 'api' });
  id = answer({ right: true });
  assert.equal((await guides.due())[0].answered, id);
  day = '2026-12-10';
  await save(id);
  assert.deepEqual([await guides.due(), parseGuide(readFileSync(join(hq, guideFile('api')), 'utf8')).date], [[], '2026-12-10']);

  for (const wrong of ['billing moved', 'billing moved back']) {
    base = commit(`src/${wrong.length}/c.js`, '1');
    await guides.start({ repo: 'api' });
    id = answer({ text: TEXT, wrong });
    await save(id, TEXT);
  }
  assert.equal((await guides.row(api)).often, 2);
  assert.match((await guides.draft('api', true)).prompt, /- billing moved back\n- billing moved/);

  await guides.start({ repo: 'api' });
  id = answer({ text: TEXT, wrong: 'x' });
  writeFileSync(join(hq, guideFile('api')), 'Written by hand.');
  await refused(save(id, TEXT), 409, /changed/);
  assert.match((await guides.due())[0].why[0], /cannot find the commit/);
  await refused(guides.remove({ folder: 'api', expect: 'old' }), 409, /changed/);
  assert.deepEqual(await guides.remove({ folder: 'api', expect: 'Written by hand.' }), { folder: 'api' });
  assert.ok(!existsSync(join(hq, guideFile('api'))) && !existsSync(join(worktrees, 'guide-api')));

  await guides.start({ repo: 'api' });
  id = answer({ text: TEXT, wrong: '' });
  await guides.discard({ folder: 'api', run: id });
  assert.deepEqual([(await guides.row(api)).answered, existsSync(join(hq, guideFile('api')))], [null, false]);
});
