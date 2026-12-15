# Migration Test Fixtures

Frozen SQLite databases used by `tests/fixture-migration.test.ts` to verify sequential upgrades (`v1 -> latest`) never lose or corrupt user data.

## Practical rule for adding fixtures

- **Keep `v1_initial_core.db` frozen forever.** Never edit an already-merged fixture file.
- **Small migrations** (adding a column, index, or simple tweak) do **not** need a new fixture — they are automatically tested against existing frozen fixtures.
- **Major module milestones** (a PR introducing a new feature module with new tables and relationships) can add a new milestone fixture (e.g. `v2_<module>.db`) so future migrations verify those tables too.
