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

Migrations are plain, sequential `.sql` files colocated with the component that owns them:

- Core schema: `src/core/migrations/` (e.g. `0001_initial_core.sql`)
- Feature modules: `src/modules/<module>/migrations/` (e.g. `0001_create_proposals.sql`)

Rules:
- Name files with a zero-padded 4-digit prefix and lowercase description: `0001_description.sql`, `0002_description.sql`, etc.
- Never edit an already-applied migration; add the next numbered file instead.
- Migrations run automatically in strict order inside transactions when the database is opened.

## Development

Requires Node.js 24+.

```bash
npm install
npm run typecheck   # TypeScript strict check
npm run build       # Compiles src/ -> dist/ and copies .sql migrations into dist/
npm test            # Runs all tests with Node's built-in test runner
```

No extra manual steps are needed for `.sql` files: `npm run build` automatically copies all `src/**/*.sql` migration files into `dist/` so the compiled package runs identically to `src/`.

## License

MIT
