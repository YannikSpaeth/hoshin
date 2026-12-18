# Contributing to Hoshin

Thanks for your interest in contributing. Hoshin is an early-stage, open-source TypeScript project built on Node 24+.

## Requirements

- Node.js 24 or newer
- npm

## Local setup

```bash
npm install
npm run typecheck
npm run build
npm test
```

## Pull requests

1. Fork the repository and create a branch off `main`.
2. Keep each PR focused on one clear outcome.
3. Update any affected docs in the same PR while the context is fresh.
4. Make sure `npm run typecheck`, `npm run build`, `npm test`, and `npm run docs:schema:check` pass locally.
5. Open a pull request against `main` with a clear title and a short summary of what changed and why.

Pull requests are squash-merged, so the PR title becomes the commit message on `main`.

## Testing expectations

- Add or update tests whenever you add features or fix bugs.
- Tests use Node's built-in `node:test` runner and live under `tests/`.
- CI must pass on Node 24 before a PR can be merged.

## Schema migrations

- Add new `.sql` migrations directly under `migrations/` using the next sequential 4-digit prefix (e.g. `0005_<area>_<change>.sql`).
- After adding a migration that changes the schema, run `npm run docs:schema` to regenerate `docs/schema.md`.
- Never modify an already-merged migration file.
- Before merging a PR that adds a migration, update the branch with the latest `main` and re-run all tests so the full migration sequence is verified end to end.

## AI-assisted contributions

AI tools are welcome here, but you are responsible for everything you submit. Read, test, and verify all generated code before opening a PR. Unreviewed AI dumps will be closed.

## Data boundary

Never commit private or company data, secrets, API tokens, personal machine paths, or internal work examples. All test fixtures and documentation must be safe for a public repository.
