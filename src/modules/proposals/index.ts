import type { HoshinModule } from "../types.ts";
import { proposalCliCommand, stateCliCommand } from "./cli.ts";
import { PROPOSAL_TOOLS } from "./tools.ts";

export * from "./store.ts";
export {
  PROPOSAL_TOOLS,
  proposalCreateTool,
  proposalGetTool,
  proposalListTool,
  proposalSearchTool,
  proposalUpdateTool,
  stateCreateTool,
} from "./tools.ts";
export { proposalCliCommand, stateCliCommand } from "./cli.ts";

export const proposalsModule: HoshinModule = {
  name: "proposals",
  description: "Pre-ticket proposal capture, triage, cross-state search, and session provenance.",
  instructions:
    "Use proposal_list for active proposals (with parked/closed counts), proposal_search across all states, proposal_create/proposal_update for edits and promotion/rejection, and state_create when a custom workflow state is needed.",
  tools: PROPOSAL_TOOLS,
  cliCommands: [proposalCliCommand, stateCliCommand],
};
