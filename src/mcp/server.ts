import type { DatabaseSync } from "node:sqlite";
import type { Readable, Writable } from "node:stream";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  APP_NAME,
  APP_VERSION,
  formatActionableError,
  HoshinDatabase,
  openDatabase,
  resolveProject,
  resolveSession,
  sessionPointerSchema,
  type SessionPointer,
} from "../core/index.ts";
import {
  DEFAULT_MODULES,
  type HoshinModule,
  type HoshinToolContext,
  type RegisteredToolDefinition,
} from "../modules/index.ts";

export interface CreateHoshinMcpServerOptions {
  readonly db: HoshinDatabase | DatabaseSync;
  readonly modules?: readonly HoshinModule[];
  readonly cwd?: string;
  readonly version?: string;
}

export interface StartStdioMcpServerOptions {
  readonly db?: HoshinDatabase | DatabaseSync;
  readonly dbPath?: string;
  readonly modules?: readonly HoshinModule[];
  readonly cwd?: string;
  readonly version?: string;
  readonly stdin?: Readable;
  readonly stdout?: Writable;
}

export interface RunningMcpServer {
  readonly server: McpServer;
  readonly transport: StdioServerTransport;
  close(): Promise<void>;
}

const BASE_INSTRUCTIONS =
  "Hoshin stores shared project state locally. Tools return compact JSON and echo projectId when project-scoped.";

function unwrapDb(db: HoshinDatabase | DatabaseSync): DatabaseSync {
  return db instanceof HoshinDatabase ? db.db : db;
}

function buildInstructions(modules: readonly HoshinModule[]): string {
  const parts = [BASE_INSTRUCTIONS];
  for (const mod of modules) {
    const note = mod.instructions?.trim();
    if (note) {
      parts.push(note);
    }
  }
  return parts.join("\n");
}

function validateModules(modules: readonly HoshinModule[]): void {
  const moduleNames = new Set<string>();
  const toolNames = new Set<string>();
  const promptNames = new Set<string>();
  const resourceUris = new Set<string>();

  for (const mod of modules) {
    if (!mod.name.trim()) {
      throw new Error("Module name must be a non-empty string.");
    }
    if (moduleNames.has(mod.name)) {
      throw new Error(`Duplicate module name "${mod.name}".`);
    }
    moduleNames.add(mod.name);

    for (const tool of mod.tools ?? []) {
      if (toolNames.has(tool.name)) {
        throw new Error(`Duplicate MCP tool name "${tool.name}" in module "${mod.name}".`);
      }
      toolNames.add(tool.name);
    }

    for (const prompt of mod.prompts ?? []) {
      if (promptNames.has(prompt.name)) {
        throw new Error(`Duplicate MCP prompt name "${prompt.name}" in module "${mod.name}".`);
      }
      promptNames.add(prompt.name);
    }

    for (const resource of mod.resources ?? []) {
      if (resourceUris.has(resource.uri)) {
        throw new Error(`Duplicate MCP resource URI "${resource.uri}" in module "${mod.name}".`);
      }
      resourceUris.add(resource.uri);
    }
  }
}

function buildToolContext(
  db: DatabaseSync,
  cwd: string,
  session: SessionPointer | null,
): HoshinToolContext {
  return {
    db,
    cwd,
    session,
    resolveProject: (options) =>
      resolveProject(db, {
        ...options,
        cwd: options?.cwd ?? cwd,
      }),
  };
}

function registerModuleTool(
  server: McpServer,
  tool: RegisteredToolDefinition,
  db: DatabaseSync,
  cwd: string,
): void {
  const inputSchema =
    tool.mutates && !("session" in tool.inputSchema)
      ? {
          ...tool.inputSchema,
          session: sessionPointerSchema
            .optional()
            .describe("Fallback session pointer when client does not send request _meta."),
        }
      : tool.inputSchema;

  server.registerTool(
    tool.name,
    {
      description: tool.description,
      inputSchema,
      ...(tool.annotations ? { annotations: tool.annotations } : {}),
    },
    async (rawArgs, extra) => {
      try {
        const args = (rawArgs ?? {}) as Record<string, unknown>;
        const fallbackSession = tool.mutates
          ? (args["session"] as SessionPointer | undefined)
          : undefined;
        const session = resolveSession(extra._meta, fallbackSession);
        const ctx = buildToolContext(db, cwd, session);
        const result = await tool.handler(args, ctx);

        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
          structuredContent: result,
        };
      } catch (error) {
        const payload = formatActionableError(error);
        return {
          isError: true,
          content: [{ type: "text", text: JSON.stringify(payload) }],
          structuredContent: payload as unknown as Record<string, unknown>,
        };
      }
    },
  );
}

