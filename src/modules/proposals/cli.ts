import { parseArgs } from "node:util";
import {
  HoshinError,
  listStates,
  resolveProject,
  STATE_KINDS,
  type StateKind,
} from "../../core/index.ts";
import type { HoshinCliCommand, HoshinCliContext } from "../types.ts";
import {
  createExplicitState,
  createProposal,
  getProposalById,
  listProposals,
  PROPOSAL_SEARCH_FIELDS,
  searchProposals,
  updateProposal,
  type ProposalDetail,
  type ProposalPayload,
  type ProposalSearchField,
  type ProposalSummary,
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

function parseJsonObjectFlag(raw: string, flagName: string): ProposalPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new HoshinError(
      "INVALID_JSON",
      `Invalid JSON for ${flagName}: ${message}`,
      `Pass a valid JSON object, e.g. ${flagName} '{"notes":"..."}'`,
    );
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new HoshinError(
      "INVALID_PAYLOAD",
      `${flagName} must be a JSON object.`,
      `Pass a JSON object, e.g. ${flagName} '{"notes":"..."}'`,
    );
  }

  return parsed as ProposalPayload;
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

function parseStateKindFlag(raw: string | undefined): StateKind | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const normalized = raw.trim().toLowerCase();
  if (!(STATE_KINDS as readonly string[]).includes(normalized)) {
    throw new HoshinError(
      "INVALID_STATE_KIND",
      `Invalid --kind "${raw}".`,
      `Use one of: ${STATE_KINDS.join(", ")}.`,
    );
  }
  return normalized as StateKind;
}

function parseSearchFieldsFlag(rawList: readonly string[] | undefined): ProposalSearchField[] | undefined {
  if (!rawList || rawList.length === 0) {
    return undefined;
  }
  const fields: ProposalSearchField[] = [];
  for (const item of rawList) {
    for (const part of item.split(",")) {
      const normalized = part.trim().toLowerCase();
      if (!normalized) {
        continue;
      }
      if (!(PROPOSAL_SEARCH_FIELDS as readonly string[]).includes(normalized)) {
        throw new HoshinError(
          "INVALID_SEARCH_FIELD",
          `Invalid --field "${part}".`,
          `Use one or more of: ${PROPOSAL_SEARCH_FIELDS.join(", ")}.`,
        );
      }
      fields.push(normalized as ProposalSearchField);
    }
  }
  return fields.length > 0 ? fields : undefined;
}

function splitTagFlags(rawList: readonly string[] | undefined): string[] | undefined {
  if (!rawList || rawList.length === 0) {
    return undefined;
  }
  const tags: string[] = [];
  for (const item of rawList) {
    for (const part of item.split(",")) {
      const trimmed = part.trim();
      if (trimmed) {
        tags.push(trimmed);
      }
    }
  }
  return tags;
}

function formatProposalLine(p: ProposalSummary): string {
  const tagSuffix = p.tags.length > 0 ? ` [${p.tags.join(", ")}]` : "";
  const refSuffix = p.externalRef ? ` (${p.externalRef})` : "";
  return `${p.id}  [${p.state}] ${p.title}${tagSuffix}${refSuffix}`;
}

function printProposalDetail(stdout: NodeJS.WritableStream, p: ProposalDetail): void {
  const lines = [
    `${p.title} (${p.id})`,
    `  state:   ${p.state} (${p.stateKind})`,
    `  summary: ${p.summary}`,
  ];
  if (p.tags.length > 0) {
    lines.push(`  tags:    ${p.tags.join(", ")}`);
  }
  if (p.externalRef) {
    lines.push(`  ref:     ${p.externalRef}`);
  }
  if (p.reason) {
    lines.push(`  reason:  ${p.reason}`);
  }
  if (Object.keys(p.payload).length > 0) {
    lines.push(`  payload: ${JSON.stringify(p.payload)}`);
  }
  if (p.sessions.length > 0) {
    const sessionList = p.sessions.map((s) => `${s.harness}:${s.session_id}`).join(", ");
    lines.push(`  sessions: ${sessionList}`);
  }
  stdout.write(`${lines.join("\n")}\n`);
}

