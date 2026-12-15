# Vendored anti-slop

Source: the `install-anti-slop` Claude Code skill (`assets/anti-slop/`), copied unchanged on 2026-12-15 by its
`scripts/install.mjs`. The skill folder is not a git checkout, so the upstream anti-slop commit is unknown.

Snapshot fingerprint: `829b2cfbff0efc498d926a5be68b44db3011e15fe276d6a879df29aadd43f31c`, the SHA-256 of
`find . -type f | sort | xargs sha256sum` run inside the skill's `assets/anti-slop/` (CRLF line endings; git
stores these files with LF).

Installed paths:

- `index.ts`, `rules/`, `shared/`: the generic plugin, registered in `.oxlintrc.json` as `anti-slop`.
- `effect/`: the Effect plugin, copied but not registered; this repo does not depend on `effect`.
- `vendor/eslint-stylistic/`: vendored padding rule with its own `LICENSE` and `UPSTREAM.md`.

Runs with `oxlint` and `@oxlint/plugins` 1.98.0, pinned exactly in `package.json`.

Deviations: the files are unchanged, but `.oxlintrc.json` turns on only the rules that check plain JavaScript. Left
out: the TypeScript-only rules (`no-unknown-parameters`, `no-unknown-returns`, `no-unknown-type-aliases`,
`no-unsafe-dictionary-type`, `no-widen-then-assert`, `no-known-value-widening`, `no-chained-type-assertions`,
`require-safety-comment-for-type-assertion`, `no-object-parameters`), and `no-runtime-typeof`, because without types
`typeof` is how this repo checks input. Also left out: `require-readable-spacing`, because its autofix splits the
repo's one-line blocks (`{ a(); return b; }`) into unindented lines, and the repo has no formatter to tidy them.
