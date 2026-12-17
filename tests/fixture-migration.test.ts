import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  listBackups,
  loadDefaultMigrations,
  openDatabase,
  verifyDatabaseIntegrity,
  type Migration,
} from "../src/index.ts";
import {
  FIXTURE_V1_CUSTOM_STATES,
  FIXTURE_V1_PROJECT_PATHS,
  FIXTURE_V1_PROJECTS,
  FIXTURE_V1_TAGS,
} from "./fixtures/v1_expected.ts";

const FIXTURE_V1_PATH = fileURLToPath(
  new URL("./fixtures/v1_initial_core.db", import.meta.url),
);

const V1_DEFAULT_STATE_IDS = [
  "00000000-0000-4000-8000-000000000001",
  "00000000-0000-4000-8000-000000000002",
  "00000000-0000-4000-8000-000000000003",
  "00000000-0000-4000-8000-000000000004",
] as const;

function assertCoreProjectsIntact(db: DatabaseSync): void {
  const integrity = verifyDatabaseIntegrity(db);
  assert.equal(integrity.ok, true, `integrity_check failed: ${integrity.messages.join("; ")}`);

  const fkViolations = db.prepare("PRAGMA foreign_key_check;").all();
  assert.deepEqual(fkViolations, []);

  const projects = db
    .prepare(
      "SELECT id, slug, name, description, created_at, updated_at FROM projects ORDER BY id ASC",
    )
    .all();
  assert.deepEqual(
    projects.map((row) => ({ ...row })),
    [...FIXTURE_V1_PROJECTS],
  );

  const projectPaths = db
    .prepare(
      "SELECT id, project_id, path, created_at, updated_at FROM project_paths ORDER BY id ASC",
    )
    .all();
  assert.deepEqual(
    projectPaths.map((row) => ({ ...row })),
    [...FIXTURE_V1_PROJECT_PATHS],
  );
}

