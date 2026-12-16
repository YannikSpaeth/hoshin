import { parseArgs } from "node:util";
import { HoshinError, resolveProject, type SessionPointer } from "../../core/index.ts";
import type { HoshinCliCommand, HoshinCliContext } from "../types.ts";
import {
  listSessions,
  registerSession,
  SESSION_SORT_DIRECTIONS,
  SESSION_SORT_FIELDS,
  SESSION_STATUSES,
  updateSession,
  type SessionPayload,
  type SessionRecord,
  type SessionSortDirection,
  type SessionSortField,
  type SessionStatus,
} from "./store.ts";

function resolveCliProjectId(ctx: HoshinCliContext, explicitProject?: string): string {
  const resolved = resolveProject(ctx.db.db, {
    cwd: ctx.cwd,
    ...(explicitProject ? { project: explicitProject } : {}),
    autoCreate: false,
  });

  if (!resolved) {
    throw new HoshinError(
      "PROJECT_NOT_FOUND",
      explicitProject
        ? `Project "${explicitProject}" was not found.`
        : "No registered project matches the current directory.",
      "Run 'hoshin project init' first, or pass --project <id|slug>.",
    );
  }

  return resolved.project.id;
}

function parseExplicitNullable(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed.toLowerCase() === "none" ? null : trimmed;
}

function requireFlag(value: string | undefined, flagName: string, hint: string): string {
  const trimmed = value?.trim();
  if (!trimmed) {
    throw new HoshinError("MISSING_FLAG", `${flagName} is required.`, hint);
  }
  return trimmed;
}

function parseJsonObjectFlag(raw: string, flagName: string): SessionPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new HoshinError(
      "INVALID_JSON",
      `Invalid JSON for ${flagName}: ${message}`,
      `Pass a valid JSON object, e.g. ${flagName} '{}'`,
    );
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new HoshinError(
      "INVALID_PAYLOAD",
      `${flagName} must be a JSON object.`,
      `Pass a JSON object, e.g. ${flagName} '{}'`,
    );
  }

  return parsed as SessionPayload;
}

function parseSessionPointerFlags(
  harness: string | undefined,
  sessionId: string | undefined,
): SessionPointer | null {
  const h = harness?.trim();
  const s = sessionId?.trim();
  if (!h && !s) {
    return null;
  }
  if (!h || !s) {
    throw new HoshinError(
      "INVALID_ARGS",
      "Both --harness and --session-id must be provided together.",
      "Pass both --harness <name> and --session-id <id>, or omit both.",
    );
  }
  return { harness: h, session_id: s };
}

function parseLimitFlag(raw: string | undefined): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 200) {
    throw new HoshinError(
      "INVALID_ARGS",
      `Invalid --limit "${raw}": expected an integer between 1 and 200.`,
      "Pass --limit with a number between 1 and 200.",
    );
  }
  return value;
}

function parseStatusFlag(raw: string | undefined): SessionStatus | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const normalized = raw.trim().toLowerCase();
  if (!(SESSION_STATUSES as readonly string[]).includes(normalized)) {
    throw new HoshinError(
      "INVALID_STATUS",
      `Invalid --status "${raw}".`,
      `Use one of: ${SESSION_STATUSES.join(", ")}.`,
    );
  }
  return normalized as SessionStatus;
}

function parseSortByFlag(raw: string | undefined): SessionSortField | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const normalized = raw.trim().toLowerCase();
  if (!(SESSION_SORT_FIELDS as readonly string[]).includes(normalized)) {
    throw new HoshinError(
      "INVALID_SORT_FIELD",
      `Invalid --sort-by "${raw}".`,
      `Use one of: ${SESSION_SORT_FIELDS.join(", ")}.`,
    );
  }
  return normalized as SessionSortField;
}

function parseSortDirFlag(raw: string | undefined): SessionSortDirection | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const normalized = raw.trim().toLowerCase();
  if (!(SESSION_SORT_DIRECTIONS as readonly string[]).includes(normalized)) {
    throw new HoshinError(
      "INVALID_SORT_DIRECTION",
      `Invalid --sort-dir "${raw}".`,
      `Use one of: ${SESSION_SORT_DIRECTIONS.join(", ")}.`,
    );
  }
  return normalized as SessionSortDirection;
}

