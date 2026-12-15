import type { DatabaseSync } from "node:sqlite";
import type { z } from "zod";
import type {
  HoshinDatabase,
  ResolvedProject,
  ResolveProjectOptions,
  SessionPointer,
} from "../core/index.ts";

export interface HoshinToolContext {
  readonly db: DatabaseSync;
  readonly cwd: string;
  readonly session: SessionPointer | null;
  resolveProject(
    options?: Omit<ResolveProjectOptions, "cwd"> & { readonly cwd?: string },
  ): ResolvedProject | null;
}

export interface ToolAnnotationsHint {
  readonly readOnlyHint?: boolean;
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
  readonly openWorldHint?: boolean;
}

export interface HoshinToolDefinition<TInput extends z.ZodRawShape = z.ZodRawShape> {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: TInput;
  /**
   * Marks tools that create or mutate state.
   * The MCP host automatically adds an optional fallback `session: { harness, session_id }`
   * input field for harnesses that do not send `_meta["ai.opencode/sessionID"]`.
   */
  readonly mutates?: boolean;
  readonly annotations?: ToolAnnotationsHint;
  readonly handler: (
    input: z.infer<z.ZodObject<TInput>>,
    ctx: HoshinToolContext,
  ) => Promise<Record<string, unknown>> | Record<string, unknown>;
}

export interface RegisteredToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: z.ZodRawShape;
  readonly mutates?: boolean;
  readonly annotations?: ToolAnnotationsHint;
  readonly handler: (
    input: Record<string, unknown>,
    ctx: HoshinToolContext,
  ) => Promise<Record<string, unknown>> | Record<string, unknown>;
}

export interface HoshinPromptMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
}

export type PromptArgsShape = Record<string, z.ZodType<string | undefined>>;

export interface HoshinPromptDefinition<TArgs extends PromptArgsShape = PromptArgsShape> {
  readonly name: string;
  readonly description: string;
  readonly argsSchema?: TArgs;
  readonly handler: (
    args: Record<string, string | undefined>,
    ctx: HoshinToolContext,
  ) => Promise<readonly HoshinPromptMessage[]> | readonly HoshinPromptMessage[];
}

export interface HoshinResourceDefinition {
  readonly name: string;
  readonly uri: string;
  readonly description: string;
  readonly mimeType?: string;
  readonly handler: (ctx: HoshinToolContext) => Promise<string> | string;
}

export interface HoshinCliContext {
  readonly db: HoshinDatabase;
  readonly cwd: string;
  readonly stdout: NodeJS.WritableStream;
  readonly stderr: NodeJS.WritableStream;
}

export interface HoshinCliCommand {
  readonly name: string;
  readonly summary: string;
  readonly usage?: string;
  readonly run: (args: readonly string[], ctx: HoshinCliContext) => Promise<number> | number;
}

export interface HoshinModule {
  readonly name: string;
  readonly description?: string;
  readonly instructions?: string;
  readonly tools?: readonly RegisteredToolDefinition[];
  readonly prompts?: readonly HoshinPromptDefinition[];
  readonly resources?: readonly HoshinResourceDefinition[];
  readonly cliCommands?: readonly HoshinCliCommand[];
}

export function defineTool<TInput extends z.ZodRawShape>(
  definition: HoshinToolDefinition<TInput>,
): RegisteredToolDefinition {
  return {
    name: definition.name,
    description: definition.description,
    inputSchema: definition.inputSchema,
    ...(definition.mutates !== undefined ? { mutates: definition.mutates } : {}),
    ...(definition.annotations !== undefined ? { annotations: definition.annotations } : {}),
    handler: (rawInput, ctx) =>
      definition.handler(rawInput as z.infer<z.ZodObject<TInput>>, ctx),
  };
}