function assertMigratedV4Schema(db: DatabaseSync): void {
  assertCoreProjectsIntact(db);

  const tableRows = db
    .prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
       ORDER BY name ASC`,
    )
    .all() as Array<{ name: string }>;

  assert.deepEqual(
    tableRows.map((row) => row.name),
    ["project_paths", "projects", "questions", "schema_migrations", "threads"],
  );
}

function assertUntouchedV1Snapshot(db: DatabaseSync): void {
  assertCoreProjectsIntact(db);

  const placeholders = V1_DEFAULT_STATE_IDS.map(() => "?").join(", ");
  const customStates = db
    .prepare(
      `SELECT id, project_id, name, kind, sort_order FROM states
       WHERE id NOT IN (${placeholders})
       ORDER BY id ASC`,
    )
    .all(...V1_DEFAULT_STATE_IDS);
  assert.deepEqual(
    customStates.map((row) => ({ ...row })),
    [...FIXTURE_V1_CUSTOM_STATES],
  );

  const tags = db
    .prepare(
      "SELECT id, project_id, name, description, created_at, updated_at FROM tags ORDER BY id ASC",
    )
    .all();
  assert.deepEqual(
    tags.map((row) => ({ ...row })),
    [...FIXTURE_V1_TAGS],
  );
}

describe("fixture database sequential migration integrity (v1 -> latest)", () => {
  it("migrates frozen v1 fixture through all default repository migrations (0001 -> 0004) with backup and preserved projects", async () => {
    assert.equal(fs.existsSync(FIXTURE_V1_PATH), true, "v1 fixture database must exist");

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoshin-fixture-latest-"));
    const tempDbPath = path.join(tmpDir, "hoshin.db");
    fs.copyFileSync(FIXTURE_V1_PATH, tempDbPath);

    try {
      const defaultMigrations = loadDefaultMigrations();
      const store = await openDatabase({ dbPath: tempDbPath, migrations: defaultMigrations });
      try {
        assert.deepEqual(
          store.getAppliedMigrations().map((m) => m.id),
          defaultMigrations.map((m) => m.id),
        );
        assertMigratedV4Schema(store.db);

        // Verify new threads & questions tables work against preserved v1 projects.
        const firstProject = FIXTURE_V1_PROJECTS[0];
        assert.ok(firstProject);
        const now = "2026-01-01T00:00:00.000Z";
        store.db
          .prepare(
            `INSERT INTO threads (id, project_id, title, summary, status, external_ref, harness, session_id, payload_json, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            "60000000-0000-4000-8000-000000000001",
            firstProject.id,
            "Migrated thread",
            "Works against preserved v1 project",
            "open",
            "gh#23",
            "opencode",
            "ses_demo_01",
            "{}",
            now,
            now,
          );
        store.db
          .prepare(
            `INSERT INTO questions (id, thread_id, parent_id, question, answer, status, role, payload_json, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            "70000000-0000-4000-8000-000000000001",
            "60000000-0000-4000-8000-000000000001",
            null,
            "Does migration 0004 preserve v1 projects?",
            "Yes",
            "answered",
            "fl",
            "{}",
            now,
            now,
          );

        if (defaultMigrations.length > 1) {
          assert.ok(store.lastBackup, "expected automatic pre-migration backup");
          assert.equal(listBackups(tempDbPath, "migration").length, 1);
        }
      } finally {
        store.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("migrates frozen v1 fixture across future multi-step upgrades with untouched v1 backup", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoshin-fixture-vNext-"));
    const tempDbPath = path.join(tmpDir, "hoshin.db");
    fs.copyFileSync(FIXTURE_V1_PATH, tempDbPath);

    const baseMigrations = loadDefaultMigrations();
    const nextId = (offset: number, suffix: string) =>
      `${String(baseMigrations.length + offset).padStart(4, "0")}_${suffix}`;

    const multiStepMigrations: Migration[] = [
      ...baseMigrations,
      {
        id: nextId(1, "thread_notes_create"),
        sql: `
          CREATE TABLE thread_notes (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            body TEXT NOT NULL
          );
        `,
      },
      {
        id: nextId(2, "thread_notes_add_label"),
        sql: "ALTER TABLE thread_notes ADD COLUMN label TEXT;",
      },
    ];

    try {
      const store = await openDatabase({ dbPath: tempDbPath, migrations: multiStepMigrations });
      try {
        assert.ok(store.lastBackup, "expected pre-migration backup");
        assert.equal(store.getAppliedMigrations().length, multiStepMigrations.length);
        assertCoreProjectsIntact(store.db);

        const firstProject = FIXTURE_V1_PROJECTS[0];
        assert.ok(firstProject);
        store.db
          .prepare(
            "INSERT INTO thread_notes (id, project_id, body, label) VALUES (?, ?, ?, ?)",
          )
          .run("50000000-0000-4000-8000-000000000001", firstProject.id, "Future note", "Issue #23");

        // Verify the pre-migration backup itself is a valid, un-migrated v1 snapshot.
        const backupDb = new DatabaseSync(store.lastBackup.path, { readOnly: true });
        try {
          assertUntouchedV1Snapshot(backupDb);
          const appliedInBackup = backupDb
            .prepare("SELECT id FROM schema_migrations ORDER BY id ASC")
            .all() as Array<{ id: string }>;
          assert.deepEqual(
            appliedInBackup.map((r) => r.id),
            ["0001_initial_core"],
          );
        } finally {
          backupDb.close();
        }
      } finally {
        store.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("keeps original data recoverable from the pre-migration backup when a migration fails", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoshin-fixture-recover-"));
    const tempDbPath = path.join(tmpDir, "hoshin.db");
    fs.copyFileSync(FIXTURE_V1_PATH, tempDbPath);

    const baseMigrations = loadDefaultMigrations();
    const failingMigrations: Migration[] = [
      ...baseMigrations,
      {
        id: `${String(baseMigrations.length + 1).padStart(4, "0")}_broken_upgrade`,
        sql: `
          CREATE TABLE temp_partial (id TEXT PRIMARY KEY);
          INSERT INTO missing_table_boom VALUES ('fail');
        `,
      },
    ];

    try {
      await assert.rejects(() =>
        openDatabase({ dbPath: tempDbPath, migrations: failingMigrations }),
      );

      const backups = listBackups(tempDbPath, "migration");
      assert.equal(backups.length, 1);
      const preMigrationBackup = backups[0];
      assert.ok(preMigrationBackup);

      // Simulate a full manual restore from the pre-migration backup.
      for (const sidecar of [`${tempDbPath}-wal`, `${tempDbPath}-shm`]) {
        fs.rmSync(sidecar, { force: true });
      }
      fs.copyFileSync(preMigrationBackup.path, tempDbPath);

      const restored = await openDatabase({ dbPath: tempDbPath });
      try {
        assertMigratedV4Schema(restored.db);
      } finally {
        restored.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