function formatSessionLine(s: SessionRecord): string {
  const refSuffix = s.externalRef ? ` (${s.externalRef})` : "";
  const summarySuffix = s.summary ? ` — ${s.summary}` : "";
  return `${s.id}  [${s.status}] ${s.label} (${s.role})${refSuffix}${summarySuffix}`;
}

function printSessionHelp(stdout: NodeJS.WritableStream): void {
  stdout.write(
    [
      "Usage: hoshin session <subcommand> [options]",
      "",
      "Subcommands:",
      "  register    Register a role session (all core flags required explicitly)",
      "  list        List and search sessions with filters and sorting",
      "  update      Update a session's status, summary, label, lineage, or payload",
      "",
      "Run 'hoshin session <subcommand> --help' for subcommand options.",
      "",
    ].join("\n"),
  );
}

function runSessionRegister(args: readonly string[], ctx: HoshinCliContext): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: false,
      options: {
        project: { type: "string", short: "p" },
        role: { type: "string" },
        label: { type: "string" },
        parent: { type: "string" },
        "external-ref": { type: "string" },
        summary: { type: "string" },
        payload: { type: "string" },
        harness: { type: "string" },
        "session-id": { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    throw new HoshinError(
      "INVALID_ARGS",
      error instanceof Error ? error.message : String(error),
      "Run 'hoshin session register --help' to see valid options.",
    );
  }

  if (parsed.values.help) {
    ctx.stdout.write(
      [
        "Usage: hoshin session register --project <id|slug> --role <role> --label <label|auto> --parent <id|none> --external-ref <ref|none> --summary <text|none> --payload <json> [options]",
        "",
        "Required options (no silent defaults):",
        "  -p, --project <id|slug>   Target project ID or slug",
        "  --role <role>             Lowercase role name (e.g. project-lead, feature-lead)",
        "  --label <label|auto>      Short display label or 'auto'",
        "  --parent <id|none>        Parent session ID or 'none'",
        "  --external-ref <ref|none> External ticket reference (e.g. gh#20) or 'none'",
        "  --summary <text|none>     Concise 1-line summary or 'none'",
        "  --payload <json>          JSON object for extra notes (e.g. '{}')",
        "",
        "Optional pointer & output flags:",
        "  --harness <name>          Harness name (paired with --session-id)",
        "  --session-id <id>         Harness session ID (paired with --harness)",
        "  --json                    Print compact JSON output",
        "  -h, --help                Show this help message",
        "",
      ].join("\n"),
    );
    return 0;
  }

  const projectFlag = requireFlag(
    parsed.values.project,
    "--project",
    "Pass --project <id|slug>.",
  );
  const role = requireFlag(
    parsed.values.role,
    "--role",
    "Pass --role <role> (e.g. --role project-lead).",
  );
  const label = requireFlag(
    parsed.values.label,
    "--label",
    "Pass --label <text|auto>.",
  );
  const parent = requireFlag(
    parsed.values.parent,
    "--parent",
    "Pass --parent <id|none>.",
  );
  const externalRef = requireFlag(
    parsed.values["external-ref"],
    "--external-ref",
    "Pass --external-ref <ref|none>.",
  );
  const summary = requireFlag(
    parsed.values.summary,
    "--summary",
    "Pass --summary <text|none>.",
  );
  const payloadRaw = requireFlag(
    parsed.values.payload,
    "--payload",
    "Pass --payload '{}' or a JSON object.",
  );

  const projectId = resolveCliProjectId(ctx, projectFlag);
  const payload = parseJsonObjectFlag(payloadRaw, "--payload");
  const pointer = parseSessionPointerFlags(parsed.values.harness, parsed.values["session-id"]);

  const result = registerSession(ctx.db.db, {
    projectId,
    role,
    label,
    parentSessionId: parseExplicitNullable(parent),
    externalRef: parseExplicitNullable(externalRef),
    summary: parseExplicitNullable(summary),
    payload,
    session: pointer,
  });

  if (parsed.values.json) {
    ctx.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  }

  if (result.alreadyRegistered) {
    ctx.stdout.write(`Existing session: ${formatSessionLine(result.session)}\n`);
    if (result.reason) {
      ctx.stdout.write(`Note: ${result.reason}\n`);
    }
  } else {
    ctx.stdout.write(`Registered session: ${formatSessionLine(result.session)}\n`);
  }
  return 0;
}

