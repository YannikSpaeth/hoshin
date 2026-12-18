# Hoshin

**A local scratchpad for the conversations behind your code.**

[![Node.js](https://img.shields.io/badge/Node.js-24%2B-417e38?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![SQLite](https://img.shields.io/badge/SQLite-003b57?style=flat-square&logo=sqlite&logoColor=white)](https://sqlite.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-64748b?style=flat-square)](LICENSE)

Hoshin keeps track of unfinished ideas, open questions, and decisions across coding agent sessions. Start a fresh chat, even in a different agent, and pick up where you left off.

[Why Hoshin?](#why-hoshin) · [How it works](#how-it-works) · [Quick start](#quick-start) · [Docs & internals](#docs--internals)

## Why Hoshin?

You spend an hour talking through five features. Two sound promising, one needs more thought, and somewhere in the middle you made an important decision about backwards compatibility.

Tomorrow, you open a fresh chat. How much of that conversation do you want to repeat?

GitHub Issues and Linear are great for work you've committed to. They're awkward places to keep half-formed ideas and twenty small questions about a single feature.

Hoshin gives you somewhere to work through those questions. Your agent puts the agreed scope in your issue tracker, and the working notes stay local.

## How it works

```mermaid
flowchart LR
    A("Brain dump") --> B["Project Lead<br/>Threads &amp; questions"]
    B --> C["External issue<br/>Agreed scope"]
    C --> D["Feature Lead<br/>Technical questions"]
    D --> E("Ship &amp; close")

    style B fill:#dbeafe,stroke:#3b82f6,color:#1e3a8a
    style C fill:#f1f5f9,stroke:#94a3b8,color:#334155
    style D fill:#dbeafe,stroke:#3b82f6,color:#1e3a8a
    style E fill:#dcfce7,stroke:#22c55e,color:#14532d
```

1. The **Project Lead** sorts your ideas into threads and helps you answer open questions.
2. Once you agree on scope, the agent creates an issue in your tracker and links it to the thread.
3. The **Feature Lead** picks up the same thread in a fresh session to work through technical decisions.
4. When the feature ships, the agent updates the issue and closes the thread.

### Example: CSV export

You start with a rough idea:

> We should support CSV exports. Maybe JSON too. People need to export filtered results, but I'm not sure what to do with hidden columns. Also, the search box is painfully slow.

The Project Lead creates two threads. You set the search problem aside and work through the export questions.

| Question | Decision |
| :--- | :--- |
| Which formats should we support? | CSV first. Revisit JSON after launch. |
| Should exports respect active filters? | Yes. |
| What about hidden columns? | Export only visible columns. |

The resulting issue is short:

> **Export filtered results to CSV**
>
> Let users download the current filtered results as a CSV file. Include only visible columns. JSON export is outside the initial scope.

Later, the Feature Lead opens the same thread and asks: *Should large exports stream directly to disk?*

You can get straight to that question without explaining the feature again.

## Quick start

Requires **Node.js 24+** and npm.

### 1. Build and link

```bash
git clone https://github.com/YannikSpaeth/hoshin.git
cd hoshin
npm ci
npm run build
npm link
```

### 2. Register the MCP server

Configure your client to launch `hoshin mcp` as a local stdio server.

<details>
<summary><strong>OpenCode</strong></summary>

```bash
opencode mcp add --global hoshin -- hoshin mcp
opencode mcp list
```

</details>

<details>
<summary><strong>Claude Code</strong></summary>

```bash
claude mcp add --scope user hoshin -- hoshin mcp
```

</details>

<details>
<summary><strong>Codex</strong></summary>

```bash
codex mcp add hoshin -- hoshin mcp
```

</details>

<details>
<summary><strong>Cursor and other stdio MCP clients</strong></summary>

Merge this entry into your global MCP configuration. For Cursor, use `~/.cursor/mcp.json`.

```json
{
  "mcpServers": {
    "hoshin": {
      "command": "hoshin",
      "args": ["mcp"]
    }
  }
}
```

</details>

### 3. Install the global skills

Copy or symlink the skill directories from [`skills/`](skills/) into `~/.agents/skills/` so one shared folder works across OpenCode, Codex, Cursor, and GitHub Copilot (for Claude Code, install them into `~/.claude/skills/` instead). Roles and conversation style stay separate so you can stack them or use them on their own:

- [`hoshin-flow`](skills/hoshin-flow/SKILL.md): Flow-state questioning and silent scratchpad tracking (stack with a role or use standalone).
- [`hoshin-pl`](skills/hoshin-pl/SKILL.md): Project Lead for capturing ideas, shaping scope, and preparing issues.
- [`hoshin-fl`](skills/hoshin-fl/SKILL.md): Feature Lead for picking up threads, technical planning, and delivery.

| Agent | Global skills directory |
| :--- | :--- |
| OpenCode, Codex, Cursor, GitHub Copilot | `~/.agents/skills/` *(shared)* |
| Claude Code | `~/.claude/skills/` |

### 4. Start a conversation

Open your coding agent in the project you want to work on:

> Use hoshin-pl and hoshin-flow. I have a few ideas for this project. Help me sort them into threads and work through the open questions.

When you're ready to implement a feature, start a fresh session:

> Use hoshin-fl and hoshin-flow. Pick up the CSV export thread, review the linked issue, and walk me through the remaining technical decisions.

You can also load `hoshin-flow` on its own for architecture, planning, or learning conversations outside a full role workflow.

## Docs & internals

- [Database schema](docs/schema.md): Generated reference for the SQLite database.
- [MCP design](docs/mcp-design.md): Tool conventions and design decisions.
- [Recovery guide](docs/recovery.md): Verify backups and restore your data.
- [Contributing](CONTRIBUTING.md): Development setup and contribution guidelines.

Hoshin stores working notes locally, outside your repositories, and never saves chat transcripts. Licensed under [MIT](LICENSE).
