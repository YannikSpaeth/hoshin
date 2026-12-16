import type { HoshinModule } from "../types.ts";
import { sessionCliCommand } from "./cli.ts";
import { SESSION_TOOLS } from "./tools.ts";

export * from "./store.ts";
export {
  SESSION_TOOLS,
  sessionListTool,
  sessionRegisterTool,
  sessionUpdateTool,
} from "./tools.ts";
export { sessionCliCommand } from "./cli.ts";

export const sessionsModule: HoshinModule = {
  name: "sessions",
  description: "Role session registry with atomic PL numbering, parent-child lineage, and compact directory search.",
  instructions:
    "Use session_register on role startup (pass explicit values or 'none'/'auto'/{}), session_list to discover active and past sessions with filters/sorting, and session_update to save summaries or close sessions.",
  tools: SESSION_TOOLS,
  cliCommands: [sessionCliCommand],
};
