import type { DatabaseSync } from "node:sqlite";

export interface Migration {
  readonly id: string;
  readonly sql: string;
}

export interface ModuleMigrationSet {
  readonly module: string;
  readonly migrations: readonly Migration[];
}

export interface AppliedMigration {
  readonly module: string;
  readonly id: string;
  readonly appliedAt: string;
}

const MIGRATION_ID_PATTERN = /^(\d{4})_[a-z0-9_]+$/;
const MODULE_NAME_PATTERN = /^[a-z][a-z0-9_-]*$/;

const CREATE_SCHEMA_MIGRATIONS_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  module TEXT NOT NULL,
  id TEXT NOT NULL,
  applied_at TEXT NOT NULL,
  PRIMARY KEY (module, id)
);
`;

interface MigrationRow {
  module: string;
  id: string;
  applied_at: string;
}

export function ensureMigrationsTable(db: DatabaseSync): void {
  db.exec(CREATE_SCHEMA_MIGRATIONS_SQL);
}

export function validateMigrationSet(moduleSet: ModuleMigrationSet): void {
  if (!MODULE_NAME_PATTERN.test(moduleSet.module)) {
    throw new Error(
      `Invalid migration module name "${moduleSet.module}": expected lowercase alphanumeric, hyphen, or underscore.`,
    );
  }

  const seenIds = new Set<string>();
  for (let index = 0; index < moduleSet.migrations.length; index += 1) {
    const migration = moduleSet.migrations[index];
    if (!migration) {
      continue;
    }

    const match = MIGRATION_ID_PATTERN.exec(migration.id);
    if (!match?.[1]) {
      throw new Error(
        `Invalid migration id "${migration.id}" in module "${moduleSet.module}": expected format "0001_description".`,
      );
    }

    if (seenIds.has(migration.id)) {
      throw new Error(
        `Duplicate migration id "${migration.id}" in module "${moduleSet.module}".`,
      );
    }
    seenIds.add(migration.id);

    const sequenceNumber = Number.parseInt(match[1], 10);
    const expectedNumber = index + 1;
    if (sequenceNumber !== expectedNumber) {
      const expectedPrefix = String(expectedNumber).padStart(4, "0");
      throw new Error(
        `Out-of-order migration "${migration.id}" in module "${moduleSet.module}": expected prefix "${expectedPrefix}_".`,
      );
    }
  }
}

export function getAppliedMigrations(
  db: DatabaseSync,
  moduleName?: string,
): AppliedMigration[] {
  ensureMigrationsTable(db);

  const rows = moduleName
    ? (db
        .prepare(
          "SELECT module, id, applied_at FROM schema_migrations WHERE module = ? ORDER BY id ASC",
        )
        .all(moduleName) as unknown as MigrationRow[])
    : (db
        .prepare(
          "SELECT module, id, applied_at FROM schema_migrations ORDER BY module ASC, id ASC",
        )
        .all() as unknown as MigrationRow[]);

  return rows.map((row) => ({
    module: row.module,
    id: row.id,
    appliedAt: row.applied_at,
  }));
}

export function applyModuleMigrations(
  db: DatabaseSync,
  moduleSet: ModuleMigrationSet,
): AppliedMigration[] {
  validateMigrationSet(moduleSet);
  ensureMigrationsTable(db);

  const existing = getAppliedMigrations(db, moduleSet.module);

  if (existing.length > moduleSet.migrations.length) {
    throw new Error(
      `Database has ${existing.length} applied migrations for module "${moduleSet.module}", but only ${moduleSet.migrations.length} were provided.`,
    );
  }

  for (let index = 0; index < existing.length; index += 1) {
    const applied = existing[index];
    const expected = moduleSet.migrations[index];
    if (!applied || !expected || applied.id !== expected.id) {
      throw new Error(
        `Migration history mismatch in module "${moduleSet.module}" at position ${index + 1}: database has "${applied?.id ?? "none"}", expected "${expected?.id ?? "none"}".`,
      );
    }
  }

  const insertStmt = db.prepare(
    "INSERT INTO schema_migrations (module, id, applied_at) VALUES (?, ?, ?)",
  );

  const newlyApplied: AppliedMigration[] = [];
  for (let index = existing.length; index < moduleSet.migrations.length; index += 1) {
    const migration = moduleSet.migrations[index];
    if (!migration) {
      continue;
    }

    const appliedAt = new Date().toISOString();
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(migration.sql);
      insertStmt.run(moduleSet.module, migration.id, appliedAt);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }

    newlyApplied.push({
      module: moduleSet.module,
      id: migration.id,
      appliedAt,
    });
  }

  return newlyApplied;
}
