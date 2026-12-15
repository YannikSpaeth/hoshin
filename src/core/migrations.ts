import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

export interface Migration {
  readonly id: string;
  readonly sql: string;
}

export interface AppliedMigration {
  readonly id: string;
  readonly appliedAt: string;
}

const MIGRATION_ID_PATTERN = /^(\d{4})_[a-z0-9_]+$/;

const CREATE_SCHEMA_MIGRATIONS_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);
`;

interface MigrationRow {
  id: string;
  applied_at: string;
}

export function ensureMigrationsTable(db: DatabaseSync): void {
  db.exec(CREATE_SCHEMA_MIGRATIONS_SQL);
}

export function validateMigrations(migrations: readonly Migration[]): void {
  const seenIds = new Set<string>();
  for (let index = 0; index < migrations.length; index += 1) {
    const migration = migrations[index];
    if (!migration) {
      continue;
    }

    const match = MIGRATION_ID_PATTERN.exec(migration.id);
    if (!match?.[1]) {
      throw new Error(
        `Invalid migration id "${migration.id}": expected format "0001_description".`,
      );
    }

    if (seenIds.has(migration.id)) {
      throw new Error(`Duplicate migration id "${migration.id}".`);
    }
    seenIds.add(migration.id);

    const sequenceNumber = Number.parseInt(match[1], 10);
    const expectedNumber = index + 1;
    if (sequenceNumber !== expectedNumber) {
      const expectedPrefix = String(expectedNumber).padStart(4, "0");
      throw new Error(
        `Out-of-order migration "${migration.id}": expected prefix "${expectedPrefix}_".`,
      );
    }
  }
}

export function loadMigrationsFromDir(dir: string | URL): Migration[] {
  const dirPath = dir instanceof URL ? fileURLToPath(dir) : path.resolve(dir);
  const fileNames = fs
    .readdirSync(dirPath, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const migrations: Migration[] = fileNames.map((fileName) => ({
    id: fileName.slice(0, -".sql".length),
    sql: fs.readFileSync(path.join(dirPath, fileName), "utf8"),
  }));

  validateMigrations(migrations);
  return migrations;
}

export function loadDefaultMigrations(): Migration[] {
  return loadMigrationsFromDir(new URL("../../migrations", import.meta.url));
}

export function hasUserTables(db: DatabaseSync): boolean {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    )
    .get() as { count: number } | undefined;
  return (row?.count ?? 0) > 0;
}

function hasMigrationsTable(db: DatabaseSync): boolean {
  const row = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
    )
    .get();
  return row !== undefined;
}

export function getAppliedMigrations(db: DatabaseSync): AppliedMigration[] {
  ensureMigrationsTable(db);

  const rows = db
    .prepare("SELECT id, applied_at FROM schema_migrations ORDER BY id ASC")
    .all() as unknown as MigrationRow[];

  return rows.map((row) => ({
    id: row.id,
    appliedAt: row.applied_at,
  }));
}

export function getPendingMigrations(
  db: DatabaseSync,
  migrations: readonly Migration[],
): Migration[] {
  validateMigrations(migrations);

  if (!hasMigrationsTable(db)) {
    return [...migrations];
  }

  const existing = getAppliedMigrations(db);

  if (existing.length > migrations.length) {
    throw new Error(
      `Database has ${existing.length} applied migrations, but only ${migrations.length} were provided.`,
    );
  }

  for (let index = 0; index < existing.length; index += 1) {
    const applied = existing[index];
    const expected = migrations[index];
    if (!applied || !expected || applied.id !== expected.id) {
      throw new Error(
        `Migration history mismatch at position ${index + 1}: database has "${applied?.id ?? "none"}", expected "${expected?.id ?? "none"}".`,
      );
    }
  }

  return migrations.slice(existing.length);
}

export function applyMigrations(
  db: DatabaseSync,
  migrations: readonly Migration[],
): AppliedMigration[] {
  validateMigrations(migrations);
  ensureMigrationsTable(db);

  const existing = getAppliedMigrations(db);

  if (existing.length > migrations.length) {
    throw new Error(
      `Database has ${existing.length} applied migrations, but only ${migrations.length} were provided.`,
    );
  }

  for (let index = 0; index < existing.length; index += 1) {
    const applied = existing[index];
    const expected = migrations[index];
    if (!applied || !expected || applied.id !== expected.id) {
      throw new Error(
        `Migration history mismatch at position ${index + 1}: database has "${applied?.id ?? "none"}", expected "${expected?.id ?? "none"}".`,
      );
    }
  }

  const insertStmt = db.prepare(
    "INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)",
  );

  const newlyApplied: AppliedMigration[] = [];
  for (let index = existing.length; index < migrations.length; index += 1) {
    const migration = migrations[index];
    if (!migration) {
      continue;
    }

    const appliedAt = new Date().toISOString();
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(migration.sql);
      insertStmt.run(migration.id, appliedAt);
      db.exec("COMMIT");
    } catch (error) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // Ignore rollback failure so the original migration error is preserved.
      }
      throw error;
    }

    newlyApplied.push({
      id: migration.id,
      appliedAt,
    });
  }

  return newlyApplied;
}
