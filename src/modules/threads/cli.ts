import { parseArgs } from "node:util";
import { HoshinError, resolveProject, type SessionPointer } from "../../core/index.ts";
import type { HoshinCliCommand, HoshinCliContext } from "../types.ts";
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
  type JsonObject,
  type QuestionSortField,
  type QuestionStatus,
  type QuestionStatusFilter,
  type SortDirection,
  type ThreadListStatusFilter,
  type ThreadSortField,
  type ThreadStatus,
} from "./store.ts";

function requireFlag(value: string | undefined, flag: string, helpCommand: string): string {
  const trimmed = value?.trim();
  if (!trimmed) {
    throw new HoshinError(
      "MISSING_ARGUMENT",
      `Required option '${flag}' is missing.`,
      `Run '${helpCommand}' to see required options.`,
    );
  }
  return trimmed;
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

function parseJsonObjectFlag(raw: string, allowUnchanged: boolean): JsonObject | undefined {
  const trimmed = raw.trim();
  if (allowUnchanged && trimmed.toLowerCase() === "unchanged") {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    throw new HoshinError(
      "INVALID_PAYLOAD",
      `Invalid JSON for --payload: ${msg}`,
      "Pass a valid JSON object such as '{}'.",
    );
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new HoshinError(
      "INVALID_PAYLOAD",
      "--payload must be a JSON object.",
      "Pass a JSON object such as '{}' or '{\"key\":\"value\"}'.",
    );
  }
  return parsed as JsonObject;
}

function parseSessionTargetFlag(
  raw: string,
  allowUnchanged: boolean,
): SessionPointer | null | undefined {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (allowUnchanged && lower === "unchanged") {
    return undefined;
  }
  if (lower === "none") {
    return null;
  }
  const sep = trimmed.indexOf(":");
  const harness = sep > 0 ? trimmed.slice(0, sep).trim() : "";
  const sessionId = sep > 0 ? trimmed.slice(sep + 1).trim() : "";
  if (!harness || !sessionId) {
    throw new HoshinError(
      "INVALID_SESSION_TARGET",
      `Invalid --session-target "${raw}".`,
      allowUnchanged
        ? "Pass 'none', 'unchanged', or '<harness>:<session_id>' (e.g. 'opencode:ses_123')."
        : "Pass 'none' or '<harness>:<session_id>' (e.g. 'opencode:ses_123').",
    );
  }
  return {
    harness,
    session_id: sessionId,
  };
}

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
        : "No registered project matches the current working directory.",
      "Run 'hoshin project init' or pass '--project <id|slug>'.",
    );
  }

  return resolved.project.id;
}

function printThreadHelp(stdout: NodeJS.WritableStream): void {
  stdout.write(
    [
      "Usage: hoshin thread <command> [options]",
      "",
      "Commands:",
      "  create        Create a new thread (all core flags required explicitly)",
      "  list          List threads (non-closed by default) with filters and counts",
      "  get <id>      Get a thread and its questions (open by default)",
      "  update <id>   Update a thread (pass 'unchanged' for unmodified fields)",
      "",
      "Options for create (required):",
      "  --project <id|slug>           Target project ID or slug",
      "  --title <text>                Thread title",
      "  --summary <text|none>         Summary or 'none'",
      "  --status <status>             open | active | parked | closed",
      "  --external-ref <ref|none>     External issue ref or 'none'",
      "  --session-target <target>     'none' or '<harness>:<session_id>'",
      "  --payload <json>              JSON object (e.g. '{}')",
      "  --json                        Output compact JSON",
      "",
      "Options for list:",
      "  --project <id|slug>           Project ID or slug (defaults to cwd project)",
      "  --status <filter>             non_closed (default) | all | open | active | parked | closed",
      "  --external-ref <ref>          Exact external ref filter",
      "  --query <text>                Search title, summary, and externalRef",
      "  --since <iso>                 Lower bound on updated_at",
      "  --until <iso>                 Upper bound on updated_at",
      "  --sort-by <field>             updated_at (default) | created_at",
      "  --sort-dir <dir>              desc (default) | asc",
      "  --limit <n>                   Max rows (1-200, default: 50)",
      "  --json                        Output compact JSON",
      "",
      "Options for get <id>:",
      "  --project <id|slug>           Optional project ownership check",
      "  --question-status <filter>    open (default) | answered | parked | synced | all",
      "  --question-role <role>        Filter questions by role",
      "  --question-parent-id <id>     Filter by parent question UUID or 'root'",
      "  --question-query <text>       Search question and answer text",
      "  --question-since <iso>        Lower bound on question updated_at",
      "  --question-until <iso>        Upper bound on question updated_at",
      "  --question-sort-by <field>    created_at (default) | updated_at",
      "  --question-sort-dir <dir>     asc (default) | desc",
      "  --json                        Output compact JSON",
      "",
      "Options for update <id> (required):",
      "  --title <text|unchanged>              New title or 'unchanged'",
      "  --summary <text|none|unchanged>       New summary, 'none', or 'unchanged'",
      "  --status <status|unchanged>           New status or 'unchanged'",
      "  --external-ref <ref|none|unchanged>   New ref, 'none', or 'unchanged'",
      "  --session-target <target>             'none', 'unchanged', or '<harness>:<session_id>'",
      "  --payload <json|unchanged>            JSON object or 'unchanged'",
      "  --json                                Output compact JSON",
      "",
    ].join("\n"),
  );
}