function runSessionList(args: readonly string[], ctx: HoshinCliContext): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: false,
      options: {
        project: { type: "string", short: "p" },
        role: { type: "string" },
        status: { type: "string" },
        "external-ref": { type: "string" },
        parent: { type: "string" },
        harness: { type: "string" },
        query: { type: "string", short: "q" },
        "sort-by": { type: "string" },
        "sort-dir": { type: "string" },
        limit: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    throw new HoshinError(
      "INVALID_ARGS",
      error instanceof Error ? error.message : String(error),
      "Run 'hoshin session list --help' to see valid options.",
    );
  }

  if (parsed.values.help) {
    ctx.stdout.write(
      [
        "Usage: hoshin session list [options]",
        "",
        "Options:",
        "  -p, --project <id|slug>   Project ID or slug (defaults to active project)",
        "  --role <role>             Filter by role",
        "  --status <active|closed>  Filter by status",
        "  --external-ref <ref>      Filter by external reference",
        "  --parent <id>             Filter by parent session ID",
        "  --harness <name>          Filter by harness",
        "  -q, --query <text>        Case-insensitive text search",
        `  --sort-by <field>         Sort field (${SESSION_SORT_FIELDS.join(", ")})`,
        "  --sort-dir <asc|desc>     Sort direction (default: desc)",
        "  --limit <n>               Max results (default: 20, max: 200)",
        "  --json                    Print compact JSON output",
        "  -h, --help                Show this help message",
        "",
      ].join("\n"),
    );
    return 0;
  }

  const projectId = resolveCliProjectId(ctx, parsed.values.project);
  const status = parseStatusFlag(parsed.values.status);
  const sortBy = parseSortByFlag(parsed.values["sort-by"]);
  const sortDir = parseSortDirFlag(parsed.values["sort-dir"]);
  const limit = parseLimitFlag(parsed.values.limit);

  const result = listSessions(ctx.db.db, {
    projectId,
    ...(parsed.values.role !== undefined ? { role: parsed.values.role } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(parsed.values["external-ref"] !== undefined
      ? { externalRef: parsed.values["external-ref"] }
      : {}),
    ...(parsed.values.parent !== undefined ? { parentSessionId: parsed.values.parent } : {}),
    ...(parsed.values.harness !== undefined ? { harness: parsed.values.harness } : {}),
    ...(parsed.values.query !== undefined ? { query: parsed.values.query } : {}),
    ...(sortBy !== undefined ? { sortBy } : {}),
    ...(sortDir !== undefined ? { sortDir } : {}),
    ...(limit !== undefined ? { limit } : {}),
  });

  if (parsed.values.json) {
    ctx.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  }

  if (result.sessions.length === 0) {
    ctx.stdout.write("No sessions matched.\n");
  } else {
    for (const s of result.sessions) {
      ctx.stdout.write(`${formatSessionLine(s)}\n`);
    }
  }
  ctx.stdout.write(
    `Counts: active=${result.counts.active} closed=${result.counts.closed} total=${result.counts.total}\n`,
  );
  return 0;
}

