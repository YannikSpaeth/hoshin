import { z } from "zod";
import { HoshinError, STATE_KINDS } from "../../core/index.ts";
import { defineTool, type HoshinToolContext } from "../types.ts";
import {
  createExplicitState,
  createProposal,
  getProposalById,
  listProposals,
  PROPOSAL_SEARCH_FIELDS,
  searchProposals,
  updateProposal,
} from "./store.ts";

const stateKindSchema = z.enum(STATE_KINDS);
const searchFieldSchema = z.enum(PROPOSAL_SEARCH_FIELDS);
const payloadSchema = z.record(z.string(), z.unknown());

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

export const stateCreateTool = defineTool({
  name: "state_create",
  description:
    "Create a custom workflow state. Requires explicit name, kind, and scope ('global' or a projectId/slug) with no defaults.",
  inputSchema: {
    name: z
      .string()
      .trim()
      .min(1)
      .describe("State name (lowercase identifier, e.g. 'waiting_on_design')."),
    kind: stateKindSchema.describe(
      "Lifecycle bucket: 'open' (shown in active list), 'parked' (hidden with count), or 'closed' (finished).",
    ),
    scope: z
      .string()
      .trim()
      .min(1)
      .describe(
        "Required scope: pass 'global' for all projects, or a projectId/slug for one project only.",
      ),
    sortOrder: z.number().int().optional().describe("Optional display sort order (default: 0)."),
  },
  mutates: true,
  handler: (input, ctx) => {
    const isGlobal = input.scope.toLowerCase() === "global";
    const projectId = isGlobal ? null : resolveTargetProjectId(ctx, input.scope);

    const state = createExplicitState(ctx.db, {
      name: input.name,
      kind: input.kind,
      projectId,
      ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
    });

    return {
      projectId: state.projectId,
      scope: state.projectId === null ? "global" : "project",
      state,
    };
  },
});

export const proposalCreateTool = defineTool({
  name: "proposal_create",
  description:
    "Create a new pre-ticket proposal in a project. Automatically links the active session when available.",
  inputSchema: {
    projectId: z
      .string()
      .trim()
      .min(1)
      .describe("Target project ID or slug (call project_resolve first)."),
    title: z.string().trim().min(1).describe("Short proposal title."),
    summary: z.string().trim().min(1).describe("Concise summary of the idea, bug, or request."),
    state: z
      .string()
      .trim()
      .min(1)
      .describe("Initial state name (e.g. 'raw', 'needs_info', 'ready')."),
    tags: z
      .array(z.string().trim().min(1))
      .optional()
      .describe("Optional tag names (missing tags are auto-created for this project)."),
    reason: z
      .string()
      .optional()
      .describe("Optional rationale (required when creating directly in 'rejected')."),
    externalRef: z
      .string()
      .optional()
      .describe("Optional external ticket reference such as 'gh#42' (required for 'promoted')."),
    payload: payloadSchema
      .optional()
      .describe("Optional free-form JSON object for structured agent notes."),
  },
  mutates: true,
  handler: (input, ctx) => {
    const projectId = resolveTargetProjectId(ctx, input.projectId);
    const proposal = createProposal(ctx.db, {
      projectId,
      title: input.title,
      summary: input.summary,
      state: input.state,
      ...(input.tags !== undefined ? { tags: input.tags } : {}),
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
      ...(input.externalRef !== undefined ? { externalRef: input.externalRef } : {}),
      ...(input.payload !== undefined ? { payload: input.payload } : {}),
      session: ctx.session,
    });

    return {
      projectId,
      proposal,
    };
  },
});

