import fs from "node:fs";
import path from "node:path";
import { backup as sqliteBackup, type DatabaseSync } from "node:sqlite";

export type BackupKind = "migration" | "manual";

export type BackupErrorCode =
  | "BACKUP_IN_MEMORY_UNSUPPORTED"
  | "BACKUP_DIR_CREATE_FAILED"
  | "BACKUP_FAILED";

export const DEFAULT_MAX_MIGRATION_BACKUPS = 10;

const BACKUPS_ROOT_DIR = "backups";
const BACKUP_SUBDIRS: Record<BackupKind, string> = {
  migration: "migrations",
  manual: "manual",
};

export interface BackupErrorDetails {
  readonly code: BackupErrorCode;
  readonly kind: BackupKind;
  readonly sourcePath: string;
  readonly destinationPath: string;
  readonly cause?: unknown;
}

export class BackupError extends Error {
  readonly code: BackupErrorCode;
  readonly kind: BackupKind;
  readonly sourcePath: string;
  readonly destinationPath: string;

  constructor(message: string, details: BackupErrorDetails) {
    super(message, { cause: details.cause });
    this.name = "BackupError";
    this.code = details.code;
    this.kind = details.kind;
    this.sourcePath = details.sourcePath;
    this.destinationPath = details.destinationPath;
  }
}

export interface CreateBackupOptions {
  readonly dbPath?: string;
  readonly kind?: BackupKind;
  readonly destinationPath?: string;
  readonly label?: string;
  readonly timestamp?: Date;
  readonly maxBackups?: number;
  readonly backupFn?: typeof sqliteBackup;
}

export interface BackupResult {
  readonly path: string;
  readonly kind: BackupKind;
  readonly createdAt: string;
  readonly pagesTransferred: number;
  readonly prunedPaths: readonly string[];
}

export interface BackupEntry {
  readonly path: string;
  readonly fileName: string;
  readonly kind: BackupKind;
  readonly sizeBytes: number;
  readonly modifiedAt: string;
}

export interface IntegrityCheckResult {
  readonly ok: boolean;
  readonly messages: readonly string[];
}

function sanitizeLabel(rawLabel: string): string {
  return rawLabel
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

export function formatBackupTimestamp(date: Date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, "-");
}

export function resolveBackupDir(dbPath: string, kind: BackupKind): string {
  if (dbPath === ":memory:") {
    throw new BackupError(
      "Cannot derive a backup directory for an in-memory database without an explicit destinationPath.",
      {
        code: "BACKUP_IN_MEMORY_UNSUPPORTED",
        kind,
        sourcePath: dbPath,
        destinationPath: "",
      },
    );
  }

  return path.join(path.dirname(path.resolve(dbPath)), BACKUPS_ROOT_DIR, BACKUP_SUBDIRS[kind]);
}

export function formatBackupFileName(
  kind: BackupKind,
  options: { readonly label?: string; readonly timestamp?: Date } = {},
): string {
  const stamp = formatBackupTimestamp(options.timestamp);
  const tag = kind === "migration" ? "pre-migration" : "manual";
  const cleanedLabel = options.label ? sanitizeLabel(options.label) : "";
  return cleanedLabel ? `${stamp}-${tag}-${cleanedLabel}.db` : `${stamp}-${tag}.db`;
}

function resolveUniqueDestination(dir: string, fileName: string): string {
  const candidate = path.join(dir, fileName);
  if (!fs.existsSync(candidate)) {
    return candidate;
  }

  const ext = path.extname(fileName);
  const stem = fileName.slice(0, -ext.length);
  for (let suffix = 2; suffix < 10_000; suffix += 1) {
    const nextCandidate = path.join(dir, `${stem}-${suffix}${ext}`);
    if (!fs.existsSync(nextCandidate)) {
      return nextCandidate;
    }
  }

  throw new Error(`Could not allocate a unique backup filename in "${dir}".`);
}

