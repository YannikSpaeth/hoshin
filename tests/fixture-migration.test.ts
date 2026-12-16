import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_STATE_IDS,
  listBackups,
  loadDefaultMigrations,
  openDatabase,
  PROPOSAL_STATE_IDS,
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

function assertV1DataIntact(db: DatabaseSync): void {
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

  const seededStateIds = [
    ...Object.values(DEFAULT_STATE_IDS),
    ...Object.values(PROPOSAL_STATE_IDS),
  ];
  const seededPlaceholders = seededStateIds.map(() => "?").join(", ");

  const customStates = db
    .prepare(
      `SELECT id, project_id, name, kind, sort_order FROM states
       WHERE id NOT IN (${seededPlaceholders})
       ORDER BY id ASC`,
    )
    .all(...seededStateIds);
  assert.deepEqual(
    customStates.map((row) => ({ ...row })),
    [...FIXTURE_V1_CUSTOM_STATES],
  );

  const defaultStateCount = db
    .prepare(
      "SELECT COUNT(*) AS count FROM states WHERE id IN (?, ?, ?, ?)",
    )
    .get(
      DEFAULT_STATE_IDS.open,
      DEFAULT_STATE_IDS.parked,
      DEFAULT_STATE_IDS.done,
      DEFAULT_STATE_IDS.dropped,
    ) as { count: number };
  assert.equal(defaultStateCount.count, 4);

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
  it("migrates frozen v1 fixture through all default repository migrations with zero data loss", async () => {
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
        assertV1DataIntact(store.db);

        // If future migrations exist beyond 0001, an automatic pre-migration backup must have run.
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

  it("migrates frozen v1 fixture across multi-step v1 -> v3 upgrades with backup and zero data loss", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoshin-fixture-v3-"));
    const tempDbPath = path.join(tmpDir, "hoshin.db");
    fs.copyFileSync(FIXTURE_V1_PATH, tempDbPath);

    const baseMigrations = loadDefaultMigrations();
    const nextId = (offset: number, suffix: string) =>
      `${String(baseMigrations.length + offset).padStart(4, "0")}_${suffix}`;

    const multiStepMigrations: Migration[] = [
      ...baseMigrations,
      {
        id: nextId(1, "sessions_create"),
        sql: `
          CREATE TABLE linked_sessions (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            harness TEXT NOT NULL,
            session_id TEXT NOT NULL,
            metadata_json TEXT
          );
        `,
      },
      {
        id: nextId(2, "sessions_add_label"),
        sql: "ALTER TABLE linked_sessions ADD COLUMN label TEXT;",
      },
    ];

    try {
      const store = await openDatabase({ dbPath: tempDbPath, migrations: multiStepMigrations });
      try {
        assert.ok(store.lastBackup, "expected pre-migration backup before v1 -> v3");
        assert.equal(store.getAppliedMigrations().length, multiStepMigrations.length);
        assertV1DataIntact(store.db);

        // Verify new schema works against preserved v1 foreign keys.
        const firstProject = FIXTURE_V1_PROJECTS[0];
        assert.ok(firstProject);
        store.db
          .prepare(
            "INSERT INTO linked_sessions (id, project_id, harness, session_id, metadata_json, label) VALUES (?, ?, ?, ?, ?, ?)",
          )
          .run(
            "50000000-0000-4000-8000-000000000001",
            firstProject.id,
            "opencode",
            "ses_demo_01",
            '{"role":"feature-lead"}',
            "Issue #3",
          );

        // Verify the pre-migration backup itself is a valid, un-migrated v1 snapshot.
        const backupDb = new DatabaseSync(store.lastBackup.path, { readOnly: true });
        try {
          assertV1DataIntact(backupDb);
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
        assertV1DataIntact(restored.db);
      } finally {
        restored.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
