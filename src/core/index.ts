export const APP_NAME = "hoshin";

export {
  formatActionableError,
  HoshinError,
  type ActionableErrorPayload,
} from "./errors.ts";
export {
  extractSessionFromMeta,
  normalizeSessionPointer,
  OPENCODE_SESSION_META_KEY,
  resolveSession,
  sessionPointerSchema,
  type SessionPointer,
} from "./session.ts";
export { APP_VERSION } from "./version.ts";

export {
  BackupError,
  createBackup,
  DEFAULT_MAX_MIGRATION_BACKUPS,
  formatBackupFileName,
  formatBackupTimestamp,
  listBackups,
  pruneBackups,
  resolveBackupDir,
  verifyDatabaseIntegrity,
  type BackupEntry,
  type BackupErrorCode,
  type BackupErrorDetails,
  type BackupKind,
  type BackupResult,
  type CreateBackupOptions,
  type IntegrityCheckResult,
} from "./backups.ts";
export {
  HoshinDatabase,
  openDatabase,
  type ApplyMigrationsWithBackupOptions,
  type OpenDatabaseOptions,
} from "./database.ts";
export {
  applyMigrations,
  ensureMigrationsTable,
  getAppliedMigrations,
  getPendingMigrations,
  hasUserTables,
  loadDefaultMigrations,
  loadMigrationsFromDir,
  validateMigrations,
  type AppliedMigration,
  type Migration,
} from "./migrations.ts";
export {
  DB_PATH_ENV_VAR,
  normalizeIdentifier,
  normalizeLocalPath,
  normalizeProjectSlug,
  resolveDbPath,
  type ResolveDbPathOptions,
} from "./paths.ts";
export {
  createProject,
  findGitRoot,
  findMainGitRoot,
  findProjectByPath,
  getProjectById,
  getProjectBySlug,
  listProjectPaths,
  listProjects,
  mapProjectPath,
  resolveProject,
  type CreateProjectInput,
  type Project,
  type ProjectPath,
  type ProjectResolutionSource,
  type ResolvedProject,
  type ResolveProjectOptions,
} from "./projects.ts";
export {
  createState,
  DEFAULT_STATE_IDS,
  getStateByName,
  listStates,
  PROPOSAL_STATE_IDS,
  STATE_KINDS,
  type CreateStateInput,
  type ListStatesOptions,
  type State,
  type StateKind,
} from "./states.ts";
export {
  createTag,
  deleteTag,
  getTagByName,
  listTags,
  type CreateTagInput,
  type ListTagsOptions,
  type Tag,
} from "./tags.ts";