function printQuestionHelp(stdout: NodeJS.WritableStream): void {
  stdout.write(
    [
      "Usage: hoshin question <command> [options]",
      "",
      "Commands:",
      "  upsert        Create (--id new) or update (--id <uuid>) a thread question",
      "",
      "Options for upsert (required):",
      "  --id <new|uuid>                      'new' to create, or question UUID to update",
      "  --thread <threadId>                  Parent thread UUID",
      "  --parent <uuid|none|unchanged>       Parent question UUID, 'none', or 'unchanged'",
      "  --question <text|unchanged>          Question text or 'unchanged'",
      "  --answer <text|none|unchanged>       Answer text, 'none', or 'unchanged'",
      "  --status <status|unchanged>          open | answered | parked | synced | unchanged",
      "  --role <role|unchanged>              Lowercase role (e.g. pl, fl) or 'unchanged'",
      "  --payload <json|unchanged>           JSON object (e.g. '{}') or 'unchanged'",
      "  --json                               Output compact JSON",
      "",
    ].join("\n"),
  );
}

function runThreadCreate(args: readonly string[], ctx: HoshinCliContext): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: false,
      options: {
        project: { type: "string" },
        title: { type: "string" },
        summary: { type: "string" },
        status: { type: "string" },
        "external-ref": { type: "string" },
        "session-target": { type: "string" },
        payload: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    throw new HoshinError(
      "INVALID_ARGS",
      error instanceof Error ? error.message : String(error),
      "Run 'hoshin thread --help' to see valid options.",
    );
  }

  if (parsed.values.help) {
    printThreadHelp(ctx.stdout);
    return 0;
  }

  const helpCmd = "hoshin thread --help";
  const projectArg = requireFlag(parsed.values.project, "--project", helpCmd);
  const title = requireFlag(parsed.values.title, "--title", helpCmd);
  const summaryRaw = requireFlag(parsed.values.summary, "--summary", helpCmd);
  const statusRaw = requireFlag(parsed.values.status, "--status", helpCmd);
  const externalRefRaw = requireFlag(parsed.values["external-ref"], "--external-ref", helpCmd);
  const sessionTargetRaw = requireFlag(parsed.values["session-target"], "--session-target", helpCmd);
  const payloadRaw = requireFlag(parsed.values.payload, "--payload", helpCmd);

  if (!THREAD_STATUSES.includes(statusRaw as ThreadStatus)) {
    throw new HoshinError(
      "INVALID_STATUS",
      `Invalid thread status "${statusRaw}".`,
      `Use one of: ${THREAD_STATUSES.join(", ")}.`,
    );
  }

  const projectId = resolveCliProjectId(ctx, projectArg);
  const session = parseSessionTargetFlag(sessionTargetRaw, false) ?? null;
  const payload = parseJsonObjectFlag(payloadRaw, false)!;

  const thread = createThread(ctx.db.db, {
    projectId,
    title,
    summary: parseCreateNullable(summaryRaw),
    status: statusRaw as ThreadStatus,
    externalRef: parseCreateNullable(externalRefRaw),
    session,
    payload,
  });

  const out = { projectId, thread };
  if (parsed.values.json) {
    ctx.stdout.write(`${JSON.stringify(out)}\n`);
    return 0;
  }

  ctx.stdout.write(`Created thread "${thread.title}" (${thread.id}) [${thread.status}]\n`);
  return 0;
}

