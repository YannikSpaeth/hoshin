import os from "node:os";
import path from "node:path";

export const DB_PATH_ENV_VAR = "HOSHIN_DB_PATH";
const DB_DIR_NAME = "hoshin";
const DB_FILE_NAME = "hoshin.db";

export interface ResolveDbPathOptions {
  readonly dbPath?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly homedir?: string;
}

export function resolveDbPath(options: ResolveDbPathOptions = {}): string {
  const explicitPath = options.dbPath?.trim();
  if (explicitPath) {
    return explicitPath === ":memory:" ? ":memory:" : path.resolve(explicitPath);
  }

  const env = options.env ?? process.env;
  const envPath = env[DB_PATH_ENV_VAR]?.trim();
  if (envPath) {
    return envPath === ":memory:" ? ":memory:" : path.resolve(envPath);
  }

  const platform = options.platform ?? process.platform;
  const home = options.homedir ?? os.homedir();

  if (platform === "win32") {
    const localAppData = env["LOCALAPPDATA"]?.trim() || path.win32.join(home, "AppData", "Local");
    return path.win32.join(localAppData, DB_DIR_NAME, DB_FILE_NAME);
  }

  if (platform === "darwin") {
    return path.posix.join(home, "Library", "Application Support", DB_DIR_NAME, DB_FILE_NAME);
  }

  const xdgDataHome = env["XDG_DATA_HOME"]?.trim() || path.posix.join(home, ".local", "share");
  return path.posix.join(xdgDataHome, DB_DIR_NAME, DB_FILE_NAME);
}

export function normalizeLocalPath(
  inputPath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const resolved = path.resolve(inputPath);
  const root = path.parse(resolved).root;
  const trimmed = resolved.length > root.length ? resolved.replace(/[\\/]+$/, "") : resolved;
  return platform === "win32" ? trimmed.toLowerCase() : trimmed;
}

export function normalizeProjectSlug(rawName: string): string {
  const slug = rawName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (!slug) {
    throw new Error(`Invalid project name "${rawName}": must contain at least one letter or digit.`);
  }

  return slug;
}

export function normalizeIdentifier(rawName: string, label: string): string {
  const normalized = rawName.trim().toLowerCase();
  if (!normalized) {
    throw new Error(`Invalid ${label}: must be a non-empty string.`);
  }
  return normalized;
}
