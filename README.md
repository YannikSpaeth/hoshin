# Hoshin

A modular MCP toolset for working with coding agents in roles: a Project Lead, Feature Leads and workers.

Any fresh agent session can take on a role through a small skill. The MCP server keeps the shared state, so no single chat has to remember everything. Data stays in a local folder, outside the agent and outside this repo.

Status: early. Nothing is stable yet.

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
