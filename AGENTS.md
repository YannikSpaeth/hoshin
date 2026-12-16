# Repository Agent Norms

Hoshin is a daily-driver tool and a public open-source portfolio project. Keep changes clean, focused, and safe to publish.

## Commands

Run these before opening or updating a pull request:

```bash
npm run typecheck
npm run build
npm test
npm run docs:schema:check
```

## Working norms

- **Outcome-focused PRs:** Keep each PR scoped to one clear outcome. Write clean, descriptive PR titles suitable for squash-merging onto `main`.
- **Update docs while context is fresh:** Every PR must update relevant documentation and include clear PR notes describing what changed and why. Keep hand-written docs short and practical so they stay accurate instead of going stale.
- **Plain English and clear code:** Write documentation and PR descriptions in plain English without filler. Prefer clear, self-explanatory TypeScript over noisy comments.
- **Scalable structure:** Keep core code under `src/core/`, feature modules under `src/modules/`, SQL migrations under `migrations/`, and tests under `tests/`. Avoid unnecessary dependencies or premature abstractions.
- **Explicit tool & CLI arguments (no silent defaults):** For every mutating MCP tool and CLI command (create, register, update, remove), require explicit values for all important arguments instead of silently defaulting them to `null` or guessing from context. When a field does not apply, require an explicit sentinel such as `"none"`, `"auto"`, `"current"`, `"unchanged"`, or `{}` so agents consciously decide on every important field instead of forgetting or skipping it. See `docs/mcp-design.md`.

## Database & migration conventions

- **SQLite store:** Single local SQLite DB via Node 24's built-in `node:sqlite` (zero native addons), stored in the OS persistent user data directory and overridable with `HOSHIN_DB_PATH`. Never write files into target project git repositories.
- **Single chronological migrations timeline:** All schema changes live as plain `.sql` files in `migrations/` (`0001_initial_core.sql`, `0002_<area>_<change>.sql`, ...) tracked in `schema_migrations (id, applied_at)`. Never edit an already-merged migration; always add the next numbered file. After adding a migration that changes the schema, run `npm run docs:schema` to regenerate `docs/schema.md`. Before merging a PR that adds a migration, update the branch with `main` and re-run all tests.
- **Sync-ready schema conventions:** Use UUID `TEXT` primary keys (`crypto.randomUUID()`), ISO-8601 UTC `created_at`/`updated_at`, nullable `project_id` for global-vs-project scoping (`NULL` = global, enforced with partial unique indexes instead of extra booleans), and keep machine-local paths in `project_paths` separate from portable `projects`.
- **No chat transcripts in DB:** Never store full agent chat transcripts in Hoshin's database; store only lightweight `{ harness, session_id }` pointers.

## Hard data boundary

This repository is public under the MIT license. Never commit:

- Private or company data, names, or internal work examples
- Secrets, credentials, or tokens
- Local filesystem paths containing usernames or private folders
