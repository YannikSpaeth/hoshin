import crypto from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import {
  getProjectById,
  HoshinError,
  normalizeIdentifier,
  normalizeSessionPointer,
  type SessionPointer,
} from "../../core/index.ts";

export type SessionPayload = Record<string, unknown>;

export const SESSION_STATUSES = ["active", "closed"] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export const SESSION_SORT_FIELDS = [
  "updated_at",
  "created_at",
  "label",
  "role",
  "status",
  "sequence_number",
] as const;
export type SessionSortField = (typeof SESSION_SORT_FIELDS)[number];

export const SESSION_SORT_DIRECTIONS = ["asc", "desc"] as const;
export type SessionSortDirection = (typeof SESSION_SORT_DIRECTIONS)[number];

export const PROJECT_LEAD_ROLE = "project-lead";
export const FEATURE_LEAD_ROLE = "feature-lead";

export interface SessionRecord {
  readonly id: string;
  readonly projectId: string;
  readonly role: string;
  readonly sequenceNumber: number | null;
  readonly label: string;
  readonly harness: string | null;
  readonly sessionId: string | null;
  readonly parentSessionId: string | null;
  readonly externalRef: string | null;
  readonly status: SessionStatus;
  readonly summary: string | null;
  readonly payload: SessionPayload;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SessionCounts {
  readonly active: number;
  readonly closed: number;
  readonly total: number;
}

export interface RegisterSessionInput {
  readonly projectId: string;
  readonly role: string;
  readonly label: string;
  readonly parentSessionId: string | null;
  readonly externalRef: string | null;
  readonly summary: string | null;
  readonly payload: SessionPayload;
  readonly session?: SessionPointer | null;
}

export interface RegisterSessionResult {
  readonly projectId: string;
  readonly session: SessionRecord;
  readonly alreadyRegistered: boolean;
  readonly reason?: string;
}

export interface ListSessionsOptions {
  readonly projectId: string;
  readonly role?: string;
  readonly status?: SessionStatus;
  readonly externalRef?: string;
  readonly parentSessionId?: string;
  readonly harness?: string;
  readonly query?: string;
  readonly sortBy?: SessionSortField;
  readonly sortDir?: SessionSortDirection;
  readonly limit?: number;
}

export interface ListSessionsResult {
  readonly projectId: string;
  readonly sessions: readonly SessionRecord[];
  readonly totalMatched: number;
  readonly counts: SessionCounts;
}

export interface UpdateSessionInput {
  readonly id: string;
  readonly projectId?: string;
  readonly status?: SessionStatus;
  readonly summary?: string | null;
  readonly label?: string;
  readonly externalRef?: string | null;
  readonly parentSessionId?: string | null;
  readonly payload?: SessionPayload;
  readonly replacePayload?: boolean;
  readonly session?: SessionPointer | null;
}

export interface UpdateSessionResult {
  readonly projectId: string;
  readonly session: SessionRecord;
}

interface SessionRow {
  id: string;
  project_id: string;
  role: string;
  sequence_number: number | null;
  label: string;
  harness: string | null;
  session_id: string | null;
  parent_session_id: string | null;
  external_ref: string | null;
  status: SessionStatus;
  summary: string | null;
  payload_json: string;
  created_at: string;
  updated_at: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

function assertProjectExists(db: DatabaseSync, projectId: string): void {
  if (!getProjectById(db, projectId)) {
    throw new HoshinError(
      "PROJECT_NOT_FOUND",
      `Project "${projectId}" was not found.`,
      "Call project_resolve or project_list to get a valid projectId.",
    );
  }
}

function normalizeRoleName(rawRole: string): string {
  try {
    return normalizeIdentifier(rawRole, "role");
  } catch (error) {
    throw new HoshinError(
      "INVALID_ROLE",
      error instanceof Error ? error.message : String(error),
      "Pass a non-empty lowercase role name such as 'project-lead' or 'feature-lead'.",
    );
  }
}

function normalizeOptionalText(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function validatePayloadObject(payload: unknown): SessionPayload {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new HoshinError(
      "INVALID_PAYLOAD",
      "Session payload must be a plain JSON object.",
      "Pass a JSON object such as {} or {\"notes\":\"...\"}.",
    );
  }
  return payload as SessionPayload;
}

function parsePayloadJson(raw: string): SessionPayload {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as SessionPayload;
    }
    return {};
  } catch {
    return {};
  }
}

