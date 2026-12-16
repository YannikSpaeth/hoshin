import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { normalizeIdentifier } from "./paths.ts";

export const STATE_KINDS = ["open", "parked", "closed"] as const;
export type StateKind = (typeof STATE_KINDS)[number];

export const DEFAULT_STATE_IDS = {
  open: "00000000-0000-4000-8000-000000000001",
  parked: "00000000-0000-4000-8000-000000000002",
  done: "00000000-0000-4000-8000-000000000003",
  dropped: "00000000-0000-4000-8000-000000000004",
} as const;

export const PROPOSAL_STATE_IDS = {
  raw: "00000000-0000-4000-8000-000000000005",
  needs_info: "00000000-0000-4000-8000-000000000006",
  ready: "00000000-0000-4000-8000-000000000007",
  rejected: "00000000-0000-4000-8000-000000000008",
  promoted: "00000000-0000-4000-8000-000000000009",
} as const;

export interface State {
  readonly id: string;
  readonly projectId: string | null;
  readonly name: string;
  readonly kind: StateKind;
  readonly sortOrder: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateStateInput {
  readonly name: string;
  readonly kind: StateKind;
  readonly projectId?: string | null;
  readonly sortOrder?: number;
}

export interface ListStatesOptions {
  readonly projectId?: string;
  readonly kind?: StateKind;
  readonly includeGlobal?: boolean;
}

interface StateRow {
  id: string;
  project_id: string | null;
  name: string;
  kind: StateKind;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

function mapStateRow(row: StateRow): State {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    kind: row.kind,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function assertValidStateKind(kind: string): asserts kind is StateKind {
  if (!(STATE_KINDS as readonly string[]).includes(kind)) {
    throw new Error(
      `Invalid state kind "${kind}": expected one of ${STATE_KINDS.join(", ")}.`,
    );
  }
}

export function createState(db: DatabaseSync, input: CreateStateInput): State {
  assertValidStateKind(input.kind);
  const name = normalizeIdentifier(input.name, "state name");
  const projectId = input.projectId ?? null;
  const sortOrder = input.sortOrder ?? 0;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO states (id, project_id, name, kind, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, projectId, name, input.kind, sortOrder, now, now);

  return {
    id,
    projectId,
    name,
    kind: input.kind,
    sortOrder,
    createdAt: now,
    updatedAt: now,
  };
}

export function listStates(
  db: DatabaseSync,
  options: ListStatesOptions = {},
): State[] {
  const conditions: string[] = [];
  const params: string[] = [];

  if (options.projectId) {
    const includeGlobal = options.includeGlobal ?? true;
    if (includeGlobal) {
      conditions.push("(project_id IS NULL OR project_id = ?)");
      params.push(options.projectId);
    } else {
      conditions.push("project_id = ?");
      params.push(options.projectId);
    }
  } else {
    conditions.push("project_id IS NULL");
  }

  if (options.kind) {
    assertValidStateKind(options.kind);
    conditions.push("kind = ?");
    params.push(options.kind);
  }

  const sql = `
    SELECT id, project_id, name, kind, sort_order, created_at, updated_at
    FROM states
    WHERE ${conditions.join(" AND ")}
    ORDER BY sort_order ASC, name ASC
  `;

  const rows = db.prepare(sql).all(...params) as unknown as StateRow[];
  return rows.map(mapStateRow);
}

export function getStateByName(
  db: DatabaseSync,
  name: string,
  projectId?: string,
): State | null {
  const normalized = normalizeIdentifier(name, "state name");

  if (projectId) {
    const projectRow = db
      .prepare(
        `SELECT id, project_id, name, kind, sort_order, created_at, updated_at
         FROM states
         WHERE project_id = ? AND name = ?`,
      )
      .get(projectId, normalized) as unknown as StateRow | undefined;

    if (projectRow) {
      return mapStateRow(projectRow);
    }
  }

  const globalRow = db
    .prepare(
      `SELECT id, project_id, name, kind, sort_order, created_at, updated_at
       FROM states
       WHERE project_id IS NULL AND name = ?`,
    )
    .get(normalized) as unknown as StateRow | undefined;

  return globalRow ? mapStateRow(globalRow) : null;
}