export function createHoshinMcpServer(options: CreateHoshinMcpServerOptions): McpServer {
  const modules = options.modules ?? DEFAULT_MODULES;
  validateModules(modules);

  const db = unwrapDb(options.db);
  const cwd = options.cwd ?? process.cwd();
  const version = options.version ?? APP_VERSION;

  const server = new McpServer(
    { name: APP_NAME, version },
    { instructions: buildInstructions(modules) },
  );

  for (const mod of modules) {
    for (const tool of mod.tools ?? []) {
      registerModuleTool(server, tool, db, cwd);
    }

    for (const prompt of mod.prompts ?? []) {
      if (prompt.argsSchema) {
        server.registerPrompt(
          prompt.name,
          {
            description: prompt.description,
            argsSchema: prompt.argsSchema,
          },
          async (args, extra) => {
            const session = resolveSession(extra._meta);
            const ctx = buildToolContext(db, cwd, session);
            const messages = await prompt.handler(
              args as Record<string, string | undefined>,
              ctx,
            );
            return {
              messages: messages.map((msg) => ({
                role: msg.role,
                content: { type: "text" as const, text: msg.text },
              })),
            };
          },
        );
      } else {
        server.registerPrompt(
          prompt.name,
          { description: prompt.description },
          async (extra) => {
            const session = resolveSession(extra._meta);
            const ctx = buildToolContext(db, cwd, session);
            const messages = await prompt.handler({}, ctx);
            return {
              messages: messages.map((msg) => ({
                role: msg.role,
                content: { type: "text" as const, text: msg.text },
              })),
            };
          },
        );
      }
    }

    for (const resource of mod.resources ?? []) {
      server.registerResource(
        resource.name,
        resource.uri,
        {
          description: resource.description,
          ...(resource.mimeType ? { mimeType: resource.mimeType } : {}),
        },
        async (uri, extra) => {
          const session = resolveSession(extra._meta);
          const ctx = buildToolContext(db, cwd, session);
          const text = await resource.handler(ctx);
          return {
            contents: [
              {
                uri: uri.href,
                ...(resource.mimeType ? { mimeType: resource.mimeType } : {}),
                text,
              },
            ],
          };
        },
      );
    }
  }

  return server;
}

export async function startStdioMcpServer(
  options: StartStdioMcpServerOptions = {},
): Promise<RunningMcpServer> {
  const ownsDb = !options.db;
  const hoshinDb = options.db
    ? null
    : await openDatabase({
        ...(options.dbPath ? { dbPath: options.dbPath } : {}),
      });
  const db = options.db ?? hoshinDb!;

  let closed = false;
  const server = createHoshinMcpServer({
    db,
    ...(options.modules ? { modules: options.modules } : {}),
    ...(options.cwd ? { cwd: options.cwd } : {}),
    ...(options.version ? { version: options.version } : {}),
  });

  const transport = new StdioServerTransport(options.stdin, options.stdout);

  const close = async (): Promise<void> => {
    if (closed) {
      return;
    }
    closed = true;
    try {
      await server.close();
    } finally {
      if (ownsDb && hoshinDb) {
        hoshinDb.close();
      }
    }
  };

  transport.onclose = () => {
    if (!closed && ownsDb && hoshinDb) {
      closed = true;
      hoshinDb.close();
    }
  };

  try {
    await server.connect(transport);
  } catch (error) {
    if (ownsDb && hoshinDb && !closed) {
      closed = true;
      hoshinDb.close();
    }
    throw error;
  }

  return { server, transport, close };
}
