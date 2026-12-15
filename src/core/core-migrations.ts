import { loadMigrationsFromDir, type ModuleMigrationSet } from "./migrations.ts";

export const CORE_MODULE_NAME = "core";

export const DEFAULT_STATE_IDS = {
  open: "00000000-0000-4000-8000-000000000001",
  parked: "00000000-0000-4000-8000-000000000002",
  done: "00000000-0000-4000-8000-000000000003",
  dropped: "00000000-0000-4000-8000-000000000004",
} as const;

export const CORE_MIGRATIONS: ModuleMigrationSet = loadMigrationsFromDir(
  CORE_MODULE_NAME,
  new URL("./migrations", import.meta.url),
);
