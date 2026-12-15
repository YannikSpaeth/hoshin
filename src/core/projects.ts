import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { normalizeLocalPath, normalizeProjectSlug } from "./paths.ts";

export interface Project {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly description: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ProjectPath {
  readonly id: string;
  readonly projectId: string;
  readonly path: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateProjectInput {
  readonly name: string;
  readonly slug?: string;
  readonly description?: string | null;
}

export type ProjectResolutionSource = "explicit" | "path_mapping" | "fallback";

export interface ResolveProjectOptions {
  readonly project?: string;
  readonly cwd?: string;
  readonly autoCreate?: boolean;
  readonly platform?: NodeJS.Platform;
}

export interface ResolvedProject {
  readonly project: Project;
  readonly source: ProjectResolutionSource;
  readonly created: boolean;
}

interface ProjectRow {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  created_at: string;
  updated_at: string;
}

interface ProjectPathRow {
  id: string;
  project_id: string;
  path: string;
  created_at: string;
  updated_at: string;
}

function mapProjectRow(row: ProjectRow): Project {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapProjectPathRow(row: ProjectPathRow): ProjectPath {
  return {
    id: row.id,
    projectId: row.project_id,
    path: row.path,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function findGitRoot(startDir: string): string | null {
  let current = path.resolve(startDir);

  while (true) {
    if (fs.existsSync(path.join(current, ".git"))) {
      return current;
    }

    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

export function createProject(db: DatabaseSync, input: CreateProjectInput): Project {
  const name = input.name.trim();
  if (!name) {
    throw new Error("Project name must be a non-empty string.");
  }

  const slug = normalizeProjectSlug(input.slug ?? name);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const description = input.description ?? null;

  db.prepare(
    `INSERT INTO projects (id, slug, name, description, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, slug, name, description, now, now);

  return {
    id,
    slug,
    name,
    description,
    createdAt: now,
    updatedAt: now,
  };
}

export function getProjectById(db: DatabaseSync, id: string): Project | null {
  const row = db
    .prepare(
      "SELECT id, slug, name, description, created_at, updated_at FROM projects WHERE id = ?",
    )
    .get(id) as unknown as ProjectRow | undefined;

  return row ? mapProjectRow(row) : null;
}

export function getProjectBySlug(db: DatabaseSync, slug: string): Project | null {
  const normalized = normalizeProjectSlug(slug);
  const row = db
    .prepare(
      "SELECT id, slug, name, description, created_at, updated_at FROM projects WHERE slug = ?",
    )
    .get(normalized) as unknown as ProjectRow | undefined;

  return row ? mapProjectRow(row) : null;
}

export function listProjects(db: DatabaseSync): Project[] {
  const rows = db
    .prepare(
      "SELECT id, slug, name, description, created_at, updated_at FROM projects ORDER BY slug ASC",
    )
    .all() as unknown as ProjectRow[];

  return rows.map(mapProjectRow);
}

export function mapProjectPath(
  db: DatabaseSync,
  projectId: string,
  localPath: string,
  platform: NodeJS.Platform = process.platform,
): ProjectPath {
  const normalizedPath = normalizeLocalPath(localPath, platform);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO project_paths (id, project_id, path, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(path) DO UPDATE SET
       project_id = excluded.project_id,
       updated_at = excluded.updated_at`,
  ).run(id, projectId, normalizedPath, now, now);

  const row = db
    .prepare(
      "SELECT id, project_id, path, created_at, updated_at FROM project_paths WHERE path = ?",
    )
    .get(normalizedPath) as unknown as ProjectPathRow;

  return mapProjectPathRow(row);
}

export function listProjectPaths(db: DatabaseSync, projectId: string): ProjectPath[] {
  const rows = db
    .prepare(
      "SELECT id, project_id, path, created_at, updated_at FROM project_paths WHERE project_id = ? ORDER BY path ASC",
    )
    .all(projectId) as unknown as ProjectPathRow[];

  return rows.map(mapProjectPathRow);
}

export function findProjectByPath(
  db: DatabaseSync,
  localPath: string,
  platform: NodeJS.Platform = process.platform,
): Project | null {
  const lookupStmt = db.prepare(
    `SELECT p.id, p.slug, p.name, p.description, p.created_at, p.updated_at
     FROM project_paths pp
     JOIN projects p ON p.id = pp.project_id
     WHERE pp.path = ?`,
  );

  let current = path.resolve(localPath);
  while (true) {
    const normalized = normalizeLocalPath(current, platform);
    const row = lookupStmt.get(normalized) as unknown as ProjectRow | undefined;
    if (row) {
      return mapProjectRow(row);
    }

    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

export function resolveProject(
  db: DatabaseSync,
  options: ResolveProjectOptions = {},
): ResolvedProject | null {
  const autoCreate = options.autoCreate ?? true;
  const platform = options.platform ?? process.platform;
  const explicit = options.project?.trim();

  // Step 1: Explicit project parameter (by ID or slug)
  if (explicit) {
    const byId = getProjectById(db, explicit);
    if (byId) {
      return { project: byId, source: "explicit", created: false };
    }

    const bySlug = getProjectBySlug(db, explicit);
    if (bySlug) {
      return { project: bySlug, source: "explicit", created: false };
    }

    if (!autoCreate) {
      return null;
    }

    const project = createProject(db, { name: explicit });
    return { project, source: "explicit", created: true };
  }

  // Step 2: Local path mapping (exact path or nearest mapped ancestor)
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const mappedProject = findProjectByPath(db, cwd, platform);
  if (mappedProject) {
    return { project: mappedProject, source: "path_mapping", created: false };
  }

  // Step 3: Normalized git root (or cwd) folder name fallback
  const gitRoot = findGitRoot(cwd);
  const targetDir = gitRoot ?? cwd;
  const folderName = path.basename(targetDir);
  const slug = normalizeProjectSlug(folderName);

  const existing = getProjectBySlug(db, slug);
  if (existing) {
    if (autoCreate) {
      mapProjectPath(db, existing.id, targetDir, platform);
    }
    return { project: existing, source: "fallback", created: false };
  }

  if (!autoCreate) {
    return null;
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    const project = createProject(db, { name: folderName, slug });
    mapProjectPath(db, project.id, targetDir, platform);
    db.exec("COMMIT");
    return { project, source: "fallback", created: true };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
