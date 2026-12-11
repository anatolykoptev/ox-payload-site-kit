# ox-payload-site-kit: notes for agents

Shared TypeScript modules for Payload CMS 3 sites built on Next.js. TypeScript, ESM, pnpm, vitest, biome,
api-extractor, release-please. Every document is indexed in [docs/INDEX.md](docs/INDEX.md).

## Layout

- `src/<subpath>/`: public entry points. Only the entry points named in `package.json` are public.
- `test/`: vitest specs mirroring `src/`.
- `etc/*.api.md`: committed api-extractor reports, one per public subpath.
- `scripts/verify-pack-files.mjs`: the tarball file-list and export-target gate.
- `ops/`: vendored operations assets shipped in the package when operations tasks land.

## Commands

```sh
pnpm test -- test/<file>   # scoped tests while you work
make preflight             # the full gate: lint, typecheck, test, build, api-check, pack-check
pnpm lint:fix              # biome, which also formats markdown
pnpm api:update            # accept an intended public-surface change into etc/*.api.md
```

## Rules that are easy to break

- Server-safe entries never import a client entry. Every client entry starts with `'use client'`.
- Public surface changes go through `pnpm api:update` and show in the diff of `etc/*.api.md`.
- Do not export a subpath before its implementation exists: an export target missing from the tarball fails the pack gate.
- The schema output of field factories is part of the public API. DB-relevant changes are breaking changes.
- This repository is public: no hostnames, operator paths, account names, tokens, customer names or site names in any
  tracked file, test fixtures included. Use invented values such as `example.com`.
- Commits are Conventional Commits; release-please reads them.
