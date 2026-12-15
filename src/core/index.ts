export const APP_NAME = "hoshin";

export { CORE_MIGRATIONS, CORE_MODULE_NAME, DEFAULT_STATE_IDS } from "./core-migrations.ts";
export { HoshinDatabase, openDatabase, type OpenDatabaseOptions } from "./database.ts";
export {
  applyModuleMigrations,
  ensureMigrationsTable,
  getAppliedMigrations,
  loadMigrationsFromDir,
  loadModuleMigrations,
  validateMigrationSet,
  type AppliedMigration,
  type Migration,
  type ModuleMigrationSet,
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
  getStateByName,
  listStates,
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
