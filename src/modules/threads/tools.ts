import { z } from "zod";
import { HoshinError, sessionPointerSchema, type SessionPointer } from "../../core/index.ts";
import { defineTool, type HoshinToolContext } from "../types.ts";
import {
  createThread,
  getThread,
  listThreads,
  QUESTION_SORT_FIELDS,
  QUESTION_STATUS_FILTERS,
  QUESTION_STATUSES,
  SORT_DIRECTIONS,
  THREAD_LIST_STATUS_FILTERS,
  THREAD_SORT_FIELDS,
  THREAD_STATUSES,
  updateThread,
  upsertQuestion,
} from "./store.ts";

const threadStatusSchema = z.enum(THREAD_STATUSES);
const threadUpdateStatusSchema = z.enum([...THREAD_STATUSES, "unchanged"]);
const threadListStatusSchema = z.enum(THREAD_LIST_STATUS_FILTERS);
const threadSortFieldSchema = z.enum(THREAD_SORT_FIELDS);
const questionStatusSchema = z.enum([...QUESTION_STATUSES, "unchanged"]);
const questionStatusFilterSchema = z.enum(QUESTION_STATUS_FILTERS);
const questionSortFieldSchema = z.enum(QUESTION_SORT_FIELDS);
const sortDirectionSchema = z.enum(SORT_DIRECTIONS);
const payloadSchema = z.record(z.string(), z.unknown());
const payloadOrUnchangedSchema = z.union([payloadSchema, z.literal("unchanged")]);
const createSessionTargetSchema = z.union([z.enum(["current", "none"]), sessionPointerSchema]);
const updateSessionTargetSchema = z.union([
  z.enum(["current", "none", "unchanged"]),
  sessionPointerSchema,
]);

