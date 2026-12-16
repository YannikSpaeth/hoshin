# Hoshin

A modular MCP toolset for working with coding agents in roles: a Project Lead, Feature Leads and workers.

Any fresh agent session can take on a role through a small skill. The MCP server keeps the shared state, so no single chat has to remember everything. Data stays in a local folder, outside the agent and outside this repo.

Status: early. Nothing is stable yet.

## Quick Start (CLI & MCP)

Requires Node.js 24+. Install locally or globally instead of `npx -y` for fast startup and offline reliability (especially on Windows):

```bash
npm install
npm run build
npm link
```

Verify the binary:

```bash
hoshin --version
hoshin project init
hoshin project list
hoshin proposal create --title "Add export" --summary "Export proposals to CSV" --state raw
hoshin proposal list
```

## Modules

- **`project`** (`project_list`, `project_resolve`, `hoshin project`): Project registration, local path mapping, and worktree-aware resolution.
- **`proposals`** (`state_create`, `proposal_create`, `proposal_list`, `proposal_get`, `proposal_update`, `proposal_search`, `hoshin proposal`, `hoshin state`): Pre-ticket capture, triage (`raw`, `needs_info`, `ready`, `parked`, `rejected`, `promoted`, plus explicit custom states), flexible JSON notes, tag links, cross-state search, and multi-session `{ harness, session_id }` provenance.
- **`sessions`** (`session_register`, `session_list`, `session_update`, `hoshin session`): Role session registry with atomic per-project `PL #N` numbering, `PL -> FL` parent lineage, ticket links, flexible JSON notes, and combinable filter/sort search (metadata only, never chat transcripts).

### Connecting from OpenCode (or any stdio MCP client)

Add Hoshin as a local stdio MCP server:

```json
{
  "mcp": {
    "servers": {
      "hoshin": {
        "type": "local",
        "command": ["hoshin", "mcp"]
      }
    }
  }
}
```

## Architecture & Modules

Hoshin separates core storage (`src/core/`), capability modules (`src/modules/<name>/`), the MCP host (`src/mcp/`), and the CLI host (`src/cli/`).

- Adding or removing a module touches only its folder under `src/modules/<name>/` and the static `DEFAULT_MODULES` list in `src/modules/index.ts` (plus a numbered SQL file in `migrations/` if it needs new tables).
- See [`docs/mcp-design.md`](docs/mcp-design.md) for the module contract, session capture rules, and MCP tool design patterns.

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
