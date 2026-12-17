import type { HoshinModule } from "../types.ts";
import { questionCliCommand, threadCliCommand } from "./cli.ts";
import { THREAD_TOOLS } from "./tools.ts";

export { questionCliCommand, threadCliCommand } from "./cli.ts";
export {
  createThread,
  getQuestionCounts,
  getThread,
  getThreadCounts,
  listThreads,
  QUESTION_SORT_FIELDS,
  QUESTION_STATUS_FILTERS,
  QUESTION_STATUSES,
  SORT_DIRECTIONS,
  THREAD_LIST_STATUS_FILTERS,
  THREAD_SORT_FIELDS,
  THREAD_STATUSES,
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
} from "./store.ts";
export {
  questionUpsertTool,
  THREAD_TOOLS,
  threadCreateTool,
  threadGetTool,
  threadListTool,
  threadUpdateTool,
} from "./tools.ts";

export const threadsModule: HoshinModule = {
  name: "threads",
  description: "Short-term conversational scratchpad threads and nested questions.",
  instructions:
    "Use thread_list to inspect active/open/parked threads (with closed counts), thread_get to read a thread and its open questions (or filter by status/role/query/time), thread_create/thread_update to track work across PL -> issue -> FL, and question_upsert to record or answer granular questions (with optional parentId roll-ups).",
  tools: THREAD_TOOLS,
  cliCommands: [threadCliCommand, questionCliCommand],
};
