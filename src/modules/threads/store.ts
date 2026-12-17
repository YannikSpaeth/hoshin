import crypto from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import {
  getProjectById,
  HoshinError,
  normalizeSessionPointer,
  type SessionPointer,
} from "../../core/index.ts";

export const THREAD_STATUSES = ["open", "active", "parked", "closed"] as const;
export type ThreadStatus = (typeof THREAD_STATUSES)[number];

export const THREAD_LIST_STATUS_FILTERS = ["non_closed", "all", ...THREAD_STATUSES] as const;
export type ThreadListStatusFilter = (typeof THREAD_LIST_STATUS_FILTERS)[number];

export const THREAD_SORT_FIELDS = ["updated_at", "created_at"] as const;
export type ThreadSortField = (typeof THREAD_SORT_FIELDS)[number];

export const QUESTION_STATUSES = ["open", "answered", "parked", "synced"] as const;
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];

export const QUESTION_STATUS_FILTERS = ["open", "answered", "parked", "synced", "all"] as const;
export type QuestionStatusFilter = (typeof QUESTION_STATUS_FILTERS)[number];

export const QUESTION_SORT_FIELDS = ["created_at", "updated_at"] as const;
export type QuestionSortField = (typeof QUESTION_SORT_FIELDS)[number];

export const SORT_DIRECTIONS = ["asc", "desc"] as const;
export type SortDirection = (typeof SORT_DIRECTIONS)[number];

export type JsonObject = Record<string, unknown>;

