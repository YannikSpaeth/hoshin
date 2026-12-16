import { projectModule } from "./project/index.ts";
import { proposalsModule } from "./proposals/index.ts";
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

/**
 * Static module registry.
 * Adding or removing a capability module touches only its folder under `src/modules/<name>/`
 * and this array (plus any numbered SQL migration in `migrations/` if it adds tables).
 */
export const DEFAULT_MODULES: readonly HoshinModule[] = [
  projectModule,
  proposalsModule,
];
