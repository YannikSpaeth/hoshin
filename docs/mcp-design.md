# MCP Host & Module Design

This note records the module contract and MCP tool-design conventions used across Hoshin.

## Module Contract

Each capability module lives in `src/modules/<name>/` and is registered statically in `DEFAULT_MODULES` (`src/modules/index.ts`).

A module exports a plain `HoshinModule` object:

- `name` (required): unique module identifier.
- `description` / `instructions` (optional): brief server guidance merged into the MCP server instructions.
- `tools` (optional): transport-agnostic tool definitions created with `defineTool(...)`.
- `prompts` (optional): MCP prompt definitions.
- `resources` (optional): MCP static resource definitions.
- `cliCommands` (optional): top-level CLI commands exposed by `hoshin <command>`.

Modules never import `@modelcontextprotocol/sdk`. Only `src/mcp/` adapts `HoshinModule` definitions to the MCP SDK, keeping modules reusable for CLI commands, future remote HTTP MCP transports, or optional UI adapters.

Schema changes always live in the single chronological `migrations/` directory rather than per-module migration runners.

## Token-Efficient MCP Patterns

To work reliably across OpenCode, Claude Code, Codex, and standard MCP clients without bloating agent context windows:

- **Naming:** Short `domain_action` snake_case names (for example, `project_list`, `project_resolve`).
- **Descriptions:** One concise sentence per tool and parameter.
- **Outputs:** Compact JSON returned in both `content[0].text` and `structuredContent`, echoing `projectId` on project-scoped responses.
- **Actionable errors:** Failed calls return `isError: true` with `{ error, code, next }` so the agent knows what failed and how to recover. CLI errors follow the same pattern (`Error (CODE): ...` plus `Next: ...`).
- **Explicit arguments on mutating tools & CLI commands (no silent defaults):** Across every MCP tool and CLI command that creates, registers, updates, or deletes state, important arguments must be required explicitly rather than silently defaulted or inferred. When a value is intentionally empty, automatic, self-targeted, or unchanged, require an explicit sentinel (`"none"`, `"auto"`, `"current"`, `"unchanged"`, or `{}`) so agents consciously choose every important field instead of overlooking it. For example, `session_register` requires explicit `role`, `label` (`"auto"` or text), `sessionTarget` (`"current"`, `"none"`, or `{ harness, session_id }`), `parentSessionId` (`"none"` or ID), `externalRef` (`"none"` or ref), `summary` (`"none"` or text), and `payload` (`{}` or object), while `session_update` requires explicit `id` (UUID, harness ID, or `"current"`), `status` (`"active"`, `"closed"`, or `"unchanged"`), and `summary` (text, `"none"`, or `"unchanged"`), with patch-style optional fields also accepting `"unchanged"`.

## Session Metadata Capture

Hoshin stores only lightweight `{ harness, session_id }` pointers (never chat transcripts):

- **Automatic capture:** When an MCP client sends `request.params._meta["ai.opencode/sessionID"]`, the MCP host extracts `{ harness: "opencode", session_id }` automatically on every request and passes it as `ctx.session`.
- **Optional fallback on write tools:** Tools marked `mutates: true` automatically receive an optional `session: { harness, session_id }` input parameter for harnesses that do not send request `_meta`. Read-only tools omit this parameter to keep schemas small.
- **Precedence & degradation:** Automatic `_meta` takes precedence over manual fallback; when neither is present, `ctx.session` degrades cleanly to `null`.