export interface ThreadRecord {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly summary: string | null;
  readonly status: ThreadStatus;
  readonly externalRef: string | null;
  readonly session: SessionPointer | null;
  readonly payload: JsonObject;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ThreadCounts {
  readonly open: number;
  readonly active: number;
  readonly parked: number;
  readonly closed: number;
  readonly total: number;
}

export interface QuestionRecord {
  readonly id: string;
  readonly threadId: string;
  readonly parentId: string | null;
  readonly question: string;
  readonly answer: string | null;
  readonly status: QuestionStatus;
  readonly role: string;
  readonly payload: JsonObject;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface QuestionCounts {
  readonly open: number;
  readonly answered: number;
  readonly parked: number;
  readonly synced: number;
  readonly total: number;
}

export interface CreateThreadInput {
  readonly projectId: string;
  readonly title: string;
  readonly summary: string | null;
  readonly status: ThreadStatus;
  readonly externalRef: string | null;
  readonly session: SessionPointer | null;
  readonly payload: JsonObject;
}

export interface ListThreadsOptions {
  readonly projectId: string;
  readonly status?: ThreadListStatusFilter;
  readonly externalRef?: string;
  readonly query?: string;
  readonly since?: string;
  readonly until?: string;
  readonly sortBy?: ThreadSortField;
  readonly sortDirection?: SortDirection;
  readonly limit?: number;
}

export interface ListThreadsResult {
  readonly projectId: string;
  readonly threads: readonly ThreadRecord[];
  readonly counts: ThreadCounts;
}

export interface GetThreadOptions {
  readonly id: string;
  readonly projectId?: string;
  readonly questionStatus?: QuestionStatusFilter;
  readonly questionRole?: string;
  readonly questionParentId?: string;
  readonly questionQuery?: string;
  readonly questionSince?: string;
  readonly questionUntil?: string;
  readonly questionSortBy?: QuestionSortField;
  readonly questionSortDirection?: SortDirection;
}

export interface GetThreadResult {
  readonly projectId: string;
  readonly thread: ThreadRecord;
  readonly questions: readonly QuestionRecord[];
  readonly questionCounts: QuestionCounts;
}

export interface UpdateThreadInput {
  readonly id: string;
  readonly title?: string;
  readonly summary?: string | null;
  readonly status?: ThreadStatus;
  readonly externalRef?: string | null;
  readonly session?: SessionPointer | null;
  readonly payload?: JsonObject;
}

export interface UpsertQuestionInput {
  readonly id: string | null;
  readonly threadId: string;
  readonly parentId?: string | null;
  readonly question?: string;
  readonly answer?: string | null;
  readonly status?: QuestionStatus;
  readonly role?: string;
  readonly payload?: JsonObject;
}

export interface UpsertQuestionResult {
  readonly projectId: string;
  readonly created: boolean;
  readonly question: QuestionRecord;
}

interface ThreadRow {
  readonly id: string;
  readonly project_id: string;
  readonly title: string;
  readonly summary: string | null;
  readonly status: string;
  readonly external_ref: string | null;
  readonly harness: string | null;
  readonly session_id: string | null;
  readonly payload_json: string;
  readonly created_at: string;
  readonly updated_at: string;
}

interface QuestionRow {
  readonly id: string;
  readonly thread_id: string;
  readonly parent_id: string | null;
  readonly question: string;
  readonly answer: string | null;
  readonly status: string;
  readonly role: string;
  readonly payload_json: string;
  readonly created_at: string;
  readonly updated_at: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePayloadJson(raw: string): JsonObject {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function serializePayload(payload: JsonObject): string {
  if (!isPlainObject(payload)) {
    throw new HoshinError(
      "INVALID_PAYLOAD",
      "Payload must be a JSON object.",
      "Pass a JSON object such as {} or { key: 'value' }.",
    );
  }
  return JSON.stringify(payload);
}

function normalizeRequiredText(value: string, fieldName: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new HoshinError(
      "INVALID_ARGUMENT",
      `${fieldName} must be a non-empty string.`,
      `Provide a non-empty value for ${fieldName}.`,
    );
  }
  return trimmed;
}

function normalizeOptionalText(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeRole(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!normalized) {
    throw new HoshinError(
      "INVALID_ROLE",
      "Question role must be a non-empty string.",
      "Pass a lowercase role name such as 'pl', 'fl', or 'reviewer'.",
    );
  }
  return normalized;
}

const ISO_8601_PATTERN =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

function normalizeIsoBound(value: string | undefined, fieldName: string): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  if (!ISO_8601_PATTERN.test(trimmed)) {
    throw new HoshinError(
      "INVALID_TIMESTAMP",
      `${fieldName} must be an ISO-8601 date or UTC timestamp (received "${value}").`,
      "Pass an ISO-8601 timestamp such as '2026-01-01T00:00:00.000Z' or '2026-01-01'.",
    );
  }
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) {
    throw new HoshinError(
      "INVALID_TIMESTAMP",
      `${fieldName} must be a valid ISO-8601 timestamp (received "${value}").`,
      "Pass an ISO-8601 timestamp such as '2026-01-01T00:00:00.000Z'.",
    );
  }
  return new Date(parsed).toISOString();
}

function normalizeExplicitSessionPointer(
  session: SessionPointer | null,
): SessionPointer | null {
  if (session === null) {
    return null;
  }
  const normalized = normalizeSessionPointer(session);
  if (!normalized) {
    throw new HoshinError(
      "INVALID_SESSION_POINTER",
      "Session pointer must have non-empty harness and session_id.",
      "Pass null (or 'none') when no session pointer applies, or provide both harness and session_id.",
    );
  }
  return normalized;
}

function assertThreadStatus(value: string): ThreadStatus {
  if (!THREAD_STATUSES.includes(value as ThreadStatus)) {
    throw new HoshinError(
      "INVALID_STATUS",
      `Invalid thread status "${value}".`,
      `Use one of: ${THREAD_STATUSES.join(", ")}.`,
    );
  }
  return value as ThreadStatus;
}

function assertQuestionStatus(value: string): QuestionStatus {
  if (!QUESTION_STATUSES.includes(value as QuestionStatus)) {
    throw new HoshinError(
      "INVALID_STATUS",
      `Invalid question status "${value}".`,
      `Use one of: ${QUESTION_STATUSES.join(", ")}.`,
    );
  }
  return value as QuestionStatus;
}

function escapeLike(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}

function mapThreadRow(row: ThreadRow): ThreadRecord {
  const session: SessionPointer | null =
    row.harness !== null && row.session_id !== null
      ? { harness: row.harness, session_id: row.session_id }
      : null;

  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    summary: row.summary,
    status: row.status as ThreadStatus,
    externalRef: row.external_ref,
    session,
    payload: parsePayloadJson(row.payload_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapQuestionRow(row: QuestionRow): QuestionRecord {
  return {
    id: row.id,
    threadId: row.thread_id,
    parentId: row.parent_id,
    question: row.question,
    answer: row.answer,
    status: row.status as QuestionStatus,
    role: row.role,
    payload: parsePayloadJson(row.payload_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function ensureProjectExists(db: DatabaseSync, projectId: string): void {
  if (!getProjectById(db, projectId)) {
    throw new HoshinError(
      "PROJECT_NOT_FOUND",
      `Project "${projectId}" was not found.`,
      "Call project_resolve or project_list to get a valid projectId.",
    );
  }
}

function getThreadRowById(db: DatabaseSync, id: string): ThreadRow | null {
  const row = db
    .prepare(
      `SELECT id, project_id, title, summary, status, external_ref,
              harness, session_id, payload_json, created_at, updated_at
       FROM threads
       WHERE id = ?`,
    )
    .get(id) as ThreadRow | undefined;

  return row ?? null;
}

function getQuestionRowById(db: DatabaseSync, id: string): QuestionRow | null {
  const row = db
    .prepare(
      `SELECT id, thread_id, parent_id, question, answer, status, role,
              payload_json, created_at, updated_at
       FROM questions
       WHERE id = ?`,
    )
    .get(id) as QuestionRow | undefined;

  return row ?? null;
}

function validateParentQuestion(
  db: DatabaseSync,
  threadId: string,
  parentId: string,
  selfId: string | null,
): void {
  if (selfId !== null && parentId === selfId) {
    throw new HoshinError(
      "INVALID_PARENT",
      "A question cannot be its own parent.",
      "Pass a different parentId in the same thread, or 'none' for a top-level question.",
    );
  }

  const parent = getQuestionRowById(db, parentId);
  if (!parent) {
    throw new HoshinError(
      "PARENT_NOT_FOUND",
      `Parent question "${parentId}" was not found.`,
      "Call thread_get with questionStatus: 'all' to inspect valid question IDs.",
    );
  }

  if (parent.thread_id !== threadId) {
    throw new HoshinError(
      "INVALID_PARENT",
      `Parent question "${parentId}" belongs to a different thread.`,
      "Choose a parentId within the same thread, or pass 'none' for a top-level question.",
    );
  }

  if (selfId !== null) {
    const visited = new Set<string>([selfId]);
    let cursor: string | null = parent.parent_id;
    while (cursor !== null) {
      if (visited.has(cursor)) {
        throw new HoshinError(
          "INVALID_PARENT_CYCLE",
          `Setting parentId to "${parentId}" would create a parent cycle.`,
          "Choose a parent that is not a descendant of this question.",
        );
      }
      visited.add(cursor);
      const ancestor = getQuestionRowById(db, cursor);
      cursor = ancestor?.parent_id ?? null;
    }
  }
}

export function getThreadCounts(db: DatabaseSync, projectId: string): ThreadCounts {
  const rows = db
    .prepare(
      `SELECT status, COUNT(*) AS count
       FROM threads
       WHERE project_id = ?
       GROUP BY status`,
    )
    .all(projectId) as Array<{ status: string; count: number }>;

  let open = 0;
  let active = 0;
  let parked = 0;
  let closed = 0;

  for (const row of rows) {
    if (row.status === "open") {
      open = row.count;
    } else if (row.status === "active") {
      active = row.count;
    } else if (row.status === "parked") {
      parked = row.count;
    } else if (row.status === "closed") {
      closed = row.count;
    }
  }

  return {
    open,
    active,
    parked,
    closed,
    total: open + active + parked + closed,
  };
}

export function getQuestionCounts(db: DatabaseSync, threadId: string): QuestionCounts {
  const rows = db
    .prepare(
      `SELECT status, COUNT(*) AS count
       FROM questions
       WHERE thread_id = ?
       GROUP BY status`,
    )
    .all(threadId) as Array<{ status: string; count: number }>;

  let open = 0;
  let answered = 0;
  let parked = 0;
  let synced = 0;

  for (const row of rows) {
    if (row.status === "open") {
      open = row.count;
    } else if (row.status === "answered") {
      answered = row.count;
    } else if (row.status === "parked") {
      parked = row.count;
    } else if (row.status === "synced") {
      synced = row.count;
    }
  }

  return {
    open,
    answered,
    parked,
    synced,
    total: open + answered + parked + synced,
  };
}

export function createThread(db: DatabaseSync, input: CreateThreadInput): ThreadRecord {
  ensureProjectExists(db, input.projectId);

  const title = normalizeRequiredText(input.title, "title");
  const summary = normalizeOptionalText(input.summary);
  const status = assertThreadStatus(input.status);
  const externalRef = normalizeOptionalText(input.externalRef);
  const session = normalizeExplicitSessionPointer(input.session);
  const payloadJson = serializePayload(input.payload);
  const now = nowIso();
  const id = crypto.randomUUID();

  db.prepare(
    `INSERT INTO threads (
       id, project_id, title, summary, status, external_ref,
       harness, session_id, payload_json, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.projectId,
    title,
    summary,
    status,
    externalRef,
    session?.harness ?? null,
    session?.session_id ?? null,
    payloadJson,
    now,
    now,
  );

  return mapThreadRow(getThreadRowById(db, id)!);
}

export function listThreads(db: DatabaseSync, options: ListThreadsOptions): ListThreadsResult {
  ensureProjectExists(db, options.projectId);

  const statusFilter = options.status ?? "non_closed";
  if (!THREAD_LIST_STATUS_FILTERS.includes(statusFilter)) {
    throw new HoshinError(
      "INVALID_STATUS",
      `Invalid thread status filter "${statusFilter}".`,
      `Use one of: ${THREAD_LIST_STATUS_FILTERS.join(", ")}.`,
    );
  }

  const sortBy = options.sortBy ?? "updated_at";
  if (!THREAD_SORT_FIELDS.includes(sortBy)) {
    throw new HoshinError(
      "INVALID_SORT",
      `Invalid thread sortBy "${sortBy}".`,
      `Use one of: ${THREAD_SORT_FIELDS.join(", ")}.`,
    );
  }

  const sortDirection = options.sortDirection ?? "desc";
  if (!SORT_DIRECTIONS.includes(sortDirection)) {
    throw new HoshinError(
      "INVALID_SORT",
      `Invalid sortDirection "${sortDirection}".`,
      `Use one of: ${SORT_DIRECTIONS.join(", ")}.`,
    );
  }

  const limit = options.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new HoshinError(
      "INVALID_LIMIT",
      `Limit must be an integer between 1 and 200 (received ${String(limit)}).`,
      "Pass a limit between 1 and 200.",
    );
  }

  const since = normalizeIsoBound(options.since, "since");
  const until = normalizeIsoBound(options.until, "until");

  const clauses: string[] = ["project_id = ?"];
  const params: SQLInputValue[] = [options.projectId];

  if (statusFilter === "non_closed") {
    clauses.push("status IN ('open', 'active', 'parked')");
  } else if (statusFilter !== "all") {
    clauses.push("status = ?");
    params.push(statusFilter);
  }

  if (options.externalRef !== undefined && options.externalRef.trim().length > 0) {
    clauses.push("external_ref = ?");
    params.push(options.externalRef.trim());
  }

  if (options.query !== undefined && options.query.trim().length > 0) {
    const pattern = `%${escapeLike(options.query.trim())}%`;
    clauses.push(
      "(title LIKE ? ESCAPE '\\' COLLATE NOCASE OR COALESCE(summary, '') LIKE ? ESCAPE '\\' COLLATE NOCASE OR COALESCE(external_ref, '') LIKE ? ESCAPE '\\' COLLATE NOCASE)",
    );
    params.push(pattern, pattern, pattern);
  }

  if (since !== undefined) {
    clauses.push("updated_at >= ?");
    params.push(since);
  }

  if (until !== undefined) {
    clauses.push("updated_at <= ?");
    params.push(until);
  }

  const orderColumn = sortBy === "created_at" ? "created_at" : "updated_at";
  const orderDir = sortDirection === "asc" ? "ASC" : "DESC";

  params.push(limit);

  const rows = db
    .prepare(
      `SELECT id, project_id, title, summary, status, external_ref,
              harness, session_id, payload_json, created_at, updated_at
       FROM threads
       WHERE ${clauses.join(" AND ")}
       ORDER BY ${orderColumn} ${orderDir}, id ASC
       LIMIT ?`,
    )
    .all(...params) as unknown as ThreadRow[];

  return {
    projectId: options.projectId,
    threads: rows.map(mapThreadRow),
    counts: getThreadCounts(db, options.projectId),
  };
}

export function getThread(db: DatabaseSync, options: GetThreadOptions): GetThreadResult {
  const row = getThreadRowById(db, options.id.trim());
  if (!row) {
    throw new HoshinError(
      "THREAD_NOT_FOUND",
      `Thread "${options.id}" was not found.`,
      "Call thread_list to inspect available thread IDs.",
    );
  }

  if (options.projectId !== undefined && row.project_id !== options.projectId) {
    throw new HoshinError(
      "THREAD_NOT_FOUND",
      `Thread "${options.id}" does not belong to project "${options.projectId}".`,
      "Call thread_list with the target projectId to inspect threads in that project.",
    );
  }

  const questionStatus = options.questionStatus ?? "open";
  if (!QUESTION_STATUS_FILTERS.includes(questionStatus)) {
    throw new HoshinError(
      "INVALID_STATUS",
      `Invalid questionStatus "${questionStatus}".`,
      `Use one of: ${QUESTION_STATUS_FILTERS.join(", ")}.`,
    );
  }

  const sortBy = options.questionSortBy ?? "created_at";
  if (!QUESTION_SORT_FIELDS.includes(sortBy)) {
    throw new HoshinError(
      "INVALID_SORT",
      `Invalid questionSortBy "${sortBy}".`,
      `Use one of: ${QUESTION_SORT_FIELDS.join(", ")}.`,
    );
  }

  const sortDirection = options.questionSortDirection ?? "asc";
  if (!SORT_DIRECTIONS.includes(sortDirection)) {
    throw new HoshinError(
      "INVALID_SORT",
      `Invalid questionSortDirection "${sortDirection}".`,
      `Use one of: ${SORT_DIRECTIONS.join(", ")}.`,
    );
  }

  const since = normalizeIsoBound(options.questionSince, "questionSince");
  const until = normalizeIsoBound(options.questionUntil, "questionUntil");

  const clauses: string[] = ["thread_id = ?"];
  const params: SQLInputValue[] = [row.id];

  if (questionStatus !== "all") {
    clauses.push("status = ?");
    params.push(questionStatus);
  }

  if (options.questionRole !== undefined && options.questionRole.trim().length > 0) {
    clauses.push("role = ?");
    params.push(options.questionRole.trim().toLowerCase());
  }

  if (options.questionParentId !== undefined && options.questionParentId.trim().length > 0) {
    const parentFilter = options.questionParentId.trim();
    if (parentFilter.toLowerCase() === "root") {
      clauses.push("parent_id IS NULL");
    } else {
      clauses.push("parent_id = ?");
      params.push(parentFilter);
    }
  }

  if (options.questionQuery !== undefined && options.questionQuery.trim().length > 0) {
    const pattern = `%${escapeLike(options.questionQuery.trim())}%`;
    clauses.push(
      "(question LIKE ? ESCAPE '\\' COLLATE NOCASE OR COALESCE(answer, '') LIKE ? ESCAPE '\\' COLLATE NOCASE)",
    );
    params.push(pattern, pattern);
  }

  if (since !== undefined) {
    clauses.push("updated_at >= ?");
    params.push(since);
  }

  if (until !== undefined) {
    clauses.push("updated_at <= ?");
    params.push(until);
  }

  const orderColumn = sortBy === "updated_at" ? "updated_at" : "created_at";
  const orderDir = sortDirection === "desc" ? "DESC" : "ASC";

  const questionRows = db
    .prepare(
      `SELECT id, thread_id, parent_id, question, answer, status, role,
              payload_json, created_at, updated_at
       FROM questions
       WHERE ${clauses.join(" AND ")}
       ORDER BY ${orderColumn} ${orderDir}, id ASC`,
    )
    .all(...params) as unknown as QuestionRow[];

  return {
    projectId: row.project_id,
    thread: mapThreadRow(row),
    questions: questionRows.map(mapQuestionRow),
    questionCounts: getQuestionCounts(db, row.id),
  };
}

export function updateThread(db: DatabaseSync, input: UpdateThreadInput): ThreadRecord {
  const existing = getThreadRowById(db, input.id.trim());
  if (!existing) {
    throw new HoshinError(
      "THREAD_NOT_FOUND",
      `Thread "${input.id}" was not found.`,
      "Call thread_list to inspect available thread IDs.",
    );
  }

  const hasChanges =
    input.title !== undefined ||
    input.summary !== undefined ||
    input.status !== undefined ||
    input.externalRef !== undefined ||
    input.session !== undefined ||
    input.payload !== undefined;

  if (!hasChanges) {
    return mapThreadRow(existing);
  }

  const nextTitle =
    input.title !== undefined ? normalizeRequiredText(input.title, "title") : existing.title;
  const nextSummary =
    input.summary !== undefined ? normalizeOptionalText(input.summary) : existing.summary;
  const nextStatus =
    input.status !== undefined ? assertThreadStatus(input.status) : (existing.status as ThreadStatus);
  const nextExternalRef =
    input.externalRef !== undefined
      ? normalizeOptionalText(input.externalRef)
      : existing.external_ref;

  let nextHarness = existing.harness;
  let nextSessionId = existing.session_id;
  if (input.session !== undefined) {
    const normalizedSession = normalizeExplicitSessionPointer(input.session);
    nextHarness = normalizedSession?.harness ?? null;
    nextSessionId = normalizedSession?.session_id ?? null;
  }

  const nextPayloadJson =
    input.payload !== undefined ? serializePayload(input.payload) : existing.payload_json;
  const now = nowIso();

  db.prepare(
    `UPDATE threads
     SET title = ?,
         summary = ?,
         status = ?,
         external_ref = ?,
         harness = ?,
         session_id = ?,
         payload_json = ?,
         updated_at = ?
     WHERE id = ?`,
  ).run(
    nextTitle,
    nextSummary,
    nextStatus,
    nextExternalRef,
    nextHarness,
    nextSessionId,
    nextPayloadJson,
    now,
    existing.id,
  );

  return mapThreadRow(getThreadRowById(db, existing.id)!);
}

export function upsertQuestion(db: DatabaseSync, input: UpsertQuestionInput): UpsertQuestionResult {
  const threadIdTrimmed = input.threadId.trim();

  if (input.id === null) {
    if (input.question === undefined) {
      throw new HoshinError(
        "INVALID_ARGUMENT",
        "question is required when creating a new question.",
        "Pass the question text when id is 'new'.",
      );
    }
    if (input.status === undefined) {
      throw new HoshinError(
        "INVALID_ARGUMENT",
        "status is required when creating a new question.",
        `Pass one of: ${QUESTION_STATUSES.join(", ")}.`,
      );
    }
    if (input.role === undefined) {
      throw new HoshinError(
        "INVALID_ARGUMENT",
        "role is required when creating a new question.",
        "Pass a lowercase role name such as 'pl' or 'fl'.",
      );
    }
    if (input.payload === undefined) {
      throw new HoshinError(
        "INVALID_ARGUMENT",
        "payload is required when creating a new question.",
        "Pass {} when no extra payload is needed.",
      );
    }

    const questionText = normalizeRequiredText(input.question, "question");
    const answer = normalizeOptionalText(input.answer ?? null);
    const status = assertQuestionStatus(input.status);
    const role = normalizeRole(input.role);
    const parentId = normalizeOptionalText(input.parentId ?? null);
    const payloadJson = serializePayload(input.payload);

    const id = crypto.randomUUID();
    const now = nowIso();
    let projectId = "";

    db.exec("BEGIN IMMEDIATE");
    try {
      const thread = getThreadRowById(db, threadIdTrimmed);
      if (!thread) {
        throw new HoshinError(
          "THREAD_NOT_FOUND",
          `Thread "${input.threadId}" was not found.`,
          "Call thread_list to inspect available thread IDs.",
        );
      }
      projectId = thread.project_id;

      if (parentId !== null) {
        validateParentQuestion(db, thread.id, parentId, null);
      }

      db.prepare(
        `INSERT INTO questions (
           id, thread_id, parent_id, question, answer, status, role,
           payload_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, thread.id, parentId, questionText, answer, status, role, payloadJson, now, now);

      db.prepare("UPDATE threads SET updated_at = ? WHERE id = ?").run(now, thread.id);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }

    return {
      projectId,
      created: true,
      question: mapQuestionRow(getQuestionRowById(db, id)!),
    };
  }

  const questionIdTrimmed = input.id.trim();
  const hasChanges =
    input.parentId !== undefined ||
    input.question !== undefined ||
    input.answer !== undefined ||
    input.status !== undefined ||
    input.role !== undefined ||
    input.payload !== undefined;

  let projectId = "";
  let updatedId = "";

  db.exec("BEGIN IMMEDIATE");
  try {
    const thread = getThreadRowById(db, threadIdTrimmed);
    if (!thread) {
      throw new HoshinError(
        "THREAD_NOT_FOUND",
        `Thread "${input.threadId}" was not found.`,
        "Call thread_list to inspect available thread IDs.",
      );
    }
    projectId = thread.project_id;

    const existing = getQuestionRowById(db, questionIdTrimmed);
    if (!existing) {
      throw new HoshinError(
        "QUESTION_NOT_FOUND",
        `Question "${input.id}" was not found.`,
        "Call thread_get with questionStatus: 'all' to inspect question IDs, or pass id: 'new' to create one.",
      );
    }

    if (existing.thread_id !== thread.id) {
      throw new HoshinError(
        "THREAD_MISMATCH",
        `Question "${existing.id}" belongs to thread "${existing.thread_id}", not "${thread.id}".`,
        "Pass the question's actual threadId when updating it.",
      );
    }

    updatedId = existing.id;

    if (!hasChanges) {
      db.exec("COMMIT");
      return {
        projectId,
        created: false,
        question: mapQuestionRow(existing),
      };
    }

    const nextParentId =
      input.parentId !== undefined ? normalizeOptionalText(input.parentId) : existing.parent_id;
    if (nextParentId !== null && nextParentId !== existing.parent_id) {
      validateParentQuestion(db, thread.id, nextParentId, existing.id);
    }

    const nextQuestion =
      input.question !== undefined
        ? normalizeRequiredText(input.question, "question")
        : existing.question;
    const nextAnswer =
      input.answer !== undefined ? normalizeOptionalText(input.answer) : existing.answer;
    const nextStatus =
      input.status !== undefined
        ? assertQuestionStatus(input.status)
        : (existing.status as QuestionStatus);
    const nextRole = input.role !== undefined ? normalizeRole(input.role) : existing.role;
    const nextPayloadJson =
      input.payload !== undefined ? serializePayload(input.payload) : existing.payload_json;
    const now = nowIso();

    db.prepare(
      `UPDATE questions
       SET parent_id = ?,
           question = ?,
           answer = ?,
           status = ?,
           role = ?,
           payload_json = ?,
           updated_at = ?
       WHERE id = ?`,
    ).run(
      nextParentId,
      nextQuestion,
      nextAnswer,
      nextStatus,
      nextRole,
      nextPayloadJson,
      now,
      existing.id,
    );

    db.prepare("UPDATE threads SET updated_at = ? WHERE id = ?").run(now, thread.id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  return {
    projectId,
    created: false,
    question: mapQuestionRow(getQuestionRowById(db, updatedId)!),
  };
}
