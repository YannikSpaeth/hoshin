import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { openDatabase } from "../src/core/database.ts";
import type { Migration } from "../src/core/migrations.ts";

export const DEFAULT_SCHEMA_DOC_PATH = fileURLToPath(
  new URL("../docs/schema.md", import.meta.url),
);

export const EXCLUDED_TABLES = new Set(["schema_migrations"]);

export interface ColumnSchema {
  readonly name: string;
  readonly type: string;
  readonly notNull: boolean;
  readonly defaultValue: string | null;
  readonly primaryKeyOrder: number;
}

export interface ForeignKeySchema {
  readonly id: number;
  readonly from: string;
  readonly table: string;
  readonly to: string;
  readonly onUpdate: string;
  readonly onDelete: string;
}

export interface IndexSchema {
  readonly name: string;
  readonly unique: boolean;
  readonly origin: string;
  readonly partial: boolean;
  readonly columns: readonly string[];
  readonly whereClause: string | null;
}

export interface TableSchema {
  readonly name: string;
  readonly columns: readonly ColumnSchema[];
  readonly foreignKeys: readonly ForeignKeySchema[];
  readonly indexes: readonly IndexSchema[];
  readonly checkConstraints: readonly string[];
}

export interface DatabaseSchema {
  readonly tables: readonly TableSchema[];
}

interface SqliteMasterRow {
  name: string;
  sql: string | null;
}

interface PragmaTableInfoRow {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}

interface PragmaForeignKeyRow {
  id: number;
  seq: number;
  table: string;
  from: string;
  to: string;
  on_update: string;
  on_delete: string;
  match: string;
}

interface PragmaIndexListRow {
  seq: number;
  name: string;
  unique: number;
  origin: string;
  partial: number;
}

interface PragmaIndexInfoRow {
  seqno: number;
  cid: number;
  name: string | null;
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function normalizeLineEndings(text: string): string {
  return text.replaceAll("\r\n", "\n");
}

function escapeMarkdownCell(text: string): string {
  return text.replaceAll("|", "\\|").replaceAll("\n", " ");
}

function extractWhereClause(indexSql: string | null): string | null {
  if (!indexSql) {
    return null;
  }
  const match = /\bWHERE\s+(.+)$/is.exec(indexSql.trim());
  if (!match?.[1]) {
    return null;
  }
  return match[1].trim().replace(/;$/, "").replace(/\s+/g, " ");
}

function extractCheckConstraints(tableSql: string | null): string[] {
  if (!tableSql) {
    return [];
  }

  const results: string[] = [];
  const pattern = /\bCHECK\s*\(/gi;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(tableSql)) !== null) {
    const startIndex = match.index + match[0].length;
    let depth = 1;
    let cursor = startIndex;
    let inSingleQuote = false;
    let inDoubleQuote = false;

    while (cursor < tableSql.length && depth > 0) {
      const ch = tableSql[cursor];
      if (ch === "'" && !inDoubleQuote) {
        inSingleQuote = !inSingleQuote;
      } else if (ch === '"' && !inSingleQuote) {
        inDoubleQuote = !inDoubleQuote;
      } else if (!inSingleQuote && !inDoubleQuote) {
        if (ch === "(") {
          depth += 1;
        } else if (ch === ")") {
          depth -= 1;
        }
      }
      cursor += 1;
    }

    if (depth === 0) {
      const expression = tableSql
        .slice(startIndex, cursor - 1)
        .trim()
        .replace(/\s+/g, " ");
      if (expression.length > 0) {
        results.push(expression);
      }
    }
  }

  return results;
}

