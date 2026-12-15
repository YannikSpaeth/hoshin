import fs from "node:fs";
import path from "node:path";
import { backup as sqliteBackup, DatabaseSync } from "node:sqlite";
import {
  createBackup,
  DEFAULT_MAX_MIGRATION_BACKUPS,
  type BackupResult,
  type CreateBackupOptions,
} from "./backups.ts";
import {
  applyMigrations,
  getAppliedMigrations,
  getPendingMigrations,
  hasUserTables,
  loadDefaultMigrations,
  type AppliedMigration,
  type Migration,
} from "./migrations.ts";
import { resolveDbPath, type ResolveDbPathOptions } from "./paths.ts";

export interface OpenDatabaseOptions extends ResolveDbPathOptions {
  readonly migrations?: readonly Migration[];
  readonly maxMigrationBackups?: number;
  readonly backupFn?: typeof sqliteBackup;
}

export interface ApplyMigrationsWithBackupOptions {
  readonly maxMigrationBackups?: number;
  readonly backupFn?: typeof sqliteBackup;
}

async function runMigrationsWithBackup(
  db: DatabaseSync,
  dbPath: string,
  migrations: readonly Migration[],
  options: ApplyMigrationsWithBackupOptions = {},
): Promise<{ applied: AppliedMigration[]; backup: BackupResult | null }> {
  const existingData = hasUserTables(db);
  const pending = getPendingMigrations(db, migrations);

  let backupResult: BackupResult | null = null;
  if (dbPath !== ":memory:" && existingData && pending.length > 0) {
    const firstPending = pending[0];
    backupResult = await createBackup(db, {
      dbPath,
      kind: "migration",
      ...(firstPending ? { label: `before-${firstPending.id}` } : {}),
      maxBackups: options.maxMigrationBackups ?? DEFAULT_MAX_MIGRATION_BACKUPS,
      ...(options.backupFn ? { backupFn: options.backupFn } : {}),
    });
  }

  const applied = applyMigrations(db, migrations);
  return { applied, backup: backupResult };
}

export class HoshinDatabase {
  readonly db: DatabaseSync;
  readonly path: string;
  private _lastBackup: BackupResult | null;
  private readonly defaultMaxMigrationBackups: number;
  private readonly defaultBackupFn: typeof sqliteBackup | undefined;

  constructor(
    db: DatabaseSync,
    dbPath: string,
    options: {
      readonly lastBackup?: BackupResult | null;
      readonly maxMigrationBackups?: number;
      readonly backupFn?: typeof sqliteBackup;
    } = {},
  ) {
    this.db = db;
    this.path = dbPath;
    this._lastBackup = options.lastBackup ?? null;
    this.defaultMaxMigrationBackups = options.maxMigrationBackups ?? DEFAULT_MAX_MIGRATION_BACKUPS;
    this.defaultBackupFn = options.backupFn;
  }

  get lastBackup(): BackupResult | null {
    return this._lastBackup;
  }

  async applyMigrations(
    migrations: readonly Migration[],
    options: ApplyMigrationsWithBackupOptions = {},
  ): Promise<AppliedMigration[]> {
    const resolvedBackupFn = options.backupFn ?? this.defaultBackupFn;
    const { applied, backup } = await runMigrationsWithBackup(this.db, this.path, migrations, {
      maxMigrationBackups: options.maxMigrationBackups ?? this.defaultMaxMigrationBackups,
      ...(resolvedBackupFn ? { backupFn: resolvedBackupFn } : {}),
    });
    if (backup) {
      this._lastBackup = backup;
    }
    return applied;
  }

  async createBackup(
    options: Omit<CreateBackupOptions, "dbPath"> = {},
  ): Promise<BackupResult> {
    const resolvedBackupFn = options.backupFn ?? this.defaultBackupFn;
    const result = await createBackup(this.db, {
      ...options,
      dbPath: this.path,
      ...(resolvedBackupFn ? { backupFn: resolvedBackupFn } : {}),
    });
    this._lastBackup = result;
    return result;
  }

  getAppliedMigrations(): AppliedMigration[] {
    return getAppliedMigrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  [Symbol.dispose](): void {
    this.close();
  }
}

export async function openDatabase(
  options: OpenDatabaseOptions = {},
): Promise<HoshinDatabase> {
  const dbPath = resolveDbPath(options);

  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  let lastBackup: BackupResult | null = null;
  try {
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec("PRAGMA busy_timeout = 5000;");
    if (dbPath !== ":memory:") {
      db.exec("PRAGMA journal_mode = WAL;");
    }

    const migrations = options.migrations ?? loadDefaultMigrations();
    const result = await runMigrationsWithBackup(db, dbPath, migrations, {
      ...(options.maxMigrationBackups !== undefined
        ? { maxMigrationBackups: options.maxMigrationBackups }
        : {}),
      ...(options.backupFn ? { backupFn: options.backupFn } : {}),
    });
    lastBackup = result.backup;
  } catch (error) {
    db.close();
    throw error;
  }

  return new HoshinDatabase(db, dbPath, {
    lastBackup,
    ...(options.maxMigrationBackups !== undefined
      ? { maxMigrationBackups: options.maxMigrationBackups }
      : {}),
    ...(options.backupFn ? { backupFn: options.backupFn } : {}),
  });
}