function runThreadList(args: readonly string[], ctx: HoshinCliContext): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: false,
      options: {
        project: { type: "string" },
        status: { type: "string" },
        "external-ref": { type: "string" },
        query: { type: "string" },
        since: { type: "string" },
        until: { type: "string" },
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
      "Run 'hoshin thread --help' to see valid options.",
    );
  }

  if (parsed.values.help) {
    printThreadHelp(ctx.stdout);
    return 0;
  }

  const status = parsed.values.status?.trim();
  if (status !== undefined && !THREAD_LIST_STATUS_FILTERS.includes(status as ThreadListStatusFilter)) {
    throw new HoshinError(
      "INVALID_STATUS",
      `Invalid status filter "${status}".`,
      `Use one of: ${THREAD_LIST_STATUS_FILTERS.join(", ")}.`,
    );
  }

  const sortBy = parsed.values["sort-by"]?.trim();
  if (sortBy !== undefined && !THREAD_SORT_FIELDS.includes(sortBy as ThreadSortField)) {
    throw new HoshinError(
      "INVALID_SORT",
      `Invalid --sort-by "${sortBy}".`,
      `Use one of: ${THREAD_SORT_FIELDS.join(", ")}.`,
    );
  }

  const sortDir = parsed.values["sort-dir"]?.trim();
  if (sortDir !== undefined && !SORT_DIRECTIONS.includes(sortDir as SortDirection)) {
    throw new HoshinError(
      "INVALID_SORT",
      `Invalid --sort-dir "${sortDir}".`,
      `Use one of: ${SORT_DIRECTIONS.join(", ")}.`,
    );
  }

  let limit: number | undefined;
  if (parsed.values.limit !== undefined) {
    const num = Number(parsed.values.limit);
    if (!Number.isInteger(num) || num < 1 || num > 200) {
      throw new HoshinError(
        "INVALID_LIMIT",
        `--limit must be an integer between 1 and 200 (received "${parsed.values.limit}").`,
        "Pass an integer between 1 and 200.",
      );
    }
    limit = num;
  }

  const projectId = resolveCliProjectId(ctx, parsed.values.project);
  const result = listThreads(ctx.db.db, {
    projectId,
    ...(status !== undefined ? { status: status as ThreadListStatusFilter } : {}),
    ...(parsed.values["external-ref"] !== undefined
      ? { externalRef: parsed.values["external-ref"] }
      : {}),
    ...(parsed.values.query !== undefined ? { query: parsed.values.query } : {}),
    ...(parsed.values.since !== undefined ? { since: parsed.values.since } : {}),
    ...(parsed.values.until !== undefined ? { until: parsed.values.until } : {}),
    ...(sortBy !== undefined ? { sortBy: sortBy as ThreadSortField } : {}),
    ...(sortDir !== undefined ? { sortDirection: sortDir as SortDirection } : {}),
    ...(limit !== undefined ? { limit } : {}),
  });

  if (parsed.values.json) {
    ctx.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  }

  if (result.threads.length === 0) {
    ctx.stdout.write(
      `No matching threads (open=${result.counts.open}, active=${result.counts.active}, parked=${result.counts.parked}, closed=${result.counts.closed}).\n`,
    );
    return 0;
  }

  for (const thread of result.threads) {
    const refPart = thread.externalRef ? ` (${thread.externalRef})` : "";
    ctx.stdout.write(`[${thread.status}] ${thread.id} — ${thread.title}${refPart}\n`);
  }
  ctx.stdout.write(
    `Counts: open=${result.counts.open}, active=${result.counts.active}, parked=${result.counts.parked}, closed=${result.counts.closed}\n`,
  );
  return 0;
}

