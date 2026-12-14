import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { normalizeIdentifier } from "./paths.ts";

export interface Tag {
  readonly id: string;
  readonly projectId: string | null;
  readonly name: string;
  readonly description: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateTagInput {
  readonly name: string;
  readonly projectId?: string | null;
  readonly description?: string | null;
}

export interface ListTagsOptions {
  readonly projectId?: string;
  readonly includeGlobal?: boolean;
}

interface TagRow {
  id: string;
  project_id: string | null;
  name: string;
  description: string | null;
  created_at: string;
  updated_at: string;
}

function mapTagRow(row: TagRow): Tag {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createTag(db: DatabaseSync, input: CreateTagInput): Tag {
  const name = normalizeIdentifier(input.name, "tag name");
  const projectId = input.projectId ?? null;
  const description = input.description ?? null;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO tags (id, project_id, name, description, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, projectId, name, description, now, now);

  return {
    id,
    projectId,
    name,
    description,
    createdAt: now,
    updatedAt: now,
  };
}

export function listTags(db: DatabaseSync, options: ListTagsOptions = {}): Tag[] {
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

  const sql = `
    SELECT id, project_id, name, description, created_at, updated_at
    FROM tags
    WHERE ${conditions.join(" AND ")}
    ORDER BY name ASC
  `;

  const rows = db.prepare(sql).all(...params) as unknown as TagRow[];
  return rows.map(mapTagRow);
}

export function getTagByName(
  db: DatabaseSync,
  name: string,
  projectId?: string,
): Tag | null {
  const normalized = normalizeIdentifier(name, "tag name");

  if (projectId) {
    const projectRow = db
      .prepare(
        `SELECT id, project_id, name, description, created_at, updated_at
         FROM tags
         WHERE project_id = ? AND name = ?`,
      )
      .get(projectId, normalized) as unknown as TagRow | undefined;

    if (projectRow) {
      return mapTagRow(projectRow);
    }
  }

  const globalRow = db
    .prepare(
      `SELECT id, project_id, name, description, created_at, updated_at
       FROM tags
       WHERE project_id IS NULL AND name = ?`,
    )
    .get(normalized) as unknown as TagRow | undefined;

  return globalRow ? mapTagRow(globalRow) : null;
}

export function deleteTag(db: DatabaseSync, id: string): boolean {
  const result = db.prepare("DELETE FROM tags WHERE id = ?").run(id);
  return Number(result.changes) > 0;
}