export function listBackups(dbPath: string, kind: BackupKind): BackupEntry[] {
  const dir = resolveBackupDir(dbPath, kind);
  if (!fs.existsSync(dir)) {
    return [];
  }

  const entries = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".db"))
    .map((entry) => {
      const fullPath = path.join(dir, entry.name);
      const stat = fs.statSync(fullPath);
      return {
        path: fullPath,
        fileName: entry.name,
        kind,
        sizeBytes: stat.size,
        modifiedAt: stat.mtime.toISOString(),
      };
    });

  // Sort newest first by filename (ISO timestamp prefix), breaking ties reverse-lexicographically.
  entries.sort((a, b) => (a.fileName > b.fileName ? -1 : a.fileName < b.fileName ? 1 : 0));
  return entries;
}

export function pruneBackups(backupDir: string, keepCount: number): string[] {
  if (!Number.isInteger(keepCount) || keepCount < 1) {
    throw new Error(`Invalid keepCount "${keepCount}": must be a positive integer.`);
  }

  if (!fs.existsSync(backupDir)) {
    return [];
  }

  const files = fs
    .readdirSync(backupDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".db"))
    .map((entry) => entry.name)
    .sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));

  const toDelete = files.slice(keepCount);
  const removed: string[] = [];

  for (const fileName of toDelete) {
    const fullPath = path.join(backupDir, fileName);
    fs.rmSync(fullPath, { force: true });
    removed.push(fullPath);
  }

  return removed;
}

export async function createBackup(
  db: DatabaseSync,
  options: CreateBackupOptions = {},
): Promise<BackupResult> {
  const kind: BackupKind = options.kind ?? "manual";
  const sourcePath = options.dbPath ?? ":unknown:";
  const now = options.timestamp ?? new Date();
  const createdAt = now.toISOString();

  let destinationPath: string;
  let managedDir: string | null = null;

  if (options.destinationPath) {
    destinationPath = path.resolve(options.destinationPath);
  } else {
    if (!options.dbPath || options.dbPath === ":memory:") {
      throw new BackupError(
        "Cannot create a backup without either a file-backed dbPath or an explicit destinationPath.",
        {
          code: "BACKUP_IN_MEMORY_UNSUPPORTED",
          kind,
          sourcePath,
          destinationPath: "",
        },
      );
    }
    managedDir = resolveBackupDir(options.dbPath, kind);
    const fileName = formatBackupFileName(kind, {
      ...(options.label !== undefined ? { label: options.label } : {}),
      timestamp: now,
    });
    destinationPath = resolveUniqueDestination(managedDir, fileName);
  }

  const destinationDir = path.dirname(destinationPath);
  try {
    fs.mkdirSync(destinationDir, { recursive: true });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new BackupError(
      `Failed to create backup directory "${destinationDir}" (${reason}). Original database was not modified.`,
      {
        code: "BACKUP_DIR_CREATE_FAILED",
        kind,
        sourcePath,
        destinationPath,
        cause: error,
      },
    );
  }

  const tempPath = `${destinationPath}.tmp-${process.pid}-${Date.now()}`;
  const runBackup = options.backupFn ?? sqliteBackup;

  let pagesTransferred: number;
  try {
    pagesTransferred = await runBackup(db, tempPath);
    fs.renameSync(tempPath, destinationPath);
  } catch (error) {
    try {
      fs.rmSync(tempPath, { force: true });
    } catch {
      // Ignore cleanup errors so the original backup error is preserved.
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new BackupError(
      `Failed to create ${kind} backup at "${destinationPath}" (${reason}). Original database was not modified.`,
      {
        code: "BACKUP_FAILED",
        kind,
        sourcePath,
        destinationPath,
        cause: error,
      },
    );
  }

  let prunedPaths: string[] = [];
  if (managedDir && options.maxBackups !== undefined) {
    prunedPaths = pruneBackups(managedDir, options.maxBackups);
  }

  return {
    path: destinationPath,
    kind,
    createdAt,
    pagesTransferred,
    prunedPaths,
  };
}

export function verifyDatabaseIntegrity(db: DatabaseSync): IntegrityCheckResult {
  const rows = db.prepare("PRAGMA integrity_check;").all() as unknown as Array<{
    integrity_check: string;
  }>;
  const messages = rows.map((row) => row.integrity_check);
  return {
    ok: messages.length === 1 && messages[0] === "ok",
    messages,
  };
}
