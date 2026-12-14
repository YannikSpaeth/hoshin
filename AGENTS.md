# Repository Agent Norms

Hoshin is a daily-driver tool and a public open-source portfolio project. Keep changes clean, focused, and safe to publish.

## Commands

Run these before opening or updating a pull request:

```bash
npm run typecheck
npm run build
npm test
```

## Working norms

- **Outcome-focused PRs:** Keep each PR scoped to one clear outcome. Write clean, descriptive PR titles suitable for squash-merging onto `main`.
- **Update docs while context is fresh:** Every PR must update relevant documentation and include clear PR notes describing what changed and why. Keep hand-written docs short and practical so they stay accurate instead of going stale.
- **Plain English and clear code:** Write documentation and PR descriptions in plain English without filler. Prefer clear, self-explanatory TypeScript over noisy comments.
- **Scalable structure:** Keep core code under `src/core/`, feature modules under `src/modules/`, and tests under `tests/`. Avoid unnecessary dependencies or premature abstractions.

## Hard data boundary

This repository is public under the MIT license. Never commit:

- Private or company data, names, or internal work examples
- Secrets, credentials, or tokens
- Local filesystem paths containing usernames or private folders
