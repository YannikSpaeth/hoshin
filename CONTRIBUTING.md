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
4. Make sure `npm run typecheck`, `npm run build`, and `npm test` pass locally.
5. Open a pull request against `main` with a clear title and a short summary of what changed and why.

Pull requests are squash-merged, so the PR title becomes the commit message on `main`.

## Testing expectations

- Add or update tests whenever you add features or fix bugs.
- Tests use Node's built-in `node:test` runner and live under `tests/`.
- CI must pass on Node 24 before a PR can be merged.

## Schema migrations

- Place `.sql` migrations in `src/core/migrations/` (for core tables) or `src/modules/<module>/migrations/` (for module tables).
- Use sequential 4-digit prefixes (`0001_...sql`, `0002_...sql`).
- `npm run build` compiles TypeScript and automatically copies `.sql` files into `dist/`.

## AI-assisted contributions

AI tools are welcome here, but you are responsible for everything you submit. Read, test, and verify all generated code before opening a PR. Unreviewed AI dumps will be closed.

## Data boundary

Never commit private or company data, secrets, API tokens, personal machine paths, or internal work examples. All test fixtures and documentation must be safe for a public repository.