export const proposalListTool = defineTool({
  name: "proposal_list",
  description:
    "List proposals for a project. Defaults to active (open) items plus a compact count footer; supports combinable filters.",
  inputSchema: {
    projectId: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Project ID or slug (defaults to active workspace project)."),
    state: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Filter by exact state name (e.g. 'ready', 'parked')."),
    stateKind: stateKindSchema
      .optional()
      .describe("Filter by state kind ('open', 'parked', 'closed')."),
    includeAll: z
      .boolean()
      .optional()
      .describe("Return proposals across open, parked, and closed states."),
    tags: z
      .array(z.string().trim().min(1))
      .optional()
      .describe("Match proposals that have all specified tags."),
    externalRef: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Filter by exact external ticket reference."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(200)
      .optional()
      .describe("Max proposals to return (default: 50)."),
  },
  annotations: {
    readOnlyHint: true,
    idempotentHint: true,
  },
  handler: (input, ctx) => {
    const projectId = resolveTargetProjectId(ctx, input.projectId);
    const result = listProposals(ctx.db, {
      projectId,
      ...(input.state !== undefined ? { state: input.state } : {}),
      ...(input.stateKind !== undefined ? { stateKind: input.stateKind } : {}),
      ...(input.includeAll !== undefined ? { includeAll: input.includeAll } : {}),
      ...(input.tags !== undefined ? { tags: input.tags } : {}),
      ...(input.externalRef !== undefined ? { externalRef: input.externalRef } : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
    });

    return {
      projectId: result.projectId,
      proposals: result.proposals,
      counts: result.counts,
    };
  },
});

export const proposalGetTool = defineTool({
  name: "proposal_get",
  description: "Fetch full proposal details including flexible JSON payload, tags, and linked sessions.",
  inputSchema: {
    id: z.string().trim().min(1).describe("Proposal UUID."),
  },
  annotations: {
    readOnlyHint: true,
    idempotentHint: true,
  },
  handler: (input, ctx) => {
    const proposal = getProposalById(ctx.db, input.id);
    if (!proposal) {
      throw new HoshinError(
        "PROPOSAL_NOT_FOUND",
        `Proposal "${input.id}" was not found.`,
        "Call proposal_list or proposal_search to find a valid proposal id.",
      );
    }

    return {
      projectId: proposal.projectId,
      proposal,
    };
  },
});

export const proposalUpdateTool = defineTool({
  name: "proposal_update",
  description:
    "Update any proposal fields, tags, state (promote/park/reject), or JSON payload. Automatically links the active session.",
  inputSchema: {
    id: z.string().trim().min(1).describe("Proposal UUID."),
    title: z.string().trim().min(1).optional().describe("Updated proposal title."),
    summary: z.string().trim().min(1).optional().describe("Updated proposal summary."),
    state: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe(
        "Target state name ('promoted' requires externalRef; 'rejected' requires reason).",
      ),
    tags: z
      .array(z.string().trim().min(1))
      .optional()
      .describe("Replace the full tag list (cannot combine with addTags/removeTags)."),
    addTags: z
      .array(z.string().trim().min(1))
      .optional()
      .describe("Add tags without removing existing ones (missing tags are auto-created)."),
    removeTags: z
      .array(z.string().trim().min(1))
      .optional()
      .describe("Remove specific tags from the proposal."),
    reason: z
      .string()
      .nullable()
      .optional()
      .describe("Updated rationale (pass null to clear)."),
    externalRef: z
      .string()
      .nullable()
      .optional()
      .describe("Updated external ticket reference such as 'gh#42' (pass null to clear)."),
    payload: payloadSchema
      .optional()
      .describe(
        "JSON notes object. Merges top-level keys by default (set a key to null to delete it).",
      ),
    replacePayload: z
      .boolean()
      .optional()
      .describe(
        "WARNING: When true, replaces the entire payload object; any existing keys omitted from payload will be permanently wiped.",
      ),
  },
  mutates: true,
  handler: (input, ctx) => {
    const proposal = updateProposal(ctx.db, {
      id: input.id,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.summary !== undefined ? { summary: input.summary } : {}),
      ...(input.state !== undefined ? { state: input.state } : {}),
      ...(input.tags !== undefined ? { tags: input.tags } : {}),
      ...(input.addTags !== undefined ? { addTags: input.addTags } : {}),
      ...(input.removeTags !== undefined ? { removeTags: input.removeTags } : {}),
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
      ...(input.externalRef !== undefined ? { externalRef: input.externalRef } : {}),
      ...(input.payload !== undefined ? { payload: input.payload } : {}),
      ...(input.replacePayload !== undefined ? { replacePayload: input.replacePayload } : {}),
      session: ctx.session,
    });

    return {
      projectId: proposal.projectId,
      proposal,
    };
  },
});

export const proposalSearchTool = defineTool({
  name: "proposal_search",
  description:
    "Search proposals across all states (open, parked, closed) with combinable text, field, state, tag, and externalRef filters.",
  inputSchema: {
    query: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Case-insensitive text query (omit to filter purely by state/tags/externalRef)."),
    fields: z
      .array(searchFieldSchema)
      .optional()
      .describe(
        "Restrict text query to specific fields: title, summary, reason, external_ref, payload, tags (default: all).",
      ),
    projectId: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Project ID or slug (defaults to active workspace project)."),
    state: z.string().trim().min(1).optional().describe("Filter by exact state name."),
    stateKind: stateKindSchema
      .optional()
      .describe("Filter by state kind ('open', 'parked', 'closed')."),
    tags: z
      .array(z.string().trim().min(1))
      .optional()
      .describe("Match proposals that have all specified tags."),
    externalRef: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Filter by exact external ticket reference."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(200)
      .optional()
      .describe("Max results to return (default: 20)."),
  },
  annotations: {
    readOnlyHint: true,
    idempotentHint: true,
  },
  handler: (input, ctx) => {
    const projectId = resolveTargetProjectId(ctx, input.projectId);
    const result = searchProposals(ctx.db, {
      projectId,
      ...(input.query !== undefined ? { query: input.query } : {}),
      ...(input.fields !== undefined ? { fields: input.fields } : {}),
      ...(input.state !== undefined ? { state: input.state } : {}),
      ...(input.stateKind !== undefined ? { stateKind: input.stateKind } : {}),
      ...(input.tags !== undefined ? { tags: input.tags } : {}),
      ...(input.externalRef !== undefined ? { externalRef: input.externalRef } : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
    });

    return {
      projectId: result.projectId,
      proposals: result.proposals,
      totalMatched: result.totalMatched,
      counts: result.counts,
    };
  },
});

export const PROPOSAL_TOOLS = [
  stateCreateTool,
  proposalCreateTool,
  proposalListTool,
  proposalGetTool,
  proposalUpdateTool,
  proposalSearchTool,
];
