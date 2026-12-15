import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  applyMigrations,
  getAppliedMigrations,
  loadDefaultMigrations,
  type AppliedMigration,
  type Migration,
} from "./migrations.ts";
import { resolveDbPath, type ResolveDbPathOptions } from "./paths.ts";

export interface OpenDatabaseOptions extends ResolveDbPathOptions {
  readonly migrations?: readonly Migration[];
}

export class HoshinDatabase {
  readonly db: DatabaseSync;
  readonly path: string;

  constructor(db: DatabaseSync, dbPath: string) {
    this.db = db;
    this.path = dbPath;
  }

  applyMigrations(migrations: readonly Migration[]): AppliedMigration[] {
    return applyMigrations(this.db, migrations);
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

export function openDatabase(options: OpenDatabaseOptions = {}): HoshinDatabase {
  const dbPath = resolveDbPath(options);

  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec("PRAGMA busy_timeout = 5000;");
    if (dbPath !== ":memory:") {
      db.exec("PRAGMA journal_mode = WAL;");
    }

    const migrations = options.migrations ?? loadDefaultMigrations();
    applyMigrations(db, migrations);
  } catch (error) {
    db.close();
    throw error;
  }

  return new HoshinDatabase(db, dbPath);
}
