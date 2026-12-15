import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  CORE_MIGRATIONS,
  CORE_MODULE_NAME,
  loadMigrationsFromDir,
  openDatabase,
  type ModuleMigrationSet,
} from "../src/index.ts";

describe("core database and sequential migrations", () => {
  it("creates a fresh database file on disk and applies core migrations cleanly", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoshin-mig-"));
    const dbPath = path.join(tmpDir, "nested", "hoshin.db");

    try {
      const store = openDatabase({ dbPath });
      try {
        assert.equal(fs.existsSync(dbPath), true);
        const applied = store.getAppliedMigrations(CORE_MODULE_NAME);
        assert.equal(applied.length, 1);
        assert.equal(applied[0]?.id, "0001_initial_core");
      } finally {
        store.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("treats re-running migrations on an already-current database as a safe no-op", () => {
    const store = openDatabase({ dbPath: ":memory:" });
    try {
      const secondRun = store.applyMigrations(CORE_MIGRATIONS);
      assert.deepEqual(secondRun, []);
      assert.equal(store.getAppliedMigrations(CORE_MODULE_NAME).length, 1);
    } finally {
      store.close();
    }
  });

  it("applies module migrations in strict sequential order and supports incremental upgrades", () => {
    const store = openDatabase({ dbPath: ":memory:" });
    try {
      const v1: ModuleMigrationSet = {
        module: "proposals",
        migrations: [
          {
            id: "0001_create_proposals",
            sql: `
              CREATE TABLE proposals (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                title TEXT NOT NULL
              );
            `,
          },
        ],
      };

      const firstApplied = store.applyMigrations(v1);
      assert.deepEqual(
        firstApplied.map((m) => m.id),
        ["0001_create_proposals"],
      );

      const v2: ModuleMigrationSet = {
        module: "proposals",
        migrations: [
          ...v1.migrations,
          {
            id: "0002_add_summary",
            sql: "ALTER TABLE proposals ADD COLUMN summary TEXT;",
          },
        ],
      };

      const secondApplied = store.applyMigrations(v2);
      assert.deepEqual(
        secondApplied.map((m) => m.id),
        ["0002_add_summary"],
      );

      const allApplied = store.getAppliedMigrations("proposals");
      assert.deepEqual(
        allApplied.map((m) => m.id),
        ["0001_create_proposals", "0002_add_summary"],
      );
    } finally {
      store.close();
    }
  });

  it("rejects out-of-order, gapped, or malformed migration IDs", () => {
    const store = openDatabase({ dbPath: ":memory:" });
    try {
      assert.throws(
        () =>
          store.applyMigrations({
            module: "demo",
            migrations: [
              { id: "0002_second", sql: "CREATE TABLE t1 (id TEXT);" },
              { id: "0001_first", sql: "CREATE TABLE t2 (id TEXT);" },
            ],
          }),
        /Out-of-order migration/,
      );

      assert.throws(
        () =>
          store.applyMigrations({
            module: "demo",
            migrations: [
              { id: "0001_first", sql: "CREATE TABLE t1 (id TEXT);" },
              { id: "0003_gap", sql: "CREATE TABLE t2 (id TEXT);" },
            ],
          }),
        /Out-of-order migration/,
      );

      assert.throws(
        () =>
          store.applyMigrations({
            module: "demo",
            migrations: [{ id: "1_bad_format", sql: "CREATE TABLE t1 (id TEXT);" }],
          }),
        /Invalid migration id/,
      );
    } finally {
      store.close();
    }
  });

  it("rolls back a failing migration atomically without recording it", () => {
    const store = openDatabase({ dbPath: ":memory:" });
    try {
      assert.throws(() =>
        store.applyMigrations({
          module: "broken",
          migrations: [
            {
              id: "0001_partial_fail",
              sql: `
                CREATE TABLE should_not_exist (id TEXT PRIMARY KEY);
                INSERT INTO non_existent_table VALUES ('boom');
              `,
            },
          ],
        }),
      );

      assert.deepEqual(store.getAppliedMigrations("broken"), []);
      const tableCheck = store.db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'should_not_exist'",
        )
        .get();
      assert.equal(tableCheck, undefined);
    } finally {
      store.close();
    }
  });

  it("loads sequential .sql migration files from a directory and rejects invalid names", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoshin-sqldir-"));
    try {
      fs.writeFileSync(
        path.join(tmpDir, "0002_add_note.sql"),
        "ALTER TABLE sample_items ADD COLUMN note TEXT;\n",
      );
      fs.writeFileSync(
        path.join(tmpDir, "0001_create_items.sql"),
        "CREATE TABLE sample_items (id TEXT PRIMARY KEY);\n",
      );
      fs.writeFileSync(path.join(tmpDir, "README.txt"), "ignored non-sql file\n");

      const loaded = loadMigrationsFromDir("sample", tmpDir);
      assert.deepEqual(
        loaded.migrations.map((m) => m.id),
        ["0001_create_items", "0002_add_note"],
      );

      const store = openDatabase({ dbPath: ":memory:", modules: [loaded] });
      try {
        assert.deepEqual(
          store.getAppliedMigrations("sample").map((m) => m.id),
          ["0001_create_items", "0002_add_note"],
        );
      } finally {
        store.close();
      }

      fs.writeFileSync(path.join(tmpDir, "0004_skipped_gap.sql"), "SELECT 1;\n");
      assert.throws(() => loadMigrationsFromDir("sample", tmpDir), /Out-of-order migration/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
