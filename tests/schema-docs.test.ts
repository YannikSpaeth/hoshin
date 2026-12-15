import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { loadDefaultMigrations, type Migration } from "../src/core/migrations.ts";
import {
  checkSchemaDocs,
  generateSchemaMarkdown,
  writeSchemaDocs,
} from "../scripts/schema-docs.ts";

describe("schema docs generator", () => {
  it("generates Mermaid ER diagram and table specs while excluding schema_migrations", async () => {
    const markdown = await generateSchemaMarkdown();

    assert.match(markdown, /```mermaid\nerDiagram\n/);
    assert.match(markdown, /projects \|\|--o\{ project_paths : "project_id"/);
    assert.match(markdown, /projects \|o--o\{ states : "project_id"/);
    assert.match(markdown, /projects \|o--o\{ tags : "project_id"/);
    assert.match(markdown, /### `projects`/);
    assert.match(markdown, /`kind IN \('open', 'parked', 'closed'\)`/);
    assert.match(markdown, /`idx_states_global_name` \(UNIQUE on `name`\) `WHERE project_id IS NULL`/);
    assert.doesNotMatch(markdown, /### `schema_migrations`/);
    assert.doesNotMatch(markdown, /^\s+schema_migrations \{/m);
  });

  it("is deterministic and ignores data-only migrations", async () => {
    const baseMigrations = loadDefaultMigrations();
    const first = await generateSchemaMarkdown({ migrations: baseMigrations });
    const second = await generateSchemaMarkdown({ migrations: baseMigrations });
    assert.equal(first, second);

    const nextSeq = String(baseMigrations.length + 1).padStart(4, "0");
    const withDataOnlyMigration: Migration[] = [
      ...baseMigrations,
      {
        id: `${nextSeq}_seed_extra_state`,
        sql: `INSERT INTO states (id, project_id, name, kind, sort_order, created_at, updated_at)
              VALUES ('00000000-0000-4000-8000-000000000099', NULL, 'review', 'open', 15, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');`,
      },
    ];

    const afterDataMigration = await generateSchemaMarkdown({
      migrations: withDataOnlyMigration,
    });
    assert.equal(afterDataMigration, first);
  });

  it("detects schema drift and normalizes CRLF line endings", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoshin-schema-docs-"));
    try {
      const outputPath = path.join(tmpDir, "schema.md");
      const baseMigrations = loadDefaultMigrations();

      // Missing file reports drift
      const missingCheck = await checkSchemaDocs({ outputPath, migrations: baseMigrations });
      assert.equal(missingCheck.upToDate, false);
      assert.equal(missingCheck.actual, null);

      // Written file passes check (including with CRLF line endings)
      await writeSchemaDocs({ outputPath, migrations: baseMigrations });
      const content = fs.readFileSync(outputPath, "utf8");
      fs.writeFileSync(outputPath, content.replaceAll("\n", "\r\n"), "utf8");
      const crlfCheck = await checkSchemaDocs({ outputPath, migrations: baseMigrations });
      assert.equal(crlfCheck.upToDate, true);

      // Adding a schema-changing migration triggers drift
      const nextSeq = String(baseMigrations.length + 1).padStart(4, "0");
      const withSchemaChange: Migration[] = [
        ...baseMigrations,
        {
          id: `${nextSeq}_add_notes_table`,
          sql: `CREATE TABLE notes (
                  id TEXT PRIMARY KEY,
                  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
                  body TEXT NOT NULL
                );`,
        },
      ];

      const driftedCheck = await checkSchemaDocs({ outputPath, migrations: withSchemaChange });
      assert.equal(driftedCheck.upToDate, false);
      assert.match(driftedCheck.expected, /### `notes`/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("matches the committed docs/schema.md", async () => {
    const result = await checkSchemaDocs();
    assert.equal(
      result.upToDate,
      true,
      'Committed docs/schema.md is out of date. Run "npm run docs:schema".',
    );
  });
});