function printProposalHelp(stdout: NodeJS.WritableStream): void {
  stdout.write(
    [
      "Usage: hoshin proposal <command> [options]",
      "",
      "Commands:",
      "  create               Create a new proposal (--title, --summary, --state required)",
      "  list                 List active proposals + counts (supports combinable filters)",
      "  get <id>             Show full proposal details including payload and sessions",
      "  update <id>          Update proposal fields, tags, state, or payload",
      "  search [query]       Search proposals across all states",
      "  promote <id>         Promote a proposal (--external-ref required)",
      "  park <id>            Park a proposal for later",
      "  reject <id>          Reject a proposal (--reason required)",
      "",
      "Run 'hoshin proposal <command> --help' for command options.",
      "",
    ].join("\n"),
  );
}

function printStateHelp(stdout: NodeJS.WritableStream): void {
  stdout.write(
    [
      "Usage: hoshin state <command> [options]",
      "",
      "Commands:",
      "  create <name>   Create a custom state (--kind and --scope required)",
      "  list            List available states",
      "",
      "Options for create:",
      "  --kind <open|parked|closed>   Required lifecycle bucket",
      "  --scope <global|project>      Required scope ('global' or projectId/slug)",
      "  --sort-order <number>         Optional display sort order",
      "  --json                        Output compact JSON",
      "",
      "Options for list:",
      "  --project <id|slug>           Include states for a specific project",
      "  --kind <open|parked|closed>   Filter by state kind",
      "  --json                        Output compact JSON",
      "",
    ].join("\n"),
  );
}

function runProposalCreate(args: readonly string[], ctx: HoshinCliContext): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        project: { type: "string" },
        title: { type: "string" },
        summary: { type: "string" },
        state: { type: "string" },
        tag: { type: "string", multiple: true },
        reason: { type: "string" },
        "external-ref": { type: "string" },
        payload: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    throw new HoshinError(
      "INVALID_ARGS",
      error instanceof Error ? error.message : String(error),
      "Run 'hoshin proposal --help' to see valid options.",
    );
  }

  if (parsed.values.help) {
    printProposalHelp(ctx.stdout);
    return 0;
  }

  const title = parsed.values.title ?? parsed.positionals[0];
  const summary = parsed.values.summary;
  const state = parsed.values.state;

  if (!title || !summary || !state) {
    throw new HoshinError(
      "INVALID_ARGS",
      "Creating a proposal requires --title, --summary, and --state.",
      'Example: hoshin proposal create --title "Add export" --summary "Export CSV" --state raw',
    );
  }

  const projectId = resolveCliProjectId(ctx, parsed.values.project);
  const tags = splitTagFlags(parsed.values.tag);
  const payload =
    parsed.values.payload !== undefined
      ? parseJsonObjectFlag(parsed.values.payload, "--payload")
      : undefined;

  const proposal = createProposal(ctx.db.db, {
    projectId,
    title,
    summary,
    state,
    ...(tags !== undefined ? { tags } : {}),
    ...(parsed.values.reason !== undefined ? { reason: parsed.values.reason } : {}),
    ...(parsed.values["external-ref"] !== undefined
      ? { externalRef: parsed.values["external-ref"] }
      : {}),
    ...(payload !== undefined ? { payload } : {}),
  });

  if (parsed.values.json) {
    ctx.stdout.write(`${JSON.stringify({ projectId, proposal })}\n`);
    return 0;
  }

  printProposalDetail(ctx.stdout, proposal);
  return 0;
}

function runProposalList(args: readonly string[], ctx: HoshinCliContext): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: false,
      options: {
        project: { type: "string" },
        state: { type: "string" },
        kind: { type: "string" },
        all: { type: "boolean", default: false },
        tag: { type: "string", multiple: true },
        "external-ref": { type: "string" },
        limit: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    throw new HoshinError(
      "INVALID_ARGS",
      error instanceof Error ? error.message : String(error),
      "Run 'hoshin proposal --help' to see valid options.",
    );
  }

  if (parsed.values.help) {
    printProposalHelp(ctx.stdout);
    return 0;
  }

  const projectId = resolveCliProjectId(ctx, parsed.values.project);
  const stateKind = parseStateKindFlag(parsed.values.kind);
  const tags = splitTagFlags(parsed.values.tag);
  const limit = parseLimitFlag(parsed.values.limit);

  const result = listProposals(ctx.db.db, {
    projectId,
    ...(parsed.values.state !== undefined ? { state: parsed.values.state } : {}),
    ...(stateKind !== undefined ? { stateKind } : {}),
    ...(parsed.values.all ? { includeAll: true } : {}),
    ...(tags !== undefined ? { tags } : {}),
    ...(parsed.values["external-ref"] !== undefined
      ? { externalRef: parsed.values["external-ref"] }
      : {}),
    ...(limit !== undefined ? { limit } : {}),
  });

  if (parsed.values.json) {
    ctx.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  }

  if (result.proposals.length === 0) {
    ctx.stdout.write("No matching proposals.\n");
  } else {
    for (const proposal of result.proposals) {
      ctx.stdout.write(`${formatProposalLine(proposal)}\n`);
    }
  }
  ctx.stdout.write(
    `Counts: open=${result.counts.open} parked=${result.counts.parked} closed=${result.counts.closed} total=${result.counts.total}\n`,
  );
  return 0;
}

