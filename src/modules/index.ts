import { projectModule } from "./project/index.ts";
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

/**
 * Static module registry.
 * Adding or removing a capability module touches only its folder under `src/modules/<name>/`
 * and this array (plus any numbered SQL migration in `migrations/` if it adds tables).
 */
export const DEFAULT_MODULES: readonly HoshinModule[] = [
  projectModule,
];
