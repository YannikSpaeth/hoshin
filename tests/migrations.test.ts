import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  createProject,
  getProjectById,
  loadDefaultMigrations,
  loadMigrationsFromDir,
  openDatabase,
  type Migration,
} from "../src/index.ts";

describe("core database and sequential migrations", () => {
  it("creates a fresh database file on disk and applies default migrations cleanly", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoshin-mig-"));
    const dbPath = path.join(tmpDir, "nested", "hoshin.db");

    try {
      const defaultMigrations = loadDefaultMigrations();
      const store = await openDatabase({ dbPath });
      try {
        assert.equal(fs.existsSync(dbPath), true);
        assert.equal(store.lastBackup, null);
        const applied = store.getAppliedMigrations();
        assert.deepEqual(
          applied.map((m) => m.id),
          defaultMigrations.map((m) => m.id),
        );
      } finally {
        store.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("treats re-running migrations on an already-current database as a safe no-op", async () => {
    const defaultMigrations = loadDefaultMigrations();
    const store = await openDatabase({ dbPath: ":memory:" });
    try {
      const secondRun = await store.applyMigrations(defaultMigrations);
      assert.deepEqual(secondRun, []);
      assert.equal(store.getAppliedMigrations().length, defaultMigrations.length);
    } finally {
      store.close();
    }
  });

  it("applies incremental chronological migrations while preserving existing data", async () => {
    const baseMigrations = loadDefaultMigrations();
    const nextId = (offset: number, suffix: string) =>
      `${String(baseMigrations.length + offset).padStart(4, "0")}_${suffix}`;
    const store = await openDatabase({ dbPath: ":memory:", migrations: baseMigrations });

    try {
      const project = createProject(store.db, {
        name: "Hoshin",
        description: "Created on migration 0001",
      });

      const step1Id = nextId(1, "scratch_create");
      const step2Id = nextId(2, "scratch_add_summary");
      const v2Migrations: Migration[] = [
        ...baseMigrations,
        {
          id: step1Id,
          sql: `
            CREATE TABLE scratch_items (
              id TEXT PRIMARY KEY,
              project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
              title TEXT NOT NULL
            );
          `,
        },
        {
          id: step2Id,
          sql: "ALTER TABLE scratch_items ADD COLUMN summary TEXT;",
        },
      ];

      const newlyApplied = await store.applyMigrations(v2Migrations);
      assert.deepEqual(
        newlyApplied.map((m) => m.id),
        [step1Id, step2Id],
      );

      assert.deepEqual(
        store.getAppliedMigrations().map((m) => m.id),
        [...baseMigrations.map((m) => m.id), step1Id, step2Id],
      );

      // Existing data from 0001 survives and can be referenced by new tables
      const preserved = getProjectById(store.db, project.id);
      assert.equal(preserved?.name, "Hoshin");
      assert.equal(preserved?.description, "Created on migration 0001");

      store.db
        .prepare("INSERT INTO scratch_items (id, project_id, title, summary) VALUES (?, ?, ?, ?)")
        .run("item-1", project.id, "First item", "Preserved across upgrade");

      const row = store.db
        .prepare("SELECT title, summary FROM scratch_items WHERE id = ?")
        .get("item-1") as { title: string; summary: string } | undefined;
      assert.equal(row?.title, "First item");
      assert.equal(row?.summary, "Preserved across upgrade");
    } finally {
      store.close();
    }
  });

  it("rejects out-of-order, gapped, malformed, or history-mismatched migration IDs", async () => {
    const store = await openDatabase({ dbPath: ":memory:" });
    try {
      await assert.rejects(
        () =>
          store.applyMigrations([
            { id: "0002_second", sql: "CREATE TABLE t1 (id TEXT);" },
            { id: "0001_first", sql: "CREATE TABLE t2 (id TEXT);" },
          ]),
        /Out-of-order migration/,
      );

      await assert.rejects(
        () =>
          store.applyMigrations([
            { id: "0001_initial_core", sql: "SELECT 1;" },
            { id: "0003_gap", sql: "CREATE TABLE t2 (id TEXT);" },
          ]),
        /Out-of-order migration/,
      );

      await assert.rejects(
        () =>
          store.applyMigrations([
            { id: "1_bad_format", sql: "CREATE TABLE t1 (id TEXT);" },
          ]),
        /Invalid migration id/,
      );

      const defaultMigrations = loadDefaultMigrations();
      await assert.rejects(
        () =>
          store.applyMigrations([
            { id: "0001_renamed_core", sql: "SELECT 1;" },
            ...defaultMigrations.slice(1),
          ]),
        /Migration history mismatch/,
      );
    } finally {
      store.close();
    }
  });

  it("rolls back a failing migration atomically without recording it", async () => {
    const baseMigrations = loadDefaultMigrations();
    const store = await openDatabase({ dbPath: ":memory:", migrations: baseMigrations });

    try {
      await assert.rejects(() =>
        store.applyMigrations([
          ...baseMigrations,
          {
            id: `${String(baseMigrations.length + 1).padStart(4, "0")}_partial_fail`,
            sql: `
              CREATE TABLE should_not_exist (id TEXT PRIMARY KEY);
              INSERT INTO non_existent_table VALUES ('boom');
            `,
          },
        ]),
      );

      assert.deepEqual(
        store.getAppliedMigrations().map((m) => m.id),
        baseMigrations.map((m) => m.id),
      );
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

  it("loads sequential .sql migration files from a directory and rejects gaps", async () => {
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

      const loaded = loadMigrationsFromDir(tmpDir);
      assert.deepEqual(
        loaded.map((m) => m.id),
        ["0001_create_items", "0002_add_note"],
      );

      const store = await openDatabase({ dbPath: ":memory:", migrations: loaded });
      try {
        assert.deepEqual(
          store.getAppliedMigrations().map((m) => m.id),
          ["0001_create_items", "0002_add_note"],
        );
      } finally {
        store.close();
      }

      fs.writeFileSync(path.join(tmpDir, "0004_skipped_gap.sql"), "SELECT 1;\n");
      assert.throws(() => loadMigrationsFromDir(tmpDir), /Out-of-order migration/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
