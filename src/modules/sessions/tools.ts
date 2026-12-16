import { z } from "zod";
import { HoshinError, sessionPointerSchema } from "../../core/index.ts";
import { defineTool, type HoshinToolContext } from "../types.ts";
import {
  listSessions,
  registerSession,
  SESSION_SORT_DIRECTIONS,
  SESSION_SORT_FIELDS,
  SESSION_STATUSES,
  updateSession,
} from "./store.ts";

const sessionStatusSchema = z.enum(SESSION_STATUSES);
const updateStatusSchema = z.enum([...SESSION_STATUSES, "unchanged"]);
const sortFieldSchema = z.enum(SESSION_SORT_FIELDS);
const sortDirectionSchema = z.enum(SESSION_SORT_DIRECTIONS);
const payloadSchema = z.record(z.string(), z.unknown());
const sessionTargetSchema = z.union([z.enum(["current", "none"]), sessionPointerSchema]);

function resolveTargetProjectId(
  ctx: HoshinToolContext,
  explicitProject?: string,
): string {
  const resolved = ctx.resolveProject({
    ...(explicitProject !== undefined ? { project: explicitProject } : {}),
    autoCreate: false,
  });

  if (!resolved) {
    throw new HoshinError(
      "PROJECT_NOT_FOUND",
      explicitProject
        ? `Project "${explicitProject}" was not found.`
        : "No registered project matches the current working directory.",
      "Call project_resolve or project_list to get a valid projectId.",
    );
  }

  return resolved.project.id;
}

function parseExplicitNullable(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.toLowerCase() === "none") {
    return null;
  }
  return trimmed;
}

function parseOptionalUpdateNullable(value: string | undefined): string | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.toLowerCase() === "unchanged") {
    return undefined;
  }
  return parseExplicitNullable(trimmed);
}

export const sessionRegisterTool = defineTool({
  name: "session_register",
  description:
    "Register a role session in a project with atomic PL numbering, lineage, and metadata. All core fields are required explicitly (pass 'current', 'none', 'auto', or {} when not applicable).",
  inputSchema: {
    projectId: z
      .string()
      .trim()
      .min(1)
      .describe("Target project ID or slug (call project_resolve first)."),
    role: z
      .string()
      .trim()
      .min(1)
      .describe("Lowercase role name (e.g. 'project-lead', 'feature-lead', 'reviewer')."),
    label: z
      .string()
      .trim()
      .min(1)
      .describe(
        "Short display label (e.g. 'FL #20'), or 'auto' for automatic 'PL #N' / 'FL #<ref>' naming.",
      ),
    sessionTarget: sessionTargetSchema.describe(
      "Which session pointer to bind: 'current' (caller's active session), 'none' (no pointer), or { harness, session_id } (for registering another session).",
    ),
    parentSessionId: z
      .string()
      .trim()
      .min(1)
      .describe(
        "Spawning parent Hoshin session ID or raw harness session ID, or 'none' if top-level.",
      ),
    externalRef: z
      .string()
      .trim()
      .min(1)
      .describe("External ticket reference such as 'gh#20', or 'none' if not tied to a ticket."),
    summary: z
      .string()
      .trim()
      .min(1)
      .describe("Concise 1-line summary of the session's focus, or 'none' if not known yet."),
    payload: payloadSchema.describe(
      "Free-form JSON object for structured agent notes (pass {} when none).",
    ),
  },
  mutates: true,
  handler: (input, ctx) => {
    const projectId = resolveTargetProjectId(ctx, input.projectId);
    const resolvedPointer =
      input.sessionTarget === "current"
        ? ctx.session
        : input.sessionTarget === "none"
          ? null
          : input.sessionTarget;

    const result = registerSession(ctx.db, {
      projectId,
      role: input.role,
      label: input.label,
      parentSessionId: parseExplicitNullable(input.parentSessionId),
      externalRef: parseExplicitNullable(input.externalRef),
      summary: parseExplicitNullable(input.summary),
      payload: input.payload,
      session: resolvedPointer,
    });

    return {
      projectId: result.projectId,
      alreadyRegistered: result.alreadyRegistered,
      ...(result.reason ? { reason: result.reason } : {}),
      session: result.session,
    };
  },
});