function runSessionUpdate(args: readonly string[], ctx: HoshinCliContext): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        project: { type: "string", short: "p" },
        status: { type: "string" },
        summary: { type: "string" },
        label: { type: "string" },
        "external-ref": { type: "string" },
        parent: { type: "string" },
        payload: { type: "string" },
        "replace-payload": { type: "boolean", default: false },
        harness: { type: "string" },
        "session-id": { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    throw new HoshinError(
      "INVALID_ARGS",
      error instanceof Error ? error.message : String(error),
      "Run 'hoshin session update --help' to see valid options.",
    );
  }

  if (parsed.values.help) {
    ctx.stdout.write(
      [
        "Usage: hoshin session update <id|current> --status <active|closed|unchanged> --summary <text|none|unchanged> [options]",
        "",
        "Required arguments (no silent defaults):",
        "  <id|current>                        Session UUID, harness session_id, or 'current'",
        "  --status <active|closed|unchanged>  Explicit status choice",
        "  --summary <text|none|unchanged>     Explicit summary choice",
        "",
        "Optional options:",
        "  -p, --project <id|slug>             Project ID or slug",
        "  --label <text>                      Updated display label",
        "  --external-ref <ref|none>           Updated external reference or 'none'",
        "  --parent <id|none>                  Updated parent session ID or 'none'",
        "  --payload <json>                    JSON object merged into payload",
        "  --replace-payload                   Replace payload instead of merging",
        "  --harness <name>                    Harness name (paired with --session-id for 'current')",
        "  --session-id <id>                   Harness session ID (paired with --harness for 'current')",
        "  --json                              Print compact JSON output",
        "  -h, --help                          Show this help message",
        "",
      ].join("\n"),
    );
    return 0;
  }

  const targetId = parsed.positionals[0]?.trim();
  if (!targetId) {
    throw new HoshinError(
      "MISSING_ARG",
      "Session id (or 'current') is required.",
      "Usage: hoshin session update <id|current> --status <active|closed|unchanged> --summary <text|none|unchanged>",
    );
  }

  const rawStatus = requireFlag(
    parsed.values.status,
    "--status",
    "Pass --status active, --status closed, or --status unchanged.",
  ).toLowerCase();

  let statusUpdate: SessionStatus | undefined;
  if (rawStatus !== "unchanged") {
    statusUpdate = parseStatusFlag(rawStatus);
  }

  const rawSummary = requireFlag(
    parsed.values.summary,
    "--summary",
    "Pass --summary <text>, --summary none, or --summary unchanged.",
  );
  const summaryUpdate =
    rawSummary.toLowerCase() === "unchanged" ? undefined : parseExplicitNullable(rawSummary);

  const projectId =
    parsed.values.project !== undefined
      ? resolveCliProjectId(ctx, parsed.values.project)
      : targetId.toLowerCase() === "current"
        ? resolveProject(ctx.db.db, { cwd: ctx.cwd, autoCreate: false })?.project.id
        : undefined;

  const payload =
    parsed.values.payload !== undefined
      ? parseJsonObjectFlag(parsed.values.payload, "--payload")
      : undefined;

  const pointer = parseSessionPointerFlags(parsed.values.harness, parsed.values["session-id"]);

  const labelUpdate =
    parsed.values.label !== undefined && parsed.values.label.trim().toLowerCase() !== "unchanged"
      ? parsed.values.label
      : undefined;
  const externalRefUpdate =
    parsed.values["external-ref"] !== undefined &&
    parsed.values["external-ref"].trim().toLowerCase() !== "unchanged"
      ? parseExplicitNullable(parsed.values["external-ref"])
      : undefined;
  const parentUpdate =
    parsed.values.parent !== undefined && parsed.values.parent.trim().toLowerCase() !== "unchanged"
      ? parseExplicitNullable(parsed.values.parent)
      : undefined;

  const result = updateSession(ctx.db.db, {
    id: targetId,
    ...(projectId !== undefined ? { projectId } : {}),
    ...(statusUpdate !== undefined ? { status: statusUpdate } : {}),
    ...(summaryUpdate !== undefined ? { summary: summaryUpdate } : {}),
    ...(labelUpdate !== undefined ? { label: labelUpdate } : {}),
    ...(externalRefUpdate !== undefined ? { externalRef: externalRefUpdate } : {}),
    ...(parentUpdate !== undefined ? { parentSessionId: parentUpdate } : {}),
    ...(payload !== undefined ? { payload } : {}),
    ...(parsed.values["replace-payload"] ? { replacePayload: true } : {}),
    session: pointer,
  });

  if (parsed.values.json) {
    ctx.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  }

  ctx.stdout.write(`Updated session: ${formatSessionLine(result.session)}\n`);
  return 0;
}

export const sessionCliCommand: HoshinCliCommand = {
  name: "session",
  summary: "Register, list, and update role sessions",
  run: (args, ctx) => {
    const [subcommand, ...rest] = args;
    if (!subcommand || subcommand === "help" || subcommand === "--help" || subcommand === "-h") {
      printSessionHelp(ctx.stdout);
      return 0;
    }

    switch (subcommand) {
      case "register":
        return runSessionRegister(rest, ctx);
      case "list":
        return runSessionList(rest, ctx);
      case "update":
        return runSessionUpdate(rest, ctx);
      default:
        throw new HoshinError(
          "UNKNOWN_SUBCOMMAND",
          `Unknown session subcommand "${subcommand}".`,
          "Run 'hoshin session --help' to see available subcommands.",
        );
    }
  },
};