function resolveTargetProjectId(ctx: HoshinToolContext, explicitProject?: string): string {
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

function parseCreateNullable(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.toLowerCase() === "none" ? null : trimmed;
}

function parseUpdateNullable(value: string): string | null | undefined {
  const trimmed = value.trim();
  if (trimmed.toLowerCase() === "unchanged") {
    return undefined;
  }
  return trimmed.toLowerCase() === "none" ? null : trimmed;
}

function parseUpdateRequired(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed.toLowerCase() === "unchanged" ? undefined : trimmed;
}

function resolveCreateSessionTarget(
  target: "current" | "none" | SessionPointer,
  ctx: HoshinToolContext,
): SessionPointer | null {
  if (target === "current") {
    if (!ctx.session) {
      throw new HoshinError(
        "SESSION_UNAVAILABLE",
        "No active caller session was provided for sessionTarget: 'current'.",
        "Pass 'none', pass an explicit { harness, session_id }, or provide the fallback session parameter.",
      );
    }
    return ctx.session;
  }
  if (target === "none") {
    return null;
  }
  return target;
}

function resolveUpdateSessionTarget(
  target: "current" | "none" | "unchanged" | SessionPointer,
  ctx: HoshinToolContext,
): SessionPointer | null | undefined {
  if (target === "unchanged") {
    return undefined;
  }
  return resolveCreateSessionTarget(target, ctx);
}

export const threadCreateTool = defineTool({
  name: "thread_create",
  description:
    "Create a scratchpad thread in a project. All core fields are required explicitly (pass 'none', 'current', or {} when not applicable).",
  inputSchema: {
    projectId: z
      .string()
      .trim()
      .min(1)
      .describe("Target project ID or slug (call project_resolve first)."),
    title: z.string().trim().min(1).describe("Short thread title."),
    summary: z
      .string()
      .trim()
      .min(1)
      .describe("Concise summary of context and settled decisions, or 'none' if not known yet."),
    status: threadStatusSchema.describe("Initial thread status: open, active, parked, or closed."),
    externalRef: z
      .string()
      .trim()
      .min(1)
      .describe("External issue reference such as 'gh#23', or 'none' if not linked yet."),
    sessionTarget: createSessionTargetSchema.describe(
      "Session pointer to bind: 'current' (caller session), 'none', or { harness, session_id }.",
    ),
    payload: payloadSchema.describe("Free-form JSON object for structured notes (pass {} when none)."),
  },
  mutates: true,
  handler: (input, ctx) => {
    const projectId = resolveTargetProjectId(ctx, input.projectId);
    const thread = createThread(ctx.db, {
      projectId,
      title: input.title,
      summary: parseCreateNullable(input.summary),
      status: input.status,
      externalRef: parseCreateNullable(input.externalRef),
      session: resolveCreateSessionTarget(input.sessionTarget, ctx),
      payload: input.payload,
    });

    return {
      projectId,
      thread,
    };
  },
});

export const threadListTool = defineTool({
  name: "thread_list",
  description:
    "List project threads (non-closed by default with status counts) with optional status, externalRef, text search, time range, and sorting.",
  inputSchema: {
    projectId: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Project ID or slug (defaults to active workspace project)."),
    status: threadListStatusSchema
      .optional()
      .describe("Filter: 'non_closed' (default), 'all', 'open', 'active', 'parked', or 'closed'."),
    externalRef: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Exact external issue reference filter (e.g. 'gh#23')."),
    query: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Case-insensitive text search across title, summary, and externalRef."),
    since: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Inclusive ISO-8601 lower bound on updated_at."),
    until: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Inclusive ISO-8601 upper bound on updated_at."),
    sortBy: threadSortFieldSchema
      .optional()
      .describe("Sort field: 'updated_at' (default) or 'created_at'."),
    sortDirection: sortDirectionSchema
      .optional()
      .describe("Sort direction: 'desc' (default) or 'asc'."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(200)
      .optional()
      .describe("Maximum number of threads to return (1-200, default: 50)."),
  },
  annotations: {
    readOnlyHint: true,
    idempotentHint: true,
  },
  handler: (input, ctx) => {
    const projectId = resolveTargetProjectId(ctx, input.projectId);
    const result = listThreads(ctx.db, {
      projectId,
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.externalRef !== undefined ? { externalRef: input.externalRef } : {}),
      ...(input.query !== undefined ? { query: input.query } : {}),
      ...(input.since !== undefined ? { since: input.since } : {}),
      ...(input.until !== undefined ? { until: input.until } : {}),
      ...(input.sortBy !== undefined ? { sortBy: input.sortBy } : {}),
      ...(input.sortDirection !== undefined ? { sortDirection: input.sortDirection } : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
    });

    return {
      projectId: result.projectId,
      threads: result.threads,
      counts: result.counts,
    };
  },
});

export const threadGetTool = defineTool({
  name: "thread_get",
  description:
    "Get a thread with its open questions by default, plus optional question filters, search, time range, sorting, and status counts.",
  inputSchema: {
    id: z.string().trim().min(1).describe("Thread UUID."),
    projectId: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Optional project ID or slug to verify ownership."),
    questionStatus: questionStatusFilterSchema
      .optional()
      .describe("Question status filter: 'open' (default), 'answered', 'parked', 'synced', or 'all'."),
    questionRole: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Filter questions by lowercase role name (e.g. 'pl', 'fl')."),
    questionParentId: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Filter questions by parent question UUID, or 'root' for top-level questions only."),
    questionQuery: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Case-insensitive text search across question and answer."),
    questionSince: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Inclusive ISO-8601 lower bound on question updated_at."),
    questionUntil: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Inclusive ISO-8601 upper bound on question updated_at."),
    questionSortBy: questionSortFieldSchema
      .optional()
      .describe("Question sort field: 'created_at' (default) or 'updated_at'."),
    questionSortDirection: sortDirectionSchema
      .optional()
      .describe("Question sort direction: 'asc' (default) or 'desc'."),
  },
  annotations: {
    readOnlyHint: true,
    idempotentHint: true,
  },
  handler: (input, ctx) => {
    const projectId =
      input.projectId !== undefined ? resolveTargetProjectId(ctx, input.projectId) : undefined;
    const result = getThread(ctx.db, {
      id: input.id,
      ...(projectId !== undefined ? { projectId } : {}),
      ...(input.questionStatus !== undefined ? { questionStatus: input.questionStatus } : {}),
      ...(input.questionRole !== undefined ? { questionRole: input.questionRole } : {}),
      ...(input.questionParentId !== undefined ? { questionParentId: input.questionParentId } : {}),
      ...(input.questionQuery !== undefined ? { questionQuery: input.questionQuery } : {}),
      ...(input.questionSince !== undefined ? { questionSince: input.questionSince } : {}),
      ...(input.questionUntil !== undefined ? { questionUntil: input.questionUntil } : {}),
      ...(input.questionSortBy !== undefined ? { questionSortBy: input.questionSortBy } : {}),
      ...(input.questionSortDirection !== undefined
        ? { questionSortDirection: input.questionSortDirection }
        : {}),
    });

    return {
      projectId: result.projectId,
      thread: result.thread,
      questions: result.questions,
      questionCounts: result.questionCounts,
    };
  },
});

export const threadUpdateTool = defineTool({
  name: "thread_update",
  description:
    "Update a thread's title, summary, status, externalRef, session pointer, or payload. Pass 'unchanged' for fields not being modified.",
  inputSchema: {
    id: z.string().trim().min(1).describe("Thread UUID."),
    title: z.string().trim().min(1).describe("Updated title, or 'unchanged'."),
    summary: z.string().trim().min(1).describe("Updated summary, 'none' to clear, or 'unchanged'."),
    status: threadUpdateStatusSchema.describe(
      "Updated status ('open', 'active', 'parked', 'closed'), or 'unchanged'.",
    ),
    externalRef: z
      .string()
      .trim()
      .min(1)
      .describe("Updated external ref (e.g. 'gh#23'), 'none' to clear, or 'unchanged'."),
    sessionTarget: updateSessionTargetSchema.describe(
      "Session pointer update: 'current', 'none' to clear, 'unchanged', or { harness, session_id }.",
    ),
    payload: payloadOrUnchangedSchema.describe(
      "Replacement JSON object for payload, or 'unchanged'.",
    ),
  },
  mutates: true,
  handler: (input, ctx) => {
    const title = parseUpdateRequired(input.title);
    const summary = parseUpdateNullable(input.summary);
    const status = input.status === "unchanged" ? undefined : input.status;
    const externalRef = parseUpdateNullable(input.externalRef);
    const session = resolveUpdateSessionTarget(input.sessionTarget, ctx);
    const payload = input.payload === "unchanged" ? undefined : input.payload;

    const thread = updateThread(ctx.db, {
      id: input.id,
      ...(title !== undefined ? { title } : {}),
      ...(summary !== undefined ? { summary } : {}),
      ...(status !== undefined ? { status } : {}),
      ...(externalRef !== undefined ? { externalRef } : {}),
      ...(session !== undefined ? { session } : {}),
      ...(payload !== undefined ? { payload } : {}),
    });

    return {
      projectId: thread.projectId,
      thread,
    };
  },
});

export const questionUpsertTool = defineTool({
  name: "question_upsert",
  description:
    "Create (id: 'new') or update (id: UUID) a thread question. All core fields are required explicitly; 'unchanged' is only valid when updating.",
  inputSchema: {
    id: z
      .string()
      .trim()
      .min(1)
      .describe("Pass 'new' to create a question, or an existing question UUID to update it."),
    threadId: z.string().trim().min(1).describe("Parent thread UUID."),
    parentId: z
      .string()
      .trim()
      .min(1)
      .describe("Parent question UUID for roll-ups, 'none' for top-level, or 'unchanged' on update."),
    question: z
      .string()
      .trim()
      .min(1)
      .describe("Question text, or 'unchanged' when updating an existing question."),
    answer: z
      .string()
      .trim()
      .min(1)
      .describe("Answer text, 'none' if unanswered/clearing, or 'unchanged' on update."),
    status: questionStatusSchema.describe(
      "Question status: 'open', 'answered', 'parked', 'synced', or 'unchanged' on update.",
    ),
    role: z
      .string()
      .trim()
      .min(1)
      .describe("Lowercase role that owns the question (e.g. 'pl', 'fl'), or 'unchanged' on update."),
    payload: payloadOrUnchangedSchema.describe(
      "Free-form JSON object (pass {} when none), or 'unchanged' on update.",
    ),
  },
  mutates: true,
  handler: (input, ctx) => {
    const isNew = input.id.trim().toLowerCase() === "new";

    if (isNew) {
      const forbidden: string[] = [];
      if (input.parentId.trim().toLowerCase() === "unchanged") forbidden.push("parentId");
      if (input.question.trim().toLowerCase() === "unchanged") forbidden.push("question");
      if (input.answer.trim().toLowerCase() === "unchanged") forbidden.push("answer");
      if (input.status === "unchanged") forbidden.push("status");
      if (input.role.trim().toLowerCase() === "unchanged") forbidden.push("role");
      if (input.payload === "unchanged") forbidden.push("payload");

      if (forbidden.length > 0) {
        throw new HoshinError(
          "INVALID_ARGUMENT",
          `'unchanged' is only valid when updating an existing question (received for: ${forbidden.join(", ")}).`,
          "Pass explicit values ('none', '{}', or actual text) when creating a new question with id: 'new'.",
        );
      }

      const result = upsertQuestion(ctx.db, {
        id: null,
        threadId: input.threadId,
        parentId: parseCreateNullable(input.parentId),
        question: input.question,
        answer: parseCreateNullable(input.answer),
        status: input.status as Exclude<typeof input.status, "unchanged">,
        role: input.role,
        payload: input.payload as Record<string, unknown>,
      });

      return {
        projectId: result.projectId,
        created: result.created,
        question: result.question,
      };
    }

    const parentId = parseUpdateNullable(input.parentId);
    const question = parseUpdateRequired(input.question);
    const answer = parseUpdateNullable(input.answer);
    const status = input.status === "unchanged" ? undefined : input.status;
    const role = parseUpdateRequired(input.role);
    const payload = input.payload === "unchanged" ? undefined : input.payload;

    const result = upsertQuestion(ctx.db, {
      id: input.id,
      threadId: input.threadId,
      ...(parentId !== undefined ? { parentId } : {}),
      ...(question !== undefined ? { question } : {}),
      ...(answer !== undefined ? { answer } : {}),
      ...(status !== undefined ? { status } : {}),
      ...(role !== undefined ? { role } : {}),
      ...(payload !== undefined ? { payload } : {}),
    });

    return {
      projectId: result.projectId,
      created: result.created,
      question: result.question,
    };
  },
});

export const THREAD_TOOLS = [
  threadCreateTool,
  threadListTool,
  threadGetTool,
  threadUpdateTool,
  questionUpsertTool,
] as const;