function runProposalGet(args: readonly string[], ctx: HoshinCliContext): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    throw new HoshinError(
      "INVALID_ARGS",
      error instanceof Error ? error.message : String(error),
      "Usage: hoshin proposal get <id> [--json]",
    );
  }

  if (parsed.values.help) {
    printProposalHelp(ctx.stdout);
    return 0;
  }

  const id = parsed.positionals[0]?.trim();
  if (!id) {
    throw new HoshinError(
      "INVALID_ARGS",
      "Missing proposal id.",
      "Usage: hoshin proposal get <id> [--json]",
    );
  }

  const proposal = getProposalById(ctx.db.db, id);
  if (!proposal) {
    throw new HoshinError(
      "PROPOSAL_NOT_FOUND",
      `Proposal "${id}" was not found.`,
      "Run 'hoshin proposal list' or 'hoshin proposal search' to find a valid id.",
    );
  }

  if (parsed.values.json) {
    ctx.stdout.write(`${JSON.stringify({ projectId: proposal.projectId, proposal })}\n`);
    return 0;
  }

  printProposalDetail(ctx.stdout, proposal);
  return 0;
}

function runProposalUpdate(args: readonly string[], ctx: HoshinCliContext): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        title: { type: "string" },
        summary: { type: "string" },
        state: { type: "string" },
        tags: { type: "string" },
        "add-tag": { type: "string", multiple: true },
        "remove-tag": { type: "string", multiple: true },
        reason: { type: "string" },
        "external-ref": { type: "string" },
        payload: { type: "string" },
        "replace-payload": { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    throw new HoshinError(
      "INVALID_ARGS",
      error instanceof Error ? error.message : String(error),
      "Run 'hoshin proposal --help' to see valid options.",
    );
  }

  if (parsed.values.help) {
    printProposalHelp(ctx.stdout);
    return 0;
  }

  const id = parsed.positionals[0]?.trim();
  if (!id) {
    throw new HoshinError(
      "INVALID_ARGS",
      "Missing proposal id.",
      "Usage: hoshin proposal update <id> [options]",
    );
  }

  const tags =
    parsed.values.tags !== undefined
      ? parsed.values.tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
      : undefined;
  const addTags = splitTagFlags(parsed.values["add-tag"]);
  const removeTags = splitTagFlags(parsed.values["remove-tag"]);
  const payload =
    parsed.values.payload !== undefined
      ? parseJsonObjectFlag(parsed.values.payload, "--payload")
      : undefined;

  const proposal = updateProposal(ctx.db.db, {
    id,
    ...(parsed.values.title !== undefined ? { title: parsed.values.title } : {}),
    ...(parsed.values.summary !== undefined ? { summary: parsed.values.summary } : {}),
    ...(parsed.values.state !== undefined ? { state: parsed.values.state } : {}),
    ...(tags !== undefined ? { tags } : {}),
    ...(addTags !== undefined ? { addTags } : {}),
    ...(removeTags !== undefined ? { removeTags } : {}),
    ...(parsed.values.reason !== undefined ? { reason: parsed.values.reason } : {}),
    ...(parsed.values["external-ref"] !== undefined
      ? { externalRef: parsed.values["external-ref"] }
      : {}),
    ...(payload !== undefined ? { payload } : {}),
    ...(parsed.values["replace-payload"] ? { replacePayload: true } : {}),
  });

  if (parsed.values.json) {
    ctx.stdout.write(`${JSON.stringify({ projectId: proposal.projectId, proposal })}\n`);
    return 0;
  }

  printProposalDetail(ctx.stdout, proposal);
  return 0;
}