export const sessionListTool = defineTool({
  name: "session_list",
  description:
    "List registered sessions for a project (newest first, all statuses by default) with combinable filters, text search, and sorting.",
  inputSchema: {
    projectId: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Project ID or slug (defaults to active workspace project)."),
    role: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Filter by exact lowercase role name (e.g. 'project-lead', 'feature-lead')."),
    status: sessionStatusSchema
      .optional()
      .describe("Filter by session status: 'active' or 'closed'."),
    externalRef: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Filter by exact external ticket reference (e.g. 'gh#20')."),
    parentSessionId: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Filter by spawning parent session ID (Hoshin UUID or harness session_id)."),
    harness: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Filter by harness name (e.g. 'opencode', 'codex')."),
    query: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Case-insensitive text search across label, summary, externalRef, role, sessionId, and payload."),
    sortBy: sortFieldSchema
      .optional()
      .describe(
        "Sort field: 'updated_at' (default), 'created_at', 'label', 'role', 'status', or 'sequence_number'.",
      ),
    sortDir: sortDirectionSchema
      .optional()
      .describe("Sort direction: 'desc' (default) or 'asc'."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(200)
      .optional()
      .describe("Maximum number of sessions to return (default: 20, max: 200)."),
  },
  annotations: { readOnlyHint: true },
  handler: (input, ctx) => {
    const projectId = resolveTargetProjectId(ctx, input.projectId);
    const result = listSessions(ctx.db, {
      projectId,
      ...(input.role !== undefined ? { role: input.role } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.externalRef !== undefined ? { externalRef: input.externalRef } : {}),
      ...(input.parentSessionId !== undefined ? { parentSessionId: input.parentSessionId } : {}),
      ...(input.harness !== undefined ? { harness: input.harness } : {}),
      ...(input.query !== undefined ? { query: input.query } : {}),
      ...(input.sortBy !== undefined ? { sortBy: input.sortBy } : {}),
      ...(input.sortDir !== undefined ? { sortDir: input.sortDir } : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
    });

    return {
      projectId: result.projectId,
      sessions: result.sessions,
      totalMatched: result.totalMatched,
      counts: result.counts,
    };
  },
});

export const sessionUpdateTool = defineTool({
  name: "session_update",
  description:
    "Update a registered session's status, summary, label, lineage, externalRef, or payload. Requires explicit id (or 'current'), status, and summary choices.",
  inputSchema: {
    id: z
      .string()
      .trim()
      .min(1)
      .describe(
        "Target Hoshin session UUID, harness session_id, or explicit 'current' to target the caller's own session.",
      ),
    projectId: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Optional project ID or slug to disambiguate 'current' or harness session IDs."),
    status: updateStatusSchema.describe(
      "Explicit status update: 'active', 'closed', or 'unchanged'.",
    ),
    summary: z
      .string()
      .trim()
      .min(1)
      .describe("Updated 1-line summary, 'none' to clear, or 'unchanged' to keep existing."),
    label: z.string().trim().min(1).optional().describe("Optional updated display label."),
    externalRef: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Optional updated external ticket reference, or 'none' to clear."),
    parentSessionId: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Optional updated parent session ID, or 'none' to clear."),
    payload: payloadSchema
      .optional()
      .describe("Optional JSON object merged into payload by default (set replacePayload=true to replace)."),
    replacePayload: z
      .boolean()
      .optional()
      .describe("When true, replace the entire payload instead of shallow-merging."),
  },
  mutates: true,
  handler: (input, ctx) => {
    const resolvedProjectId =
      input.projectId !== undefined
        ? resolveTargetProjectId(ctx, input.projectId)
        : input.id.trim().toLowerCase() === "current"
          ? ctx.resolveProject({ autoCreate: false })?.project.id
          : undefined;

    const statusUpdate = input.status === "unchanged" ? undefined : input.status;
    const summaryUpdate = parseOptionalUpdateNullable(input.summary);
    const labelUpdate =
      input.label !== undefined && input.label.trim().toLowerCase() !== "unchanged"
        ? input.label
        : undefined;
    const externalRefUpdate = parseOptionalUpdateNullable(input.externalRef);
    const parentUpdate = parseOptionalUpdateNullable(input.parentSessionId);

    const result = updateSession(ctx.db, {
      id: input.id,
      ...(resolvedProjectId !== undefined ? { projectId: resolvedProjectId } : {}),
      ...(statusUpdate !== undefined ? { status: statusUpdate } : {}),
      ...(summaryUpdate !== undefined ? { summary: summaryUpdate } : {}),
      ...(labelUpdate !== undefined ? { label: labelUpdate } : {}),
      ...(externalRefUpdate !== undefined ? { externalRef: externalRefUpdate } : {}),
      ...(parentUpdate !== undefined ? { parentSessionId: parentUpdate } : {}),
      ...(input.payload !== undefined ? { payload: input.payload } : {}),
      ...(input.replacePayload !== undefined ? { replacePayload: input.replacePayload } : {}),
      session: ctx.session,
    });

    return {
      projectId: result.projectId,
      session: result.session,
    };
  },
});

export const SESSION_TOOLS = [
  sessionRegisterTool,
  sessionListTool,
  sessionUpdateTool,
] as const;