function runThreadGet(args: readonly string[], ctx: HoshinCliContext): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        project: { type: "string" },
        "question-status": { type: "string" },
        "question-role": { type: "string" },
        "question-parent-id": { type: "string" },
        "question-query": { type: "string" },
        "question-since": { type: "string" },
        "question-until": { type: "string" },
        "question-sort-by": { type: "string" },
        "question-sort-dir": { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    throw new HoshinError(
      "INVALID_ARGS",
      error instanceof Error ? error.message : String(error),
      "Run 'hoshin thread --help' to see valid options.",
    );
  }

  if (parsed.values.help) {
    printThreadHelp(ctx.stdout);
    return 0;
  }

  const id = parsed.positionals[0]?.trim();
  if (!id || parsed.positionals.length > 1) {
    throw new HoshinError(
      "INVALID_ARGS",
      parsed.positionals.length > 1
        ? `Unexpected extra positional arguments: ${parsed.positionals.slice(1).join(" ")}.`
        : "Thread ID positional argument is required.",
      "Usage: hoshin thread get <id> [options]",
    );
  }

  const qStatus = parsed.values["question-status"]?.trim();
  if (qStatus !== undefined && !QUESTION_STATUS_FILTERS.includes(qStatus as QuestionStatusFilter)) {
    throw new HoshinError(
      "INVALID_STATUS",
      `Invalid --question-status "${qStatus}".`,
      `Use one of: ${QUESTION_STATUS_FILTERS.join(", ")}.`,
    );
  }

  const qSortBy = parsed.values["question-sort-by"]?.trim();
  if (qSortBy !== undefined && !QUESTION_SORT_FIELDS.includes(qSortBy as QuestionSortField)) {
    throw new HoshinError(
      "INVALID_SORT",
      `Invalid --question-sort-by "${qSortBy}".`,
      `Use one of: ${QUESTION_SORT_FIELDS.join(", ")}.`,
    );
  }

  const qSortDir = parsed.values["question-sort-dir"]?.trim();
  if (qSortDir !== undefined && !SORT_DIRECTIONS.includes(qSortDir as SortDirection)) {
    throw new HoshinError(
      "INVALID_SORT",
      `Invalid --question-sort-dir "${qSortDir}".`,
      `Use one of: ${SORT_DIRECTIONS.join(", ")}.`,
    );
  }

  const projectId =
    parsed.values.project !== undefined
      ? resolveCliProjectId(ctx, parsed.values.project)
      : undefined;

  const result = getThread(ctx.db.db, {
    id,
    ...(projectId !== undefined ? { projectId } : {}),
    ...(qStatus !== undefined ? { questionStatus: qStatus as QuestionStatusFilter } : {}),
    ...(parsed.values["question-role"] !== undefined
      ? { questionRole: parsed.values["question-role"] }
      : {}),
    ...(parsed.values["question-parent-id"] !== undefined
      ? { questionParentId: parsed.values["question-parent-id"] }
      : {}),
    ...(parsed.values["question-query"] !== undefined
      ? { questionQuery: parsed.values["question-query"] }
      : {}),
    ...(parsed.values["question-since"] !== undefined
      ? { questionSince: parsed.values["question-since"] }
      : {}),
    ...(parsed.values["question-until"] !== undefined
      ? { questionUntil: parsed.values["question-until"] }
      : {}),
    ...(qSortBy !== undefined ? { questionSortBy: qSortBy as QuestionSortField } : {}),
    ...(qSortDir !== undefined ? { questionSortDirection: qSortDir as SortDirection } : {}),
  });

  if (parsed.values.json) {
    ctx.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  }

  ctx.stdout.write(`[${result.thread.status}] ${result.thread.title} (${result.thread.id})\n`);
  if (result.thread.externalRef) {
    ctx.stdout.write(`  ref: ${result.thread.externalRef}\n`);
  }
  if (result.thread.summary) {
    ctx.stdout.write(`  summary: ${result.thread.summary}\n`);
  }
  ctx.stdout.write(
    `  questions (${result.questions.length} shown; open=${result.questionCounts.open}, answered=${result.questionCounts.answered}, parked=${result.questionCounts.parked}, synced=${result.questionCounts.synced}):\n`,
  );
  for (const q of result.questions) {
    const parentNote = q.parentId ? ` parent=${q.parentId}` : "";
    ctx.stdout.write(`    - [${q.status}/${q.role}] ${q.id}${parentNote}: ${q.question}\n`);
    if (q.answer) {
      ctx.stdout.write(`      -> ${q.answer}\n`);
    }
  }
  return 0;
}

