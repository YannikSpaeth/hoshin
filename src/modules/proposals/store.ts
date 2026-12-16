import crypto from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import {
  createState,
  createTag,
  getProjectById,
  getStateByName,
  getTagByName,
  HoshinError,
  listStates,
  normalizeIdentifier,
  normalizeSessionPointer,
  STATE_KINDS,
  type SessionPointer,
  type State,
  type StateKind,
} from "../../core/index.ts";

export type ProposalPayload = Record<string, unknown>;

export const PROPOSAL_SEARCH_FIELDS = [
  "title",
  "summary",
  "reason",
  "external_ref",
  "payload",
  "tags",
] as const;

export type ProposalSearchField = (typeof PROPOSAL_SEARCH_FIELDS)[number];

export interface ProposalSessionLink {
  readonly harness: string;
  readonly session_id: string;
  readonly linkedAt: string;
}

export interface ProposalSummary {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly summary: string;
  readonly state: string;
  readonly stateKind: StateKind;
  readonly tags: readonly string[];
  readonly reason: string | null;
  readonly externalRef: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ProposalDetail extends ProposalSummary {
  readonly payload: ProposalPayload;
  readonly sessions: readonly ProposalSessionLink[];
}

export interface ProposalCounts {
  readonly open: number;
  readonly parked: number;
  readonly closed: number;
  readonly total: number;
}

export interface CreateProposalInput {
  readonly projectId: string;
  readonly title: string;
  readonly summary: string;
  readonly state: string;
  readonly tags?: readonly string[];
  readonly reason?: string | null;
  readonly externalRef?: string | null;
  readonly payload?: ProposalPayload;
  readonly session?: SessionPointer | null;
}

export interface UpdateProposalInput {
  readonly id: string;
  readonly title?: string;
  readonly summary?: string;
  readonly state?: string;
  readonly tags?: readonly string[];
  readonly addTags?: readonly string[];
  readonly removeTags?: readonly string[];
  readonly reason?: string | null;
  readonly externalRef?: string | null;
  readonly payload?: ProposalPayload;
  readonly replacePayload?: boolean;
  readonly session?: SessionPointer | null;
}

export interface ListProposalsOptions {
  readonly projectId: string;
  readonly state?: string;
  readonly stateKind?: StateKind;
  readonly includeAll?: boolean;
  readonly tags?: readonly string[];
  readonly externalRef?: string;
  readonly limit?: number;
}

export interface ListProposalsResult {
  readonly projectId: string;
  readonly proposals: readonly ProposalSummary[];
  readonly counts: ProposalCounts;
}

export interface SearchProposalsOptions {
  readonly projectId: string;
  readonly query?: string;
  readonly fields?: readonly ProposalSearchField[];
  readonly state?: string;
  readonly stateKind?: StateKind;
  readonly tags?: readonly string[];
  readonly externalRef?: string;
  readonly limit?: number;
}

export interface SearchProposalsResult {
  readonly projectId: string;
  readonly proposals: readonly ProposalSummary[];
  readonly totalMatched: number;
  readonly counts: ProposalCounts;
}

export interface CreateExplicitStateInput {
  readonly name: string;
  readonly kind: StateKind;
  readonly projectId: string | null;
  readonly sortOrder?: number;
}

interface ProposalSummaryRow {
  id: string;
  project_id: string;
  title: string;
  summary: string;
  state_id: string;
  state_name: string;
  state_kind: StateKind;
  reason: string | null;
  external_ref: string | null;
  created_at: string;
  updated_at: string;
}

interface ProposalRow extends ProposalSummaryRow {
  payload_json: string;
}

interface ProposalTagRow {
  proposal_id: string;
  tag_name: string;
}

interface ProposalSessionRow {
  harness: string;
  session_id: string;
  created_at: string;
}

interface CountRow {
  kind: StateKind;
  count: number;
}

function assertPlainObject(value: unknown, label: string): asserts value is ProposalPayload {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new HoshinError(
      "INVALID_PAYLOAD",
      `${label} must be a JSON object.`,
      'Pass a plain JSON object such as {"notes": "..."}.',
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

function normalizeRequiredText(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new HoshinError(
      "INVALID_INPUT",
      `${label} must be a non-empty string.`,
      `Provide a non-empty ${label}.`,
    );
  }
  return trimmed;
}

function copyPayloadObject(source: ProposalPayload): ProposalPayload {
  const target = Object.create(null) as ProposalPayload;
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined) {
      Object.defineProperty(target, key, {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  }
  return target;
}

function mergePayloadObject(
  existing: ProposalPayload,
  patch: ProposalPayload,
): ProposalPayload {
  const merged = copyPayloadObject(existing);
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      delete merged[key];
    } else if (value !== undefined) {
      Object.defineProperty(merged, key, {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  }
  return merged;
}

function parsePayloadJson(raw: string): ProposalPayload {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as ProposalPayload;
    }
    return {};
  } catch {
    return {};
  }
}

function clampLimit(limit: number | undefined, defaultLimit: number): number {
  if (limit === undefined) {
    return defaultLimit;
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new HoshinError(
      "INVALID_INPUT",
      `limit must be an integer between 1 and 200 (received ${String(limit)}).`,
      "Pass a limit between 1 and 200.",
    );
  }
  return limit;
}

function escapeLikePattern(text: string): string {
  return text.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function normalizeTagList(tags: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const raw of tags) {
    unique.add(normalizeIdentifier(raw, "tag name"));
  }
  return [...unique];
}

function ensureProjectExists(db: DatabaseSync, projectId: string): void {
  const project = getProjectById(db, projectId);
  if (!project) {
    throw new HoshinError(
      "PROJECT_NOT_FOUND",
      `Project "${projectId}" does not exist.`,
      "Call project_list or project_resolve to get a valid projectId.",
    );
  }
}

function resolveStateOrThrow(db: DatabaseSync, stateName: string, projectId: string): State {
  const normalized = normalizeIdentifier(stateName, "state name");
  const requiredKind = REQUIRED_STATE_KINDS.get(normalized);
  let state = getStateByName(db, normalized, projectId);

  if (state && requiredKind && state.kind !== requiredKind && state.projectId !== null) {
    const globalFallback = getStateByName(db, normalized);
    if (globalFallback && globalFallback.kind === requiredKind) {
      state = globalFallback;
    }
  }

  if (!state) {
    const available = listStates(db, { projectId })
      .map((s) => `${s.name} (${s.kind})`)
      .join(", ");
    throw new HoshinError(
      "STATE_NOT_FOUND",
      `State "${normalized}" does not exist for this project.`,
      `Use one of [${available}], or create a custom state explicitly with state_create.`,
    );
  }
  return state;
}

const REQUIRED_STATE_KINDS = new Map<string, StateKind>([
  ["promoted", "closed"],
  ["rejected", "closed"],
  ["parked", "parked"],
]);

function assertValidReservedStateKind(stateName: string, stateKind: StateKind): void {
  const requiredKind = REQUIRED_STATE_KINDS.get(stateName);
  if (requiredKind && stateKind !== requiredKind) {
    throw new HoshinError(
      "INVALID_STATE_KIND",
      `State "${stateName}" must have kind "${requiredKind}" (found "${stateKind}").`,
      `Use kind "${requiredKind}" for "${stateName}", or choose a different state name.`,
    );
  }
}

function validateStateRequirements(
  stateName: string,
  stateKind: StateKind,
  reason: string | null,
  externalRef: string | null,
): void {
  assertValidReservedStateKind(stateName, stateKind);

  if (stateName === "promoted" && !externalRef) {
    throw new HoshinError(
      "EXTERNAL_REF_REQUIRED",
      'Moving a proposal to "promoted" requires an externalRef (for example "gh#42").',
      "Pass externalRef with the external ticket ID or link.",
    );
  }

  if (stateName === "rejected" && !reason) {
    throw new HoshinError(
      "REASON_REQUIRED",
      'Moving a proposal to "rejected" requires a reason.',
      "Pass a short reason explaining why the proposal was rejected.",
    );
  }
}

function ensureTagForProject(db: DatabaseSync, rawName: string, projectId: string): string {
  const normalized = normalizeIdentifier(rawName, "tag name");
  const existing = getTagByName(db, normalized, projectId);
  if (existing) {
    return existing.id;
  }
  const created = createTag(db, { name: normalized, projectId });
  return created.id;
}

function loadTagsForProposals(
  db: DatabaseSync,
  proposalIds: readonly string[],
): Map<string, string[]> {
  const map = new Map<string, string[]>();
  if (proposalIds.length === 0) {
    return map;
  }

  const placeholders = proposalIds.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `SELECT pt.proposal_id, t.name AS tag_name
       FROM proposal_tags pt
       JOIN tags t ON t.id = pt.tag_id
       WHERE pt.proposal_id IN (${placeholders})
       ORDER BY t.name ASC`,
    )
    .all(...proposalIds) as unknown as ProposalTagRow[];

  for (const row of rows) {
    const existing = map.get(row.proposal_id) ?? [];
    existing.push(row.tag_name);
    map.set(row.proposal_id, existing);
  }

  return map;
}

function loadSessionsForProposal(db: DatabaseSync, proposalId: string): ProposalSessionLink[] {
  const rows = db
    .prepare(
      `SELECT harness, session_id, created_at
       FROM proposal_sessions
       WHERE proposal_id = ?
       ORDER BY created_at ASC, harness ASC, session_id ASC`,
    )
    .all(proposalId) as unknown as ProposalSessionRow[];

  return rows.map((row) => ({
    harness: row.harness,
    session_id: row.session_id,
    linkedAt: row.created_at,
  }));
}

function mapSummaryRow(row: ProposalSummaryRow, tags: readonly string[]): ProposalSummary {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    summary: row.summary,
    state: row.state_name,
    stateKind: row.state_kind,
    tags,
    reason: row.reason,
    externalRef: row.external_ref,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getProposalCounts(db: DatabaseSync, projectId: string): ProposalCounts {
  const rows = db
    .prepare(
      `SELECT s.kind AS kind, COUNT(*) AS count
       FROM proposals p
       JOIN states s ON s.id = p.state_id
       WHERE p.project_id = ?
       GROUP BY s.kind`,
    )
    .all(projectId) as unknown as CountRow[];

  let open = 0;
  let parked = 0;
  let closed = 0;

  for (const row of rows) {
    if (row.kind === "open") {
      open = Number(row.count);
    } else if (row.kind === "parked") {
      parked = Number(row.count);
    } else if (row.kind === "closed") {
      closed = Number(row.count);
    }
  }

  return {
    open,
    parked,
    closed,
    total: open + parked + closed,
  };
}

export function linkProposalSession(
  db: DatabaseSync,
  proposalId: string,
  session: SessionPointer | null | undefined,
): boolean {
  const normalized = normalizeSessionPointer(session);
  if (!normalized) {
    return false;
  }

  const now = new Date().toISOString();
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO proposal_sessions (id, proposal_id, harness, session_id, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(crypto.randomUUID(), proposalId, normalized.harness, normalized.session_id, now);

  return Number(result.changes) > 0;
}

export function createExplicitState(db: DatabaseSync, input: CreateExplicitStateInput): State {
  if (!(STATE_KINDS as readonly string[]).includes(input.kind)) {
    throw new HoshinError(
      "INVALID_STATE_KIND",
      `Invalid state kind "${String(input.kind)}".`,
      `Use one of: ${STATE_KINDS.join(", ")}.`,
    );
  }

  if (input.projectId !== null) {
    ensureProjectExists(db, input.projectId);
  }

  const normalizedName = normalizeIdentifier(input.name, "state name");
  assertValidReservedStateKind(normalizedName, input.kind);

  const duplicate =
    input.projectId === null
      ? db
          .prepare("SELECT id FROM states WHERE project_id IS NULL AND name = ?")
          .get(normalizedName)
      : db
          .prepare("SELECT id FROM states WHERE project_id = ? AND name = ?")
          .get(input.projectId, normalizedName);

  if (duplicate) {
    const scopeLabel = input.projectId === null ? "global scope" : `project "${input.projectId}"`;
    throw new HoshinError(
      "STATE_ALREADY_EXISTS",
      `State "${normalizedName}" already exists in ${scopeLabel}.`,
      "Use the existing state name or choose a different name.",
    );
  }

  return createState(db, {
    name: normalizedName,
    kind: input.kind,
    projectId: input.projectId,
    ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
  });
}

export function createProposal(db: DatabaseSync, input: CreateProposalInput): ProposalDetail {
  ensureProjectExists(db, input.projectId);

  const title = normalizeRequiredText(input.title, "title");
  const summary = normalizeRequiredText(input.summary, "summary");
  const state = resolveStateOrThrow(db, input.state, input.projectId);
  const reason = normalizeOptionalText(input.reason);
  const externalRef = normalizeOptionalText(input.externalRef);

  validateStateRequirements(state.name, state.kind, reason, externalRef);

  let payload: ProposalPayload = {};
  if (input.payload !== undefined) {
    assertPlainObject(input.payload, "payload");
    payload = copyPayloadObject(input.payload);
  }

  const normalizedTags = input.tags ? normalizeTagList(input.tags) : [];
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      `INSERT INTO proposals (
         id, project_id, title, summary, state_id, reason, external_ref, payload_json, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      input.projectId,
      title,
      summary,
      state.id,
      reason,
      externalRef,
      JSON.stringify(payload),
      now,
      now,
    );

    const insertTagLink = db.prepare(
      `INSERT OR IGNORE INTO proposal_tags (proposal_id, tag_id, created_at)
       VALUES (?, ?, ?)`,
    );
    for (const tagName of normalizedTags) {
      const tagId = ensureTagForProject(db, tagName, input.projectId);
      insertTagLink.run(id, tagId, now);
    }

    linkProposalSession(db, id, input.session);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  const created = getProposalById(db, id);
  if (!created) {
    throw new HoshinError("INTERNAL_ERROR", "Proposal was created but could not be reloaded.");
  }
  return created;
}

function getProposalRowById(db: DatabaseSync, id: string): ProposalRow | undefined {
  return db
    .prepare(
      `SELECT
         p.id,
         p.project_id,
         p.title,
         p.summary,
         p.state_id,
         s.name AS state_name,
         s.kind AS state_kind,
         p.reason,
         p.external_ref,
         p.payload_json,
         p.created_at,
         p.updated_at
       FROM proposals p
       JOIN states s ON s.id = p.state_id
       WHERE p.id = ?`,
    )
    .get(id) as unknown as ProposalRow | undefined;
}

export function getProposalById(db: DatabaseSync, id: string): ProposalDetail | null {
  const row = getProposalRowById(db, id);
  if (!row) {
    return null;
  }

  const tagsMap = loadTagsForProposals(db, [row.id]);
  const sessions = loadSessionsForProposal(db, row.id);

  return {
    ...mapSummaryRow(row, tagsMap.get(row.id) ?? []),
    payload: parsePayloadJson(row.payload_json),
    sessions,
  };
}

export function updateProposal(db: DatabaseSync, input: UpdateProposalInput): ProposalDetail {
  if (input.replacePayload && input.payload === undefined) {
    throw new HoshinError(
      "INVALID_INPUT",
      "replacePayload: true requires a payload object.",
      "Pass payload: {} to clear all keys, or omit replacePayload.",
    );
  }

  if (input.tags !== undefined && (input.addTags !== undefined || input.removeTags !== undefined)) {
    throw new HoshinError(
      "INVALID_INPUT",
      "Cannot combine 'tags' (full replacement) with 'addTags' or 'removeTags'.",
      "Use either 'tags' to replace the tag list, or 'addTags'/'removeTags' for incremental changes.",
    );
  }

  if (input.payload !== undefined) {
    assertPlainObject(input.payload, "payload");
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    const existingRow = getProposalRowById(db, input.id);
    if (!existingRow) {
      throw new HoshinError(
        "PROPOSAL_NOT_FOUND",
        `Proposal "${input.id}" was not found.`,
        "Call proposal_list or proposal_search to find a valid proposal id.",
      );
    }

    const existingPayload = parsePayloadJson(existingRow.payload_json);
    const nextTitle =
      input.title !== undefined
        ? normalizeRequiredText(input.title, "title")
        : existingRow.title;
    const nextSummary =
      input.summary !== undefined
        ? normalizeRequiredText(input.summary, "summary")
        : existingRow.summary;
    const resolvedState =
      input.state !== undefined
        ? resolveStateOrThrow(db, input.state, existingRow.project_id)
        : null;
    const nextStateId = resolvedState ? resolvedState.id : existingRow.state_id;
    const nextStateName = resolvedState ? resolvedState.name : existingRow.state_name;
    const nextStateKind = resolvedState ? resolvedState.kind : existingRow.state_kind;
    const nextReason =
      input.reason !== undefined ? normalizeOptionalText(input.reason) : existingRow.reason;
    const nextExternalRef =
      input.externalRef !== undefined
        ? normalizeOptionalText(input.externalRef)
        : existingRow.external_ref;

    validateStateRequirements(nextStateName, nextStateKind, nextReason, nextExternalRef);

    let nextPayload: ProposalPayload = existingPayload;
    if (input.payload !== undefined) {
      nextPayload = input.replacePayload
        ? copyPayloadObject(input.payload)
        : mergePayloadObject(existingPayload, input.payload);
    }

    const now = new Date().toISOString();

    db.prepare(
      `UPDATE proposals
       SET title = ?,
           summary = ?,
           state_id = ?,
           reason = ?,
           external_ref = ?,
           payload_json = ?,
           updated_at = ?
       WHERE id = ?`,
    ).run(
      nextTitle,
      nextSummary,
      nextStateId,
      nextReason,
      nextExternalRef,
      JSON.stringify(nextPayload),
      now,
      existingRow.id,
    );

    if (input.tags !== undefined) {
      const targetTags = normalizeTagList(input.tags);
      db.prepare("DELETE FROM proposal_tags WHERE proposal_id = ?").run(existingRow.id);
      const insertLink = db.prepare(
        `INSERT OR IGNORE INTO proposal_tags (proposal_id, tag_id, created_at)
         VALUES (?, ?, ?)`,
      );
      for (const tagName of targetTags) {
        const tagId = ensureTagForProject(db, tagName, existingRow.project_id);
        insertLink.run(existingRow.id, tagId, now);
      }
    } else {
      if (input.removeTags && input.removeTags.length > 0) {
        const toRemove = normalizeTagList(input.removeTags);
        const placeholders = toRemove.map(() => "?").join(", ");
        db.prepare(
          `DELETE FROM proposal_tags
           WHERE proposal_id = ?
             AND tag_id IN (
               SELECT id FROM tags
               WHERE name IN (${placeholders})
                 AND (project_id IS NULL OR project_id = ?)
             )`,
        ).run(existingRow.id, ...toRemove, existingRow.project_id);
      }

      if (input.addTags && input.addTags.length > 0) {
        const existingLinkedNames = new Set(
          loadTagsForProposals(db, [existingRow.id]).get(existingRow.id) ?? [],
        );
        const toAdd = normalizeTagList(input.addTags);
        const insertLink = db.prepare(
          `INSERT OR IGNORE INTO proposal_tags (proposal_id, tag_id, created_at)
           VALUES (?, ?, ?)`,
        );
        for (const tagName of toAdd) {
          if (existingLinkedNames.has(tagName)) {
            continue;
          }
          const tagId = ensureTagForProject(db, tagName, existingRow.project_id);
          insertLink.run(existingRow.id, tagId, now);
          existingLinkedNames.add(tagName);
        }
      }
    }

    linkProposalSession(db, existingRow.id, input.session);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  const updated = getProposalById(db, input.id);
  if (!updated) {
    throw new HoshinError("INTERNAL_ERROR", "Proposal was updated but could not be reloaded.");
  }
  return updated;
}

function appendCommonFilters(
  conditions: string[],
  params: SQLInputValue[],
  filters: {
    readonly state?: string;
    readonly stateKind?: StateKind;
    readonly tags?: readonly string[];
    readonly externalRef?: string;
  },
): void {
  if (filters.state !== undefined) {
    const normalized = normalizeIdentifier(filters.state, "state name");
    conditions.push("s.name = ?");
    params.push(normalized);
  }

  if (filters.stateKind !== undefined) {
    if (!(STATE_KINDS as readonly string[]).includes(filters.stateKind)) {
      throw new HoshinError(
        "INVALID_STATE_KIND",
        `Invalid stateKind "${String(filters.stateKind)}".`,
        `Use one of: ${STATE_KINDS.join(", ")}.`,
      );
    }
    conditions.push("s.kind = ?");
    params.push(filters.stateKind);
  }

  if (filters.externalRef !== undefined) {
    const trimmed = filters.externalRef.trim();
    if (trimmed) {
      conditions.push("p.external_ref = ?");
      params.push(trimmed);
    }
  }

  if (filters.tags && filters.tags.length > 0) {
    const normalizedTags = normalizeTagList(filters.tags);
    for (const tagName of normalizedTags) {
      conditions.push(
        `EXISTS (
           SELECT 1
           FROM proposal_tags pt
           JOIN tags t ON t.id = pt.tag_id
           WHERE pt.proposal_id = p.id AND t.name = ?
         )`,
      );
      params.push(tagName);
    }
  }
}

export function listProposals(
  db: DatabaseSync,
  options: ListProposalsOptions,
): ListProposalsResult {
  ensureProjectExists(db, options.projectId);

  const limit = clampLimit(options.limit, 50);
  const conditions: string[] = ["p.project_id = ?"];
  const params: SQLInputValue[] = [options.projectId];

  const hasExplicitStateFilter =
    options.state !== undefined || options.stateKind !== undefined || options.includeAll === true;

  if (!hasExplicitStateFilter) {
    conditions.push("s.kind = 'open'");
  }

  appendCommonFilters(conditions, params, {
    ...(options.state !== undefined ? { state: options.state } : {}),
    ...(options.stateKind !== undefined ? { stateKind: options.stateKind } : {}),
    ...(options.tags !== undefined ? { tags: options.tags } : {}),
    ...(options.externalRef !== undefined ? { externalRef: options.externalRef } : {}),
  });

  const rows = db
    .prepare(
      `SELECT
         p.id,
         p.project_id,
         p.title,
         p.summary,
         p.state_id,
         s.name AS state_name,
         s.kind AS state_kind,
         p.reason,
         p.external_ref,
         p.created_at,
         p.updated_at
       FROM proposals p
       JOIN states s ON s.id = p.state_id
       WHERE ${conditions.join(" AND ")}
       ORDER BY s.sort_order ASC, p.updated_at DESC
       LIMIT ?`,
    )
    .all(...params, limit) as unknown as ProposalSummaryRow[];

  const tagsMap = loadTagsForProposals(
    db,
    rows.map((r) => r.id),
  );

  return {
    projectId: options.projectId,
    proposals: rows.map((row) => mapSummaryRow(row, tagsMap.get(row.id) ?? [])),
    counts: getProposalCounts(db, options.projectId),
  };
}

export function searchProposals(
  db: DatabaseSync,
  options: SearchProposalsOptions,
): SearchProposalsResult {
  ensureProjectExists(db, options.projectId);

  const limit = clampLimit(options.limit, 20);
  const conditions: string[] = ["p.project_id = ?"];
  const params: SQLInputValue[] = [options.projectId];

  appendCommonFilters(conditions, params, {
    ...(options.state !== undefined ? { state: options.state } : {}),
    ...(options.stateKind !== undefined ? { stateKind: options.stateKind } : {}),
    ...(options.tags !== undefined ? { tags: options.tags } : {}),
    ...(options.externalRef !== undefined ? { externalRef: options.externalRef } : {}),
  });

  const trimmedQuery = options.query?.trim();
  if (trimmedQuery) {
    const requestedFields =
      options.fields && options.fields.length > 0 ? options.fields : PROPOSAL_SEARCH_FIELDS;

    for (const field of requestedFields) {
      if (!(PROPOSAL_SEARCH_FIELDS as readonly string[]).includes(field)) {
        throw new HoshinError(
          "INVALID_SEARCH_FIELD",
          `Invalid search field "${String(field)}".`,
          `Use one or more of: ${PROPOSAL_SEARCH_FIELDS.join(", ")}.`,
        );
      }
    }

    const pattern = `%${escapeLikePattern(trimmedQuery)}%`;
    const fieldClauses: string[] = [];

    for (const field of new Set(requestedFields)) {
      if (field === "title") {
        fieldClauses.push("p.title LIKE ? ESCAPE '\\'");
        params.push(pattern);
      } else if (field === "summary") {
        fieldClauses.push("p.summary LIKE ? ESCAPE '\\'");
        params.push(pattern);
      } else if (field === "reason") {
        fieldClauses.push("COALESCE(p.reason, '') LIKE ? ESCAPE '\\'");
        params.push(pattern);
      } else if (field === "external_ref") {
        fieldClauses.push("COALESCE(p.external_ref, '') LIKE ? ESCAPE '\\'");
        params.push(pattern);
      } else if (field === "payload") {
        fieldClauses.push("p.payload_json LIKE ? ESCAPE '\\'");
        params.push(pattern);
      } else if (field === "tags") {
        fieldClauses.push(
          `EXISTS (
             SELECT 1
             FROM proposal_tags pt
             JOIN tags t ON t.id = pt.tag_id
             WHERE pt.proposal_id = p.id AND t.name LIKE ? ESCAPE '\\'
           )`,
        );
        params.push(pattern);
      }
    }

    if (fieldClauses.length > 0) {
      conditions.push(`(${fieldClauses.join(" OR ")})`);
    }
  }

  const whereSql = conditions.join(" AND ");

  const totalRow = db
    .prepare(
      `SELECT COUNT(*) AS count
       FROM proposals p
       JOIN states s ON s.id = p.state_id
       WHERE ${whereSql}`,
    )
    .get(...params) as unknown as { count: number };

  const rows = db
    .prepare(
      `SELECT
         p.id,
         p.project_id,
         p.title,
         p.summary,
         p.state_id,
         s.name AS state_name,
         s.kind AS state_kind,
         p.reason,
         p.external_ref,
         p.created_at,
         p.updated_at
       FROM proposals p
       JOIN states s ON s.id = p.state_id
       WHERE ${whereSql}
       ORDER BY p.updated_at DESC
       LIMIT ?`,
    )
    .all(...params, limit) as unknown as ProposalSummaryRow[];

  const tagsMap = loadTagsForProposals(
    db,
    rows.map((r) => r.id),
  );

  return {
    projectId: options.projectId,
    proposals: rows.map((row) => mapSummaryRow(row, tagsMap.get(row.id) ?? [])),
    totalMatched: Number(totalRow.count),
    counts: getProposalCounts(db, options.projectId),
  };
}