function mapSessionRow(row: SessionRow): SessionRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    role: row.role,
    sequenceNumber: row.sequence_number,
    label: row.label,
    harness: row.harness,
    sessionId: row.session_id,
    parentSessionId: row.parent_session_id,
    externalRef: row.external_ref,
    status: row.status,
    summary: row.summary,
    payload: parsePayloadJson(row.payload_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function formatAutoFeatureLeadLabel(externalRef: string): string {
  const hashMatch = externalRef.match(/#(\d+)$/);
  if (hashMatch?.[1]) {
    return `FL #${hashMatch[1]}`;
  }
  return `FL ${externalRef}`;
}

const RESERVED_LITERAL_LABELS = new Set(["none", "unchanged"]);

function resolveSessionLabel(
  rawLabel: string,
  role: string,
  sequenceNumber: number | null,
  externalRef: string | null,
): string {
  const trimmed = rawLabel.trim();
  if (!trimmed) {
    throw new HoshinError(
      "INVALID_LABEL",
      "Session label must be a non-empty string or 'auto'.",
      "Pass a short display label or 'auto' for automatic PL/FL naming.",
    );
  }

  const lower = trimmed.toLowerCase();
  if (RESERVED_LITERAL_LABELS.has(lower)) {
    throw new HoshinError(
      "INVALID_LABEL",
      `Session label cannot be the reserved keyword "${trimmed}".`,
      "Pass a descriptive display label or 'auto' for automatic PL/FL naming.",
    );
  }

  if (lower !== "auto") {
    return trimmed;
  }

  if (role === PROJECT_LEAD_ROLE && sequenceNumber !== null) {
    return `PL #${sequenceNumber}`;
  }

  if (role === FEATURE_LEAD_ROLE) {
    if (!externalRef) {
      throw new HoshinError(
        "LABEL_REQUIRED",
        "Cannot auto-generate a feature-lead label without an externalRef.",
        "Pass an explicit label (e.g. 'FL #20') or provide an externalRef (e.g. 'gh#20').",
      );
    }
    return formatAutoFeatureLeadLabel(externalRef);
  }

  throw new HoshinError(
    "LABEL_REQUIRED",
    `Auto label generation is only supported for '${PROJECT_LEAD_ROLE}' and '${FEATURE_LEAD_ROLE}' roles.`,
    `Pass an explicit label for role "${role}".`,
  );
}

function resolveParentSessionValue(
  db: DatabaseSync,
  projectId: string,
  rawParent: string | null,
): string | null {
  const normalized = normalizeOptionalText(rawParent);
  if (!normalized) {
    return null;
  }

  const byId = db
    .prepare("SELECT id, project_id FROM sessions WHERE id = ?")
    .get(normalized) as { id: string; project_id: string } | undefined;
  if (byId) {
    if (byId.project_id !== projectId) {
      throw new HoshinError(
        "INVALID_PARENT_SESSION",
        `Parent session "${normalized}" belongs to a different project.`,
        "Pass a parent session from the same project, a raw external harness session ID, or 'none'.",
      );
    }
    return byId.id;
  }

  const byHarnessSession = db
    .prepare(
      "SELECT id FROM sessions WHERE project_id = ? AND session_id = ? ORDER BY updated_at DESC LIMIT 1",
    )
    .get(projectId, normalized) as { id: string } | undefined;
  if (byHarnessSession) {
    return byHarnessSession.id;
  }

  // Keep raw unregistered parent session IDs (e.g. an external Codex/OpenCode chat).
  return normalized;
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function buildOrderByClause(
  sortBy: SessionSortField,
  sortDir: SessionSortDirection,
): string {
  const dir = sortDir === "asc" ? "ASC" : "DESC";

  switch (sortBy) {
    case "updated_at":
      return `updated_at ${dir}, id DESC`;
    case "created_at":
      return `created_at ${dir}, id DESC`;
    case "label":
      return `LOWER(label) ${dir}, updated_at DESC, id DESC`;
    case "role":
      return `role ${dir}, updated_at DESC, id DESC`;
    case "status":
      return `status ${dir}, updated_at DESC, id DESC`;
    case "sequence_number":
      return `sequence_number IS NULL ASC, sequence_number ${dir}, updated_at DESC, id DESC`;
  }
}

export function getSessionCounts(db: DatabaseSync, projectId: string): SessionCounts {
  const rows = db
    .prepare(
      `SELECT status, COUNT(*) AS count
       FROM sessions
       WHERE project_id = ?
       GROUP BY status`,
    )
    .all(projectId) as Array<{ status: SessionStatus; count: number }>;

  let active = 0;
  let closed = 0;
  for (const row of rows) {
    if (row.status === "active") {
      active = Number(row.count);
    } else if (row.status === "closed") {
      closed = Number(row.count);
    }
  }

  return {
    active,
    closed,
    total: active + closed,
  };
}

export function getSessionById(db: DatabaseSync, id: string): SessionRecord | null {
  const row = db
    .prepare("SELECT * FROM sessions WHERE id = ?")
    .get(id) as SessionRow | undefined;
  return row ? mapSessionRow(row) : null;
}

export function registerSession(
  db: DatabaseSync,
  input: RegisterSessionInput,
): RegisterSessionResult {
  assertProjectExists(db, input.projectId);

  const role = normalizeRoleName(input.role);
  const externalRef = normalizeOptionalText(input.externalRef);
  const summary = normalizeOptionalText(input.summary);
  const payload = validatePayloadObject(input.payload);
  const pointer = normalizeSessionPointer(input.session);

  db.exec("BEGIN IMMEDIATE");
  try {
    if (pointer) {
      const existingRow = db
        .prepare(
          `SELECT * FROM sessions
           WHERE project_id = ? AND harness = ? AND session_id = ?`,
        )
        .get(input.projectId, pointer.harness, pointer.session_id) as SessionRow | undefined;

      if (existingRow) {
        db.exec("COMMIT");
        const existing = mapSessionRow(existingRow);

        const roleMismatch = existing.role !== role;
        const refMismatch =
          externalRef !== null &&
          existing.externalRef !== null &&
          existing.externalRef !== externalRef;

        if (roleMismatch || refMismatch) {
          throw new HoshinError(
            "SESSION_POINTER_CONFLICT",
            `Session pointer (${pointer.harness}:${pointer.session_id}) is already registered as "${existing.label}" (role: ${existing.role}, externalRef: ${existing.externalRef ?? "none"}), which conflicts with role="${role}" / externalRef="${externalRef ?? "none"}".`,
            "If registering a different session (such as a spawned FL or worker), pass sessionTarget='none' or its explicit { harness, session_id } pointer.",
          );
        }

        return {
          projectId: input.projectId,
          session: existing,
          alreadyRegistered: true,
          reason: `Session pointer (${pointer.harness}:${pointer.session_id}) is already registered in this project as "${existing.label}" (${existing.id}). Reusing the existing record without assigning a new number or overwriting its fields; call session_update to modify it.`,
        };
      }
    }

    let sequenceNumber: number | null = null;
    if (role === PROJECT_LEAD_ROLE) {
      const seqRow = db
        .prepare(
          `SELECT COALESCE(MAX(sequence_number), 0) + 1 AS next_seq
           FROM sessions
           WHERE project_id = ? AND role = ?`,
        )
        .get(input.projectId, PROJECT_LEAD_ROLE) as { next_seq: number };
      sequenceNumber = Number(seqRow.next_seq);
    }

    const label = resolveSessionLabel(input.label, role, sequenceNumber, externalRef);
    const parentSessionId = resolveParentSessionValue(
      db,
      input.projectId,
      input.parentSessionId,
    );

    if (pointer && parentSessionId !== null && parentSessionId === pointer.session_id) {
      throw new HoshinError(
        "INVALID_PARENT_SESSION",
        "A session cannot be its own parent.",
        "Pass a different parent session ID or 'none'.",
      );
    }

    const id = crypto.randomUUID();
    const now = nowIso();
    const payloadJson = JSON.stringify(payload);

    db.prepare(
      `INSERT INTO sessions (
        id,
        project_id,
        role,
        sequence_number,
        label,
        harness,
        session_id,
        parent_session_id,
        external_ref,
        status,
        summary,
        payload_json,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
    ).run(
      id,
      input.projectId,
      role,
      sequenceNumber,
      label,
      pointer ? pointer.harness : null,
      pointer ? pointer.session_id : null,
      parentSessionId,
      externalRef,
      summary,
      payloadJson,
      now,
      now,
    );

    db.exec("COMMIT");

    const created = getSessionById(db, id);
    if (!created) {
      throw new HoshinError("INTERNAL_ERROR", "Registered session could not be loaded.");
    }

    return {
      projectId: input.projectId,
      session: created,
      alreadyRegistered: false,
    };
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // Ignore rollback error if transaction was already closed.
    }
    throw error;
  }
}

export function listSessions(
  db: DatabaseSync,
  options: ListSessionsOptions,
): ListSessionsResult {
  assertProjectExists(db, options.projectId);

  const limit = options.limit ?? 20;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new HoshinError(
      "INVALID_LIMIT",
      `Invalid limit ${limit}: must be an integer between 1 and 200.`,
      "Pass a limit between 1 and 200.",
    );
  }

  const sortBy = options.sortBy ?? "updated_at";
  if (!(SESSION_SORT_FIELDS as readonly string[]).includes(sortBy)) {
    throw new HoshinError(
      "INVALID_SORT_FIELD",
      `Invalid sortBy "${sortBy}".`,
      `Use one of: ${SESSION_SORT_FIELDS.join(", ")}.`,
    );
  }

  const sortDir = options.sortDir ?? "desc";
  if (!(SESSION_SORT_DIRECTIONS as readonly string[]).includes(sortDir)) {
    throw new HoshinError(
      "INVALID_SORT_DIRECTION",
      `Invalid sortDir "${sortDir}".`,
      `Use one of: ${SESSION_SORT_DIRECTIONS.join(", ")}.`,
    );
  }

  const conditions: string[] = ["project_id = ?"];
  const params: SQLInputValue[] = [options.projectId];

  if (options.role !== undefined) {
    const normalizedRole = normalizeRoleName(options.role);
    conditions.push("role = ?");
    params.push(normalizedRole);
  }

  if (options.status !== undefined) {
    if (!(SESSION_STATUSES as readonly string[]).includes(options.status)) {
      throw new HoshinError(
        "INVALID_STATUS",
        `Invalid status "${options.status}".`,
        `Use one of: ${SESSION_STATUSES.join(", ")}.`,
      );
    }
    conditions.push("status = ?");
    params.push(options.status);
  }

  if (options.externalRef !== undefined) {
    const trimmedRef = options.externalRef.trim();
    if (trimmedRef) {
      conditions.push("external_ref = ?");
      params.push(trimmedRef);
    }
  }

  if (options.parentSessionId !== undefined) {
    const trimmedParent = options.parentSessionId.trim();
    if (trimmedParent) {
      const matchedParent = db
        .prepare(
          `SELECT id, session_id FROM sessions
           WHERE project_id = ? AND (id = ? OR session_id = ?)
           ORDER BY updated_at DESC LIMIT 1`,
        )
        .get(options.projectId, trimmedParent, trimmedParent) as
        | { id: string; session_id: string | null }
        | undefined;

      const candidates = new Set<string>([trimmedParent]);
      if (matchedParent) {
        candidates.add(matchedParent.id);
        if (matchedParent.session_id) {
          candidates.add(matchedParent.session_id);
        }
      }

      const candidateList = [...candidates];
      if (candidateList.length === 1) {
        conditions.push("parent_session_id = ?");
        params.push(candidateList[0]!);
      } else {
        const placeholders = candidateList.map(() => "?").join(", ");
        conditions.push(`parent_session_id IN (${placeholders})`);
        params.push(...candidateList);
      }
    }
  }

  if (options.harness !== undefined) {
    const trimmedHarness = options.harness.trim();
    if (trimmedHarness) {
      conditions.push("harness = ?");
      params.push(trimmedHarness);
    }
  }

  if (options.query !== undefined) {
    const trimmedQuery = options.query.trim();
    if (trimmedQuery) {
      const pattern = `%${escapeLikePattern(trimmedQuery)}%`;
      conditions.push(
        `(
          label LIKE ? ESCAPE '\\'
          OR COALESCE(summary, '') LIKE ? ESCAPE '\\'
          OR COALESCE(external_ref, '') LIKE ? ESCAPE '\\'
          OR role LIKE ? ESCAPE '\\'
          OR COALESCE(session_id, '') LIKE ? ESCAPE '\\'
          OR payload_json LIKE ? ESCAPE '\\'
        )`,
      );
      params.push(pattern, pattern, pattern, pattern, pattern, pattern);
    }
  }

  const whereClause = conditions.join(" AND ");
  const orderByClause = buildOrderByClause(sortBy, sortDir);

  const countRow = db
    .prepare(`SELECT COUNT(*) AS count FROM sessions WHERE ${whereClause}`)
    .get(...params) as { count: number };

  const rows = db
    .prepare(
      `SELECT * FROM sessions
       WHERE ${whereClause}
       ORDER BY ${orderByClause}
       LIMIT ?`,
    )
    .all(...params, limit) as unknown as SessionRow[];

  return {
    projectId: options.projectId,
    sessions: rows.map(mapSessionRow),
    totalMatched: Number(countRow.count),
    counts: getSessionCounts(db, options.projectId),
  };
}

function resolveTargetSessionRow(
  db: DatabaseSync,
  idInput: string,
  projectId: string | undefined,
  activePointer: SessionPointer | null,
): SessionRow {
  const trimmedId = idInput.trim();
  if (!trimmedId) {
    throw new HoshinError(
      "INVALID_SESSION_ID",
      "Session id is required.",
      "Pass a session UUID, a harness session_id, or 'current'.",
    );
  }

  if (trimmedId.toLowerCase() === "current") {
    if (!activePointer) {
      throw new HoshinError(
        "SESSION_NOT_AVAILABLE",
        "Cannot resolve 'current' session because no active session pointer was provided.",
        "Pass an explicit session id (from session_list) or provide the fallback session pointer.",
      );
    }

    if (projectId) {
      const row = db
        .prepare(
          `SELECT * FROM sessions
           WHERE project_id = ? AND harness = ? AND session_id = ?`,
        )
        .get(projectId, activePointer.harness, activePointer.session_id) as SessionRow | undefined;

      if (!row) {
        throw new HoshinError(
          "SESSION_NOT_FOUND",
          `Current session (${activePointer.harness}:${activePointer.session_id}) is not registered in project "${projectId}".`,
          "Call session_register first, or pass an explicit session id from session_list.",
        );
      }
      return row;
    }

    const rows = db
      .prepare(
        `SELECT * FROM sessions
         WHERE harness = ? AND session_id = ?`,
      )
      .all(activePointer.harness, activePointer.session_id) as unknown as SessionRow[];

    if (rows.length === 0) {
      throw new HoshinError(
        "SESSION_NOT_FOUND",
        `Current session (${activePointer.harness}:${activePointer.session_id}) is not registered.`,
        "Call session_register first, or pass an explicit session id from session_list.",
      );
    }
    if (rows.length > 1) {
      throw new HoshinError(
        "AMBIGUOUS_SESSION",
        `Current session (${activePointer.harness}:${activePointer.session_id}) is registered in multiple projects.`,
        "Pass projectId or an explicit Hoshin session UUID from session_list.",
      );
    }
    return rows[0]!;
  }

  const byUuid = db
    .prepare("SELECT * FROM sessions WHERE id = ?")
    .get(trimmedId) as SessionRow | undefined;
  if (byUuid) {
    if (projectId && byUuid.project_id !== projectId) {
      throw new HoshinError(
        "SESSION_NOT_FOUND",
        `Session "${trimmedId}" does not belong to project "${projectId}".`,
        "Call session_list to confirm the session id and projectId.",
      );
    }
    return byUuid;
  }

  const byHarnessRows = projectId
    ? (db
        .prepare("SELECT * FROM sessions WHERE project_id = ? AND session_id = ?")
        .all(projectId, trimmedId) as unknown as SessionRow[])
    : (db
        .prepare("SELECT * FROM sessions WHERE session_id = ?")
        .all(trimmedId) as unknown as SessionRow[]);

  if (byHarnessRows.length === 1) {
    return byHarnessRows[0]!;
  }
  if (byHarnessRows.length > 1) {
    throw new HoshinError(
      "AMBIGUOUS_SESSION",
      `Multiple registered sessions match harness session_id "${trimmedId}".`,
      "Pass projectId or the exact Hoshin session UUID from session_list.",
    );
  }

  throw new HoshinError(
    "SESSION_NOT_FOUND",
    `Session "${trimmedId}" was not found.`,
    "Call session_list to find a valid session id.",
  );
}

export function updateSession(
  db: DatabaseSync,
  input: UpdateSessionInput,
): UpdateSessionResult {
  if (input.projectId !== undefined) {
    assertProjectExists(db, input.projectId);
  }

  const hasChanges =
    input.status !== undefined ||
    input.summary !== undefined ||
    input.label !== undefined ||
    input.externalRef !== undefined ||
    input.parentSessionId !== undefined ||
    input.payload !== undefined;

  if (!hasChanges) {
    throw new HoshinError(
      "NO_CHANGES",
      "No session fields were provided to update.",
      "Provide at least one changed field (status, summary, label, externalRef, parentSessionId, or payload).",
    );
  }

  if (input.status !== undefined && !(SESSION_STATUSES as readonly string[]).includes(input.status)) {
    throw new HoshinError(
      "INVALID_STATUS",
      `Invalid status "${input.status}".`,
      `Use one of: ${SESSION_STATUSES.join(", ")}.`,
    );
  }

  if (input.label !== undefined) {
    const trimmedLabel = input.label.trim();
    const lowerLabel = trimmedLabel.toLowerCase();
    if (!trimmedLabel || RESERVED_LITERAL_LABELS.has(lowerLabel) || lowerLabel === "auto") {
      throw new HoshinError(
        "INVALID_LABEL",
        `Invalid session label "${input.label}".`,
        "Provide a non-empty descriptive label (reserved keywords 'auto', 'none', and 'unchanged' are not valid labels).",
      );
    }
  }

  const validatedPayload =
    input.payload !== undefined ? validatePayloadObject(input.payload) : undefined;
  const pointer = normalizeSessionPointer(input.session);

  db.exec("BEGIN IMMEDIATE");
  try {
    const existingRow = resolveTargetSessionRow(db, input.id, input.projectId, pointer);
    const existing = mapSessionRow(existingRow);

    const nextStatus: SessionStatus = input.status ?? existing.status;
    const nextLabel = input.label !== undefined ? input.label.trim() : existing.label;
    const nextSummary =
      input.summary !== undefined ? normalizeOptionalText(input.summary) : existing.summary;
    const nextExternalRef =
      input.externalRef !== undefined
        ? normalizeOptionalText(input.externalRef)
        : existing.externalRef;

    const nextParentSessionId =
      input.parentSessionId !== undefined
        ? resolveParentSessionValue(db, existing.projectId, input.parentSessionId)
        : existing.parentSessionId;

    if (
      nextParentSessionId !== null &&
      (nextParentSessionId === existing.id ||
        (existing.sessionId !== null && nextParentSessionId === existing.sessionId))
    ) {
      throw new HoshinError(
        "INVALID_PARENT_SESSION",
        "A session cannot be its own parent.",
        "Pass a different parent session ID or 'none'.",
      );
    }

    const nextPayload =
      validatedPayload !== undefined
        ? input.replacePayload
          ? validatedPayload
          : { ...existing.payload, ...validatedPayload }
        : existing.payload;

    const now = nowIso();
    db.prepare(
      `UPDATE sessions
       SET status = ?,
           label = ?,
           summary = ?,
           external_ref = ?,
           parent_session_id = ?,
           payload_json = ?,
           updated_at = ?
       WHERE id = ?`,
    ).run(
      nextStatus,
      nextLabel,
      nextSummary,
      nextExternalRef,
      nextParentSessionId,
      JSON.stringify(nextPayload),
      now,
      existing.id,
    );

    db.exec("COMMIT");

    const updated = getSessionById(db, existing.id);
    if (!updated) {
      throw new HoshinError("INTERNAL_ERROR", "Updated session could not be loaded.");
    }

    return {
      projectId: updated.projectId,
      session: updated,
    };
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // Ignore rollback error if transaction was already closed.
    }
    throw error;
  }
}
