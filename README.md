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