function runProposalSearch(args: readonly string[], ctx: HoshinCliContext): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        project: { type: "string" },
        field: { type: "string", multiple: true },
        state: { type: "string" },
        kind: { type: "string" },
        tag: { type: "string", multiple: true },
        "external-ref": { type: "string" },
        limit: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    throw new HoshinError(
      "INVALID_ARGS",
      error instanceof Error ? error.message : String(error),
      "Run 'hoshin proposal --help' to see valid options.",
    );
  }

  if (parsed.values.help) {
    printProposalHelp(ctx.stdout);
    return 0;
  }

  const projectId = resolveCliProjectId(ctx, parsed.values.project);
  const query = parsed.positionals.join(" ").trim() || undefined;
  const fields = parseSearchFieldsFlag(parsed.values.field);
  const stateKind = parseStateKindFlag(parsed.values.kind);
  const tags = splitTagFlags(parsed.values.tag);
  const limit = parseLimitFlag(parsed.values.limit);

  const result = searchProposals(ctx.db.db, {
    projectId,
    ...(query !== undefined ? { query } : {}),
    ...(fields !== undefined ? { fields } : {}),
    ...(parsed.values.state !== undefined ? { state: parsed.values.state } : {}),
    ...(stateKind !== undefined ? { stateKind } : {}),
    ...(tags !== undefined ? { tags } : {}),
    ...(parsed.values["external-ref"] !== undefined
      ? { externalRef: parsed.values["external-ref"] }
      : {}),
    ...(limit !== undefined ? { limit } : {}),
  });

  if (parsed.values.json) {
    ctx.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  }

  if (result.proposals.length === 0) {
    ctx.stdout.write("No proposals matched.\n");
  } else {
    for (const proposal of result.proposals) {
      ctx.stdout.write(`${formatProposalLine(proposal)}\n`);
    }
  }
  ctx.stdout.write(
    `Matched: ${result.totalMatched} (open=${result.counts.open} parked=${result.counts.parked} closed=${result.counts.closed})\n`,
  );
  return 0;
}

function runProposalTransition(
  targetState: "promoted" | "parked" | "rejected",
  args: readonly string[],
  ctx: HoshinCliContext,
): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        reason: { type: "string" },
        "external-ref": { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    throw new HoshinError(
      "INVALID_ARGS",
      error instanceof Error ? error.message : String(error),
      `Usage: hoshin proposal ${targetState === "promoted" ? "promote" : targetState === "parked" ? "park" : "reject"} <id> [options]`,
    );
  }

  if (parsed.values.help) {
    printProposalHelp(ctx.stdout);
    return 0;
  }

  const id = parsed.positionals[0]?.trim();
  if (!id) {
    throw new HoshinError(
      "INVALID_ARGS",
      "Missing proposal id.",
      `Usage: hoshin proposal ${targetState === "promoted" ? "promote" : targetState === "parked" ? "park" : "reject"} <id> [options]`,
    );
  }

  const proposal = updateProposal(ctx.db.db, {
    id,
    state: targetState,
    ...(parsed.values.reason !== undefined ? { reason: parsed.values.reason } : {}),
    ...(parsed.values["external-ref"] !== undefined
      ? { externalRef: parsed.values["external-ref"] }
      : {}),
  });

  if (parsed.values.json) {
    ctx.stdout.write(`${JSON.stringify({ projectId: proposal.projectId, proposal })}\n`);
    return 0;
  }

  printProposalDetail(ctx.stdout, proposal);
  return 0;
}

