import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CORE_MIGRATIONS } from "./core-migrations.ts";
import {
  applyModuleMigrations,
  getAppliedMigrations,
  type AppliedMigration,
  type ModuleMigrationSet,
} from "./migrations.ts";
import { resolveDbPath, type ResolveDbPathOptions } from "./paths.ts";

export interface OpenDatabaseOptions extends ResolveDbPathOptions {
  readonly modules?: readonly ModuleMigrationSet[];
}

export class HoshinDatabase {
  readonly db: DatabaseSync;
  readonly path: string;

  constructor(db: DatabaseSync, dbPath: string) {
    this.db = db;
    this.path = dbPath;
  }

  applyMigrations(moduleSet: ModuleMigrationSet): AppliedMigration[] {
    return applyModuleMigrations(this.db, moduleSet);
  }

  getAppliedMigrations(moduleName?: string): AppliedMigration[] {
    return getAppliedMigrations(this.db, moduleName);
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

    applyModuleMigrations(db, CORE_MIGRATIONS);

    if (options.modules) {
      for (const moduleSet of options.modules) {
        applyModuleMigrations(db, moduleSet);
      }
    }
  } catch (error) {
    db.close();
    throw error;
  }

  return new HoshinDatabase(db, dbPath);
}
