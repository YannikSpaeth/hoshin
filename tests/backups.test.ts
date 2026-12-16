import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import {
  BackupError,
  createProject,
  getProjectById,
  listBackups,
  loadDefaultMigrations,
  openDatabase,
  resolveBackupDir,
  verifyDatabaseIntegrity,
  type Migration,
} from "../src/index.ts";

describe("pre-migration and manual backups", () => {
  it("skips backup on a brand-new database and when no migrations are pending", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoshin-bak-noop-"));
    const dbPath = path.join(tmpDir, "hoshin.db");

    try {
      const firstOpen = await openDatabase({ dbPath });
      try {
        assert.equal(firstOpen.lastBackup, null);
        assert.equal(listBackups(dbPath, "migration").length, 0);
        createProject(firstOpen.db, { name: "Alpha" });
      } finally {
        firstOpen.close();
      }

      // Re-opening with the same migrations must not create a backup.
      const secondOpen = await openDatabase({ dbPath });
      try {
        assert.equal(secondOpen.lastBackup, null);
        assert.equal(listBackups(dbPath, "migration").length, 0);
      } finally {
        secondOpen.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("creates a WAL-safe pre-migration backup before applying pending migrations", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoshin-bak-wal-"));
    const dbPath = path.join(tmpDir, "hoshin.db");
    const baseMigrations = loadDefaultMigrations();

    try {
      const v1 = await openDatabase({ dbPath, migrations: baseMigrations });
      let projectId: string;
      try {
        const project = createProject(v1.db, {
          name: "WAL Project",
          description: "Written right before upgrade",
        });
        projectId = project.id;
      } finally {
        v1.close();
      }

      const nextId = (offset: number, suffix: string) =>
        `${String(baseMigrations.length + offset).padStart(4, "0")}_${suffix}`;

      const v2Migrations: Migration[] = [
        ...baseMigrations,
        {
          id: nextId(1, "notes_create"),
          sql: `
            CREATE TABLE notes (
              id TEXT PRIMARY KEY,
              project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
              body TEXT NOT NULL
            );
          `,
        },
      ];

      const v2 = await openDatabase({ dbPath, migrations: v2Migrations });
      try {
        assert.ok(v2.lastBackup, "expected a pre-migration backup");
        assert.equal(v2.lastBackup.kind, "migration");
        assert.equal(fs.existsSync(v2.lastBackup.path), true);
        assert.equal(path.dirname(v2.lastBackup.path), resolveBackupDir(dbPath, "migration"));

        const backups = listBackups(dbPath, "migration");
        assert.equal(backups.length, 1);
        assert.equal(backups[0]?.path, v2.lastBackup.path);

        // Verify the backup is a clean standalone v1 snapshot containing our pre-migration data.
        const snapshotDb = new DatabaseSync(v2.lastBackup.path, { readOnly: true });
        try {
          assert.equal(verifyDatabaseIntegrity(snapshotDb).ok, true);
          const snapProject = getProjectById(snapshotDb, projectId);
          assert.equal(snapProject?.name, "WAL Project");
          assert.equal(snapProject?.description, "Written right before upgrade");

          const notesTable = snapshotDb
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'notes'")
            .get();
          assert.equal(notesTable, undefined);
        } finally {
          snapshotDb.close();
        }
      } finally {
        v2.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("aborts migration and leaves database untouched if backup creation fails", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoshin-bak-fail-"));
    const dbPath = path.join(tmpDir, "hoshin.db");
    const baseMigrations = loadDefaultMigrations();

    try {
      const v1 = await openDatabase({ dbPath, migrations: baseMigrations });
      try {
        createProject(v1.db, { name: "Protected Project" });
      } finally {
        v1.close();
      }

      const nextId = `${String(baseMigrations.length + 1).padStart(4, "0")}_should_not_run`;
      const v2Migrations: Migration[] = [
        ...baseMigrations,
        {
          id: nextId,
          sql: "CREATE TABLE never_created (id TEXT PRIMARY KEY);",
        },
      ];

      await assert.rejects(
        () =>
          openDatabase({
            dbPath,
            migrations: v2Migrations,
            backupFn: async () => {
              throw new Error("Simulated ENOSPC disk full");
            },
          }),
        (error: unknown) => {
          assert.ok(error instanceof BackupError);
          assert.equal(error.code, "BACKUP_FAILED");
          assert.equal(error.kind, "migration");
          assert.match(error.message, /Simulated ENOSPC disk full/);
          assert.match(error.message, /Original database was not modified/);
          return true;
        },
      );

      // No half-written backup or .tmp files should exist.
      const migDir = resolveBackupDir(dbPath, "migration");
      if (fs.existsSync(migDir)) {
        assert.deepEqual(fs.readdirSync(migDir), []);
      }

      // Database should still be at base migrations with original data intact.
      const verify = await openDatabase({ dbPath, migrations: baseMigrations });
      try {
        assert.deepEqual(
          verify.getAppliedMigrations().map((m) => m.id),
          baseMigrations.map((m) => m.id),
        );
        const tableCheck = verify.db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'never_created'")
          .get();
        assert.equal(tableCheck, undefined);
      } finally {
        verify.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("prunes old pre-migration backups to the configured limit while keeping manual backups intact", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoshin-bak-prune-"));
    const dbPath = path.join(tmpDir, "hoshin.db");
    const migrations: Migration[] = [...loadDefaultMigrations()];

    try {
      const store = await openDatabase({
        dbPath,
        migrations,
        maxMigrationBackups: 3,
      });

      try {
        // Create 2 manual backups + 1 custom export backup (none should ever be auto-pruned).
        const manual1 = await store.createBackup({ kind: "manual", label: "before-cleanup" });
        const manual2 = await store.createBackup({ kind: "manual", label: "checkpoint" });
        const exportPath = path.join(tmpDir, "exported-copy.db");
        const exported = await store.createBackup({ destinationPath: exportPath });
        assert.equal(exported.path, exportPath);
        assert.equal(fs.existsSync(exportPath), true);

        // Run 5 sequential migrations with maxMigrationBackups = 3.
        const startStep = migrations.length + 1;
        for (let step = startStep; step < startStep + 5; step += 1) {
          const prefix = String(step).padStart(4, "0");
          migrations.push({
            id: `${prefix}_step_${step}`,
            sql: `CREATE TABLE step_${step} (id TEXT PRIMARY KEY);`,
          });
          await store.applyMigrations(migrations);
        }

        const migBackups = listBackups(dbPath, "migration");
        assert.equal(migBackups.length, 3);

        const manualBackups = listBackups(dbPath, "manual");
        assert.equal(manualBackups.length, 2);
        assert.equal(fs.existsSync(manual1.path), true);
        assert.equal(fs.existsSync(manual2.path), true);
        assert.equal(fs.existsSync(exportPath), true);
      } finally {
        store.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
