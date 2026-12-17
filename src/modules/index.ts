import { projectModule } from "./project/index.ts";
import { threadsModule } from "./threads/index.ts";
import type { HoshinModule } from "./types.ts";

export {
  defineTool,
  type HoshinCliCommand,
  type HoshinCliContext,
  type HoshinModule,
  type HoshinPromptDefinition,
  type HoshinPromptMessage,
  type HoshinResourceDefinition,
  type HoshinToolContext,
  type HoshinToolDefinition,
  type PromptArgsShape,
  type RegisteredToolDefinition,
  type ToolAnnotationsHint,
} from "./types.ts";

export { projectModule } from "./project/index.ts";
export {
  createThread,
  getQuestionCounts,
  getThread,
  getThreadCounts,
  listThreads,
  QUESTION_SORT_FIELDS,
  QUESTION_STATUS_FILTERS,
  QUESTION_STATUSES,
  questionCliCommand,
  questionUpsertTool,
  SORT_DIRECTIONS,
  THREAD_LIST_STATUS_FILTERS,
  THREAD_SORT_FIELDS,
  THREAD_STATUSES,
  THREAD_TOOLS,
  threadCliCommand,
  threadCreateTool,
  threadGetTool,
  threadListTool,
  threadsModule,
  threadUpdateTool,
  updateThread,
  upsertQuestion,
  type CreateThreadInput,
  type GetThreadOptions,
  type GetThreadResult,
  type JsonObject,
  type ListThreadsOptions,
  type ListThreadsResult,
  type QuestionCounts,
  type QuestionRecord,
  type QuestionSortField,
  type QuestionStatus,
  type QuestionStatusFilter,
  type SortDirection,
  type ThreadCounts,
  type ThreadListStatusFilter,
  type ThreadRecord,
  type ThreadSortField,
  type ThreadStatus,
  type UpdateThreadInput,
  type UpsertQuestionInput,
  type UpsertQuestionResult,
} from "./threads/index.ts";

/**
 * Static module registry.
 * Adding or removing a capability module touches only its folder under `src/modules/<name>/`
 * and this array (plus any numbered SQL migration in `migrations/` if it adds tables).
 */
export const DEFAULT_MODULES: readonly HoshinModule[] = [projectModule, threadsModule];
