import { projectModule } from "./project/index.ts";
import { proposalsModule } from "./proposals/index.ts";
import { sessionsModule } from "./sessions/index.ts";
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
  createExplicitState,
  createProposal,
  getProposalById,
  getProposalCounts,
  linkProposalSession,
  listProposals,
  PROPOSAL_SEARCH_FIELDS,
  PROPOSAL_TOOLS,
  proposalCliCommand,
  proposalCreateTool,
  proposalGetTool,
  proposalListTool,
  proposalSearchTool,
  proposalsModule,
  proposalUpdateTool,
  searchProposals,
  stateCliCommand,
  stateCreateTool,
  updateProposal,
  type CreateExplicitStateInput,
  type CreateProposalInput,
  type ListProposalsOptions,
  type ListProposalsResult,
  type ProposalCounts,
  type ProposalDetail,
  type ProposalPayload,
  type ProposalSearchField,
  type ProposalSessionLink,
  type ProposalSummary,
  type SearchProposalsOptions,
  type SearchProposalsResult,
  type UpdateProposalInput,
} from "./proposals/index.ts";

export {
  FEATURE_LEAD_ROLE,
  getSessionById,
  getSessionCounts,
  listSessions,
  PROJECT_LEAD_ROLE,
  registerSession,
  SESSION_SORT_DIRECTIONS,
  SESSION_SORT_FIELDS,
  SESSION_STATUSES,
  SESSION_TOOLS,
  sessionCliCommand,
  sessionListTool,
  sessionRegisterTool,
  sessionsModule,
  sessionUpdateTool,
  updateSession,
  type ListSessionsOptions,
  type ListSessionsResult,
  type RegisterSessionInput,
  type RegisterSessionResult,
  type SessionCounts,
  type SessionPayload,
  type SessionRecord,
  type SessionSortDirection,
  type SessionSortField,
  type SessionStatus,
  type UpdateSessionInput,
  type UpdateSessionResult,
} from "./sessions/index.ts";

/**
 * Static module registry.
 * Adding or removing a capability module touches only its folder under `src/modules/<name>/`
 * and this array (plus any numbered SQL migration in `migrations/` if it adds tables).
 */
export const DEFAULT_MODULES: readonly HoshinModule[] = [
  projectModule,
  proposalsModule,
  sessionsModule,
];