function runStateCreate(args: readonly string[], ctx: HoshinCliContext): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        kind: { type: "string" },
        scope: { type: "string" },
        "sort-order": { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    throw new HoshinError(
      "INVALID_ARGS",
      error instanceof Error ? error.message : String(error),
      "Run 'hoshin state --help' to see valid options.",
    );
  }

  if (parsed.values.help) {
    printStateHelp(ctx.stdout);
    return 0;
  }

  const name = parsed.positionals[0]?.trim();
  const kind = parseStateKindFlag(parsed.values.kind);
  const scope = parsed.values.scope?.trim();

  if (!name || !kind || !scope) {
    throw new HoshinError(
      "INVALID_ARGS",
      "Creating a state requires <name>, --kind <open|parked|closed>, and --scope <global|projectId>.",
      "Example: hoshin state create waiting_on_design --kind open --scope global",
    );
  }

  let sortOrder: number | undefined;
  if (parsed.values["sort-order"] !== undefined) {
    const num = Number(parsed.values["sort-order"]);
    if (!Number.isInteger(num)) {
      throw new HoshinError(
        "INVALID_ARGS",
        `Invalid --sort-order "${parsed.values["sort-order"]}": expected an integer.`,
        "Pass an integer such as --sort-order 15.",
      );
    }
    sortOrder = num;
  }

  const isGlobal = scope.toLowerCase() === "global";
  const projectId = isGlobal ? null : resolveCliProjectId(ctx, scope);

  const state = createExplicitState(ctx.db.db, {
    name,
    kind,
    projectId,
    ...(sortOrder !== undefined ? { sortOrder } : {}),
  });

  const payload = {
    projectId: state.projectId,
    scope: state.projectId === null ? "global" : "project",
    state,
  };

  if (parsed.values.json) {
    ctx.stdout.write(`${JSON.stringify(payload)}\n`);
    return 0;
  }

  ctx.stdout.write(
    `Created ${payload.scope} state "${state.name}" (kind=${state.kind}, id=${state.id})\n`,
  );
  return 0;
}

function runStateList(args: readonly string[], ctx: HoshinCliContext): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: false,
      options: {
        project: { type: "string" },
        kind: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    throw new HoshinError(
      "INVALID_ARGS",
      error instanceof Error ? error.message : String(error),
      "Run 'hoshin state --help' to see valid options.",
    );
  }

  if (parsed.values.help) {
    printStateHelp(ctx.stdout);
    return 0;
  }

  const projectId = parsed.values.project
    ? resolveCliProjectId(ctx, parsed.values.project)
    : undefined;
  const kind = parseStateKindFlag(parsed.values.kind);
  const states = listStates(ctx.db.db, {
    ...(projectId !== undefined ? { projectId } : {}),
    ...(kind !== undefined ? { kind } : {}),
  });

  if (parsed.values.json) {
    ctx.stdout.write(`${JSON.stringify({ projectId: projectId ?? null, states })}\n`);
    return 0;
  }

  for (const s of states) {
    const scope = s.projectId === null ? "global" : `project:${s.projectId}`;
    ctx.stdout.write(`${s.name.padEnd(18)} kind=${s.kind.padEnd(7)} scope=${scope}\n`);
  }
  return 0;
}

export const proposalCliCommand: HoshinCliCommand = {
  name: "proposal",
  summary: "Capture, list, search, and triage pre-ticket proposals",
  usage: "hoshin proposal <create|list|get|update|search|promote|park|reject> [options]",
  run(args, ctx) {
    const [subcommand, ...rest] = args;
    if (!subcommand || subcommand === "help" || subcommand === "--help" || subcommand === "-h") {
      printProposalHelp(ctx.stdout);
      return 0;
    }

    switch (subcommand) {
      case "create":
        return runProposalCreate(rest, ctx);
      case "list":
        return runProposalList(rest, ctx);
      case "get":
        return runProposalGet(rest, ctx);
      case "update":
        return runProposalUpdate(rest, ctx);
      case "search":
        return runProposalSearch(rest, ctx);
      case "promote":
        return runProposalTransition("promoted", rest, ctx);
      case "park":
        return runProposalTransition("parked", rest, ctx);
      case "reject":
        return runProposalTransition("rejected", rest, ctx);
      default:
        throw new HoshinError(
          "UNKNOWN_SUBCOMMAND",
          `Unknown proposal subcommand "${subcommand}".`,
          "Run 'hoshin proposal --help' to see valid subcommands.",
        );
    }
  },
};

export const stateCliCommand: HoshinCliCommand = {
  name: "state",
  summary: "Create or list workflow states",
  usage: "hoshin state <create|list> [options]",
  run(args, ctx) {
    const [subcommand, ...rest] = args;
    if (!subcommand || subcommand === "help" || subcommand === "--help" || subcommand === "-h") {
      printStateHelp(ctx.stdout);
      return 0;
    }

    if (subcommand === "create") {
      return runStateCreate(rest, ctx);
    }
    if (subcommand === "list") {
      return runStateList(rest, ctx);
    }

    throw new HoshinError(
      "UNKNOWN_SUBCOMMAND",
      `Unknown state subcommand "${subcommand}".`,
      "Use 'hoshin state create' or 'hoshin state list'.",
    );
  },
};
