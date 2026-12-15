# Hoshin

A modular MCP toolset for working with coding agents in roles: a Project Lead, Feature Leads and workers.

Any fresh agent session can take on a role through a small skill. The MCP server keeps the shared state, so no single chat has to remember everything. Data stays in a local folder, outside the agent and outside this repo.

Status: early. Nothing is stable yet.

## Local Storage

Hoshin stores all shared state in a single local SQLite database outside project git repositories (using Node 24's built-in `node:sqlite`, with no native build dependencies).

Default database location:

- **Windows:** `%LOCALAPPDATA%\hoshin\hoshin.db`
- **macOS:** `~/Library/Application Support/hoshin/hoshin.db`
- **Linux:** `${XDG_DATA_HOME:-~/.local/share}/hoshin/hoshin.db`

Set `HOSHIN_DB_PATH` to override the location (for example, in tests or portable setups).

## Database Migrations

Migrations live in `migrations/` as one chronological sequence of plain `.sql` files (`0001_initial_core.sql`, `0002_<area>_<change>.sql`, ...).

- Never edit an already-applied migration; add the next numbered file.
- Applied migrations are tracked in `schema_migrations` and run automatically in order inside transactions when opening the database.
- Before applying pending migrations to an existing database, Hoshin automatically creates a timestamped backup in `backups/migrations/` next to `hoshin.db`. See [`docs/recovery.md`](docs/recovery.md) for verification and restore steps.
- Live schema reference and ER diagram: [`docs/schema.md`](docs/schema.md) (regenerate after adding a migration with `npm run docs:schema`).

## Development

Requires Node.js 24+.

```bash
npm install
npm run typecheck
npm run build
npm test
```

## License

MIT