function runThreadUpdate(args: readonly string[], ctx: HoshinCliContext): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        title: { type: "string" },
        summary: { type: "string" },
        status: { type: "string" },
        "external-ref": { type: "string" },
        "session-target": { type: "string" },
        payload: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    throw new HoshinError(
      "INVALID_ARGS",
      error instanceof Error ? error.message : String(error),
      "Run 'hoshin thread --help' to see valid options.",
    );
  }

  if (parsed.values.help) {
    printThreadHelp(ctx.stdout);
    return 0;
  }

  const id = parsed.positionals[0]?.trim();
  if (!id || parsed.positionals.length > 1) {
    throw new HoshinError(
      "INVALID_ARGS",
      parsed.positionals.length > 1
        ? `Unexpected extra positional arguments: ${parsed.positionals.slice(1).join(" ")}.`
        : "Thread ID positional argument is required.",
      "Usage: hoshin thread update <id> [options]",
    );
  }

  const helpCmd = "hoshin thread --help";
  const titleRaw = requireFlag(parsed.values.title, "--title", helpCmd);
  const summaryRaw = requireFlag(parsed.values.summary, "--summary", helpCmd);
  const statusRaw = requireFlag(parsed.values.status, "--status", helpCmd);
  const externalRefRaw = requireFlag(parsed.values["external-ref"], "--external-ref", helpCmd);
  const sessionTargetRaw = requireFlag(parsed.values["session-target"], "--session-target", helpCmd);
  const payloadRaw = requireFlag(parsed.values.payload, "--payload", helpCmd);

  let status: ThreadStatus | undefined;
  if (statusRaw.toLowerCase() !== "unchanged") {
    if (!THREAD_STATUSES.includes(statusRaw as ThreadStatus)) {
      throw new HoshinError(
        "INVALID_STATUS",
        `Invalid thread status "${statusRaw}".`,
        `Use one of: ${THREAD_STATUSES.join(", ")}, unchanged.`,
      );
    }
    status = statusRaw as ThreadStatus;
  }

  const title = parseUpdateRequired(titleRaw);
  const summary = parseUpdateNullable(summaryRaw);
  const externalRef = parseUpdateNullable(externalRefRaw);
  const session = parseSessionTargetFlag(sessionTargetRaw, true);
  const payload = parseJsonObjectFlag(payloadRaw, true);

  const thread = updateThread(ctx.db.db, {
    id,
    ...(title !== undefined ? { title } : {}),
    ...(summary !== undefined ? { summary } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(externalRef !== undefined ? { externalRef } : {}),
    ...(session !== undefined ? { session } : {}),
    ...(payload !== undefined ? { payload } : {}),
  });

  const out = { projectId: thread.projectId, thread };
  if (parsed.values.json) {
    ctx.stdout.write(`${JSON.stringify(out)}\n`);
    return 0;
  }

  ctx.stdout.write(`Updated thread "${thread.title}" (${thread.id}) [${thread.status}]\n`);
  return 0;
}

