import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownersOf, parseCodeowners } from '../lib/codeowners.mjs';

const matches = (pattern, file) => ownersOf(parseCodeowners(`${pattern} @x`), [file]).length === 1;

test('codeowners: patterns match like .gitignore', () => {
  for (const [pattern, yes, no] of [
    ['*', ['a.js', 'src/deep/a.js', '.env'], []],
    ['*.js', ['a.js', 'src/deep/a.js'], ['a.jsx', 'a_js', 'src/a.ts']],
    ['docs', ['docs/a.md', 'src/docs/a.md', 'docs'], ['mydocs/a.md', 'docs.md']],
    ['docs/', ['docs/a.md', 'src/docs/deep/a.md'], ['docs', 'mydocs/a.md']],
    ['/docs/', ['docs/a.md'], ['src/docs/a.md']],
    ['/pom.xml', ['pom.xml'], ['core/pom.xml', 'pomxxml']],
    ['src/api', ['src/api/a.js', 'src/api'], ['core/src/api/a.js', 'src/apis/a.js']],
    ['src/**/test/', ['src/test/a.js', 'src/a/b/test/c.js'], ['src/test', 'src/mytest/a.js']],
    ['**/gen/*.java', ['gen/A.java', 'a/b/gen/A.java'], ['gen/A.kt', 'gen/x/A.java']],
    ['src/**', ['src/a', 'src/a/b'], ['src', 'other/src/a']],
    ['v?.sql', ['v1.sql', 'db/v2.sql'], ['v10.sql', 'v.sql']],
    ['src/Ünï(1)+x.js', ['src/Ünï(1)+x.js'], ['src/Ünï1x.js']],
  ]) {
    for (const f of yes) assert.ok(matches(pattern, f), `${pattern} should match ${f}`);
    for (const f of no) assert.ok(!matches(pattern, f), `${pattern} should not match ${f}`);
  }
});

test('codeowners: the last matching rule wins per file; comments and strategies are dropped', () => {
  const rules = parseCodeowners(`# everyone
*                @ana
*.js  js@example.com @acme/web:least_busy(2)  # front end
/src/api/        @ben:random @ana
\t
generated/
`.replace(/\n/g, '\r\n'));
  assert.deepEqual(rules.map(r => [r.pattern, r.owners]), [['*', ['@ana']], ['*.js', ['js@example.com', '@acme/web']], ['/src/api/', ['@ben', '@ana']], ['generated/', []]]);
  assert.deepEqual(ownersOf(rules, ['src/ui/a.js']), [{ owner: 'js@example.com', patterns: ['*.js'] }, { owner: '@acme/web', patterns: ['*.js'] }]);
  assert.deepEqual(ownersOf(rules, ['src/api/a.js', 'README.md', 'pom.xml']), [{ owner: '@ben', patterns: ['/src/api/'] }, { owner: '@ana', patterns: ['/src/api/', '*'] }]);
  assert.deepEqual(ownersOf(rules, ['generated/a.js']), [], 'a rule without owners takes the file out');
  assert.deepEqual(ownersOf([], ['a.js']), []);
});