export function inspectSchema(
  db: DatabaseSync,
  excludedTables: ReadonlySet<string> = EXCLUDED_TABLES,
): DatabaseSchema {
  const tableRows = db
    .prepare(
      `SELECT name, sql
       FROM sqlite_master
       WHERE type = 'table'
         AND name NOT LIKE 'sqlite_%'
       ORDER BY name ASC`,
    )
    .all() as unknown as SqliteMasterRow[];

  const indexSqlRows = db
    .prepare(
      `SELECT name, sql
       FROM sqlite_master
       WHERE type = 'index'
         AND name NOT LIKE 'sqlite_%'`,
    )
    .all() as unknown as SqliteMasterRow[];

  const indexSqlByName = new Map<string, string | null>(
    indexSqlRows.map((row) => [row.name, row.sql]),
  );

  const tables: TableSchema[] = [];

  for (const row of tableRows) {
    if (excludedTables.has(row.name)) {
      continue;
    }

    const quotedTable = quoteIdentifier(row.name);

    const columnRows = db
      .prepare(`PRAGMA table_info(${quotedTable})`)
      .all() as unknown as PragmaTableInfoRow[];

    const columns: ColumnSchema[] = columnRows.map((col) => ({
      name: col.name,
      type: col.type || "ANY",
      notNull: col.notnull === 1 || col.pk > 0,
      defaultValue: col.dflt_value,
      primaryKeyOrder: col.pk,
    }));

    const fkRows = db
      .prepare(`PRAGMA foreign_key_list(${quotedTable})`)
      .all() as unknown as PragmaForeignKeyRow[];

    const foreignKeys: ForeignKeySchema[] = fkRows
      .map((fk) => ({
        id: fk.id,
        from: fk.from,
        table: fk.table,
        to: fk.to,
        onUpdate: fk.on_update,
        onDelete: fk.on_delete,
      }))
      .sort((a, b) =>
        a.from !== b.from
          ? a.from.localeCompare(b.from)
          : a.table !== b.table
            ? a.table.localeCompare(b.table)
            : a.to.localeCompare(b.to),
      );

    const indexListRows = db
      .prepare(`PRAGMA index_list(${quotedTable})`)
      .all() as unknown as PragmaIndexListRow[];

    const indexes: IndexSchema[] = indexListRows
      .filter((idx) => idx.origin !== "pk")
      .map((idx) => {
        const infoRows = db
          .prepare(`PRAGMA index_info(${quoteIdentifier(idx.name)})`)
          .all() as unknown as PragmaIndexInfoRow[];
        const idxColumns = infoRows
          .sort((a, b) => a.seqno - b.seqno)
          .map((info) => info.name ?? "<expr>");
        return {
          name: idx.name,
          unique: idx.unique === 1,
          origin: idx.origin,
          partial: idx.partial === 1,
          columns: idxColumns,
          whereClause: extractWhereClause(indexSqlByName.get(idx.name) ?? null),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    tables.push({
      name: row.name,
      columns,
      foreignKeys,
      indexes,
      checkConstraints: extractCheckConstraints(row.sql),
    });
  }

  return { tables };
}

function getSingleColumnUniqueSet(table: TableSchema): Set<string> {
  const uniqueCols = new Set<string>();
  for (const idx of table.indexes) {
    if (idx.unique && !idx.partial && idx.columns.length === 1) {
      const col = idx.columns[0];
      if (col) {
        uniqueCols.add(col);
      }
    }
  }
  return uniqueCols;
}

function renderMermaidErDiagram(schema: DatabaseSchema): string {
  const lines: string[] = ["```mermaid", "erDiagram"];

  for (const table of schema.tables) {
    const fkCols = new Set(table.foreignKeys.map((fk) => fk.from));
    const ukCols = getSingleColumnUniqueSet(table);

    lines.push(`  ${table.name} {`);
    for (const col of table.columns) {
      const keys: string[] = [];
      if (col.primaryKeyOrder > 0) {
        keys.push("PK");
      }
      if (fkCols.has(col.name)) {
        keys.push("FK");
      }
      if (ukCols.has(col.name)) {
        keys.push("UK");
      }
      const keySuffix = keys.length > 0 ? ` ${keys.join(",")}` : "";
      const mermaidType = col.type.trim().replace(/\s+/g, "_") || "ANY";
      lines.push(`    ${mermaidType} ${col.name}${keySuffix}`);
    }
    lines.push("  }");
  }

  const relationships: Array<{
    parent: string;
    child: string;
    from: string;
    nullable: boolean;
  }> = [];

  for (const table of schema.tables) {
    const colByName = new Map(table.columns.map((c) => [c.name, c]));
    for (const fk of table.foreignKeys) {
      const col = colByName.get(fk.from);
      relationships.push({
        parent: fk.table,
        child: table.name,
        from: fk.from,
        nullable: col ? !col.notNull : false,
      });
    }
  }

  relationships.sort((a, b) =>
    a.parent !== b.parent
      ? a.parent.localeCompare(b.parent)
      : a.child !== b.child
        ? a.child.localeCompare(b.child)
        : a.from.localeCompare(b.from),
  );

  if (relationships.length > 0) {
    lines.push("");
    for (const rel of relationships) {
      const connector = rel.nullable ? "|o--o{" : "||--o{";
      lines.push(`  ${rel.parent} ${connector} ${rel.child} : "${rel.from}"`);
    }
  }

  lines.push("```");
  return lines.join("\n");
}

function renderTableSection(table: TableSchema): string {
  const fkByColumn = new Map<string, ForeignKeySchema[]>();
  for (const fk of table.foreignKeys) {
    const existing = fkByColumn.get(fk.from) ?? [];
    existing.push(fk);
    fkByColumn.set(fk.from, existing);
  }
  const ukCols = getSingleColumnUniqueSet(table);

  const lines: string[] = [
    `### \`${table.name}\``,
    "",
    "| Column | Type | Nullable | Default | Keys |",
    "| --- | --- | --- | --- | --- |",
  ];

  for (const col of table.columns) {
    const keys: string[] = [];
    if (col.primaryKeyOrder > 0) {
      keys.push("PK");
    }
    const fks = fkByColumn.get(col.name) ?? [];
    for (const fk of fks) {
      keys.push(`FK -> \`${fk.table}(${fk.to})\``);
    }
    if (ukCols.has(col.name)) {
      keys.push("UNIQUE");
    }

    const defaultCell = col.defaultValue === null ? "—" : `\`${escapeMarkdownCell(col.defaultValue)}\``;
    const keysCell = keys.length > 0 ? keys.join(", ") : "—";
    lines.push(
      `| \`${col.name}\` | \`${escapeMarkdownCell(col.type)}\` | ${col.notNull ? "No" : "Yes"} | ${defaultCell} | ${keysCell} |`,
    );
  }

  if (table.foreignKeys.length > 0) {
    lines.push("", "**Foreign keys:**");
    for (const fk of table.foreignKeys) {
      const actions: string[] = [];
      if (fk.onDelete && fk.onDelete !== "NO ACTION") {
        actions.push(`ON DELETE ${fk.onDelete}`);
      }
      if (fk.onUpdate && fk.onUpdate !== "NO ACTION") {
        actions.push(`ON UPDATE ${fk.onUpdate}`);
      }
      const actionSuffix = actions.length > 0 ? ` (${actions.join(", ")})` : "";
      lines.push(`- \`${fk.from}\` -> \`${fk.table}(${fk.to})\`${actionSuffix}`);
    }
  }

  if (table.checkConstraints.length > 0) {
    lines.push("", "**Check constraints:**");
    for (const check of table.checkConstraints) {
      lines.push(`- \`${check}\``);
    }
  }

  const explicitIndexes = table.indexes.filter((idx) => idx.origin === "c");
  if (explicitIndexes.length > 0) {
    lines.push("", "**Indexes:**");
    for (const idx of explicitIndexes) {
      const uniqueLabel = idx.unique ? "UNIQUE " : "";
      const whereSuffix = idx.whereClause ? ` \`WHERE ${idx.whereClause}\`` : "";
      lines.push(
        `- \`${idx.name}\` (${uniqueLabel}on \`${idx.columns.join(", ")}\`)${whereSuffix}`,
      );
    }
  }

  return lines.join("\n");
}

export function renderSchemaMarkdown(schema: DatabaseSchema): string {
  const sections: string[] = [
    "<!-- Generated from SQLite migrations by scripts/schema-docs.ts. Do not edit manually. -->",
    "# Database Schema",
    "",
    "Auto-generated from a freshly migrated SQLite database. Regenerate after schema changes with:",
    "",
    "```bash",
    "npm run docs:schema",
    "```",
    "",
    "> **Note:** Hoshin also maintains an internal `schema_migrations (id, applied_at)` table to track applied SQL migrations. It is omitted below to keep this reference focused on application data.",
    "",
    "## Entity Relationship Diagram",
    "",
    renderMermaidErDiagram(schema),
    "",
    "## Tables",
    "",
    ...schema.tables.flatMap((table, index) =>
      index === 0 ? [renderTableSection(table)] : ["", renderTableSection(table)],
    ),
  ];

  return `${sections.join("\n")}\n`;
}

export async function generateSchemaMarkdown(
  options: { readonly migrations?: readonly Migration[] } = {},
): Promise<string> {
  const hoshinDb = await openDatabase({
    dbPath: ":memory:",
    ...(options.migrations ? { migrations: options.migrations } : {}),
  });

  try {
    const schema = inspectSchema(hoshinDb.db);
    return renderSchemaMarkdown(schema);
  } finally {
    hoshinDb.close();
  }
}

export interface SchemaDocCheckResult {
  readonly upToDate: boolean;
  readonly expected: string;
  readonly actual: string | null;
}

export async function checkSchemaDocs(
  options: {
    readonly outputPath?: string;
    readonly migrations?: readonly Migration[];
  } = {},
): Promise<SchemaDocCheckResult> {
  const outputPath = options.outputPath ?? DEFAULT_SCHEMA_DOC_PATH;
  const expected = normalizeLineEndings(
    await generateSchemaMarkdown(
      options.migrations ? { migrations: options.migrations } : {},
    ),
  );

  if (!fs.existsSync(outputPath)) {
    return { upToDate: false, expected, actual: null };
  }

  const actual = normalizeLineEndings(fs.readFileSync(outputPath, "utf8"));
  return {
    upToDate: actual === expected,
    expected,
    actual,
  };
}

export async function writeSchemaDocs(
  options: {
    readonly outputPath?: string;
    readonly migrations?: readonly Migration[];
  } = {},
): Promise<string> {
  const outputPath = options.outputPath ?? DEFAULT_SCHEMA_DOC_PATH;
  const markdown = await generateSchemaMarkdown(
    options.migrations ? { migrations: options.migrations } : {},
  );
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, markdown, "utf8");
  return outputPath;
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const isCheck = args.has("--check");

  if (isCheck) {
    const result = await checkSchemaDocs();
    if (!result.upToDate) {
      const reason =
        result.actual === null
          ? "docs/schema.md is missing."
          : "docs/schema.md is out of date with migrations.";
      console.error(
        `${reason} Run "npm run docs:schema" and commit the updated file.`,
      );
      process.exitCode = 1;
      return;
    }
    console.log("docs/schema.md is up to date.");
    return;
  }

  await writeSchemaDocs();
  console.log("Generated docs/schema.md.");
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  await main();
}