function runQuestionUpsert(args: readonly string[], ctx: HoshinCliContext): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: false,
      options: {
        id: { type: "string" },
        thread: { type: "string" },
        parent: { type: "string" },
        question: { type: "string" },
        answer: { type: "string" },
        status: { type: "string" },
        role: { type: "string" },
        payload: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    throw new HoshinError(
      "INVALID_ARGS",
      error instanceof Error ? error.message : String(error),
      "Run 'hoshin question --help' to see valid options.",
    );
  }

  if (parsed.values.help) {
    printQuestionHelp(ctx.stdout);
    return 0;
  }

  const helpCmd = "hoshin question --help";
  const idRaw = requireFlag(parsed.values.id, "--id", helpCmd);
  const threadId = requireFlag(parsed.values.thread, "--thread", helpCmd);
  const parentRaw = requireFlag(parsed.values.parent, "--parent", helpCmd);
  const questionRaw = requireFlag(parsed.values.question, "--question", helpCmd);
  const answerRaw = requireFlag(parsed.values.answer, "--answer", helpCmd);
  const statusRaw = requireFlag(parsed.values.status, "--status", helpCmd);
  const roleRaw = requireFlag(parsed.values.role, "--role", helpCmd);
  const payloadRaw = requireFlag(parsed.values.payload, "--payload", helpCmd);

  const isNew = idRaw.toLowerCase() === "new";

  if (isNew) {
    const forbidden: string[] = [];
    if (parentRaw.toLowerCase() === "unchanged") forbidden.push("--parent");
    if (questionRaw.toLowerCase() === "unchanged") forbidden.push("--question");
    if (answerRaw.toLowerCase() === "unchanged") forbidden.push("--answer");
    if (statusRaw.toLowerCase() === "unchanged") forbidden.push("--status");
    if (roleRaw.toLowerCase() === "unchanged") forbidden.push("--role");
    if (payloadRaw.toLowerCase() === "unchanged") forbidden.push("--payload");

    if (forbidden.length > 0) {
      throw new HoshinError(
        "INVALID_ARGUMENT",
        `'unchanged' is only valid when updating an existing question (received for: ${forbidden.join(", ")}).`,
        "Pass explicit values when creating a new question with --id new.",
      );
    }

    if (!QUESTION_STATUSES.includes(statusRaw as QuestionStatus)) {
      throw new HoshinError(
        "INVALID_STATUS",
        `Invalid question status "${statusRaw}".`,
        `Use one of: ${QUESTION_STATUSES.join(", ")}.`,
      );
    }

    const result = upsertQuestion(ctx.db.db, {
      id: null,
      threadId,
      parentId: parseCreateNullable(parentRaw),
      question: questionRaw,
      answer: parseCreateNullable(answerRaw),
      status: statusRaw as QuestionStatus,
      role: roleRaw,
      payload: parseJsonObjectFlag(payloadRaw, false)!,
    });

    if (parsed.values.json) {
      ctx.stdout.write(`${JSON.stringify(result)}\n`);
      return 0;
    }

    ctx.stdout.write(
      `Created question (${result.question.id}) [${result.question.status}/${result.question.role}]\n`,
    );
    return 0;
  }

  let status: QuestionStatus | undefined;
  if (statusRaw.toLowerCase() !== "unchanged") {
    if (!QUESTION_STATUSES.includes(statusRaw as QuestionStatus)) {
      throw new HoshinError(
        "INVALID_STATUS",
        `Invalid question status "${statusRaw}".`,
        `Use one of: ${QUESTION_STATUSES.join(", ")}, unchanged.`,
      );
    }
    status = statusRaw as QuestionStatus;
  }

  const parentId = parseUpdateNullable(parentRaw);
  const question = parseUpdateRequired(questionRaw);
  const answer = parseUpdateNullable(answerRaw);
  const role = parseUpdateRequired(roleRaw);
  const payload = parseJsonObjectFlag(payloadRaw, true);

  const result = upsertQuestion(ctx.db.db, {
    id: idRaw,
    threadId,
    ...(parentId !== undefined ? { parentId } : {}),
    ...(question !== undefined ? { question } : {}),
    ...(answer !== undefined ? { answer } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(role !== undefined ? { role } : {}),
    ...(payload !== undefined ? { payload } : {}),
  });

  if (parsed.values.json) {
    ctx.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  }

  ctx.stdout.write(
    `Updated question (${result.question.id}) [${result.question.status}/${result.question.role}]\n`,
  );
  return 0;
}

export const threadCliCommand: HoshinCliCommand = {
  name: "thread",
  summary: "Create, list, inspect, or update scratchpad threads",
  usage: "hoshin thread <create|list|get|update> [options]",
  run(args, ctx) {
    const [subcommand, ...rest] = args;
    if (!subcommand || subcommand === "help" || subcommand === "--help" || subcommand === "-h") {
      printThreadHelp(ctx.stdout);
      return 0;
    }

    if (subcommand === "create") {
      return runThreadCreate(rest, ctx);
    }
    if (subcommand === "list") {
      return runThreadList(rest, ctx);
    }
    if (subcommand === "get") {
      return runThreadGet(rest, ctx);
    }
    if (subcommand === "update") {
      return runThreadUpdate(rest, ctx);
    }

    throw new HoshinError(
      "UNKNOWN_SUBCOMMAND",
      `Unknown thread subcommand "${subcommand}".`,
      "Use 'hoshin thread create', 'list', 'get', or 'update'.",
    );
  },
};

export const questionCliCommand: HoshinCliCommand = {
  name: "question",
  summary: "Create or update scratchpad questions on a thread",
  usage: "hoshin question <upsert> [options]",
  run(args, ctx) {
    const [subcommand, ...rest] = args;
    if (!subcommand || subcommand === "help" || subcommand === "--help" || subcommand === "-h") {
      printQuestionHelp(ctx.stdout);
      return 0;
    }

    if (subcommand === "upsert") {
      return runQuestionUpsert(rest, ctx);
    }

    throw new HoshinError(
      "UNKNOWN_SUBCOMMAND",
      `Unknown question subcommand "${subcommand}".`,
      "Use 'hoshin question upsert'.",
    );
  },
};
