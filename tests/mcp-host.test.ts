import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod";
import {
  createHoshinMcpServer,
  DEFAULT_MODULES,
  defineTool,
  OPENCODE_SESSION_META_KEY,
  openDatabase,
  type HoshinModule,
} from "../src/index.ts";

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function connectInMemory(options: {
  cwd: string;
  modules?: readonly HoshinModule[];
}) {
  const db = await openDatabase({ dbPath: ":memory:" });
  const server = createHoshinMcpServer({
    db,
    cwd: options.cwd,
    ...(options.modules ? { modules: options.modules } : {}),
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "hoshin-test-client", version: "0.0.1" });

  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  return {
    db,
    server,
    client,
    async close() {
      await client.close();
      await server.close();
      db.close();
    },
  };
}

describe("MCP host", () => {
  it("lists core project tools with lean schemas (fallback session only on write tools)", async () => {
    const tempDir = makeTempDir("hoshin-mcp-list-");
    const harness = await connectInMemory({ cwd: tempDir });
    try {
      const { tools } = await harness.client.listTools();
      const names = tools.map((t) => t.name).sort();
      assert.deepEqual(names, [
        "project_list",
        "project_resolve",
        "proposal_create",
        "proposal_get",
        "proposal_list",
        "proposal_search",
        "proposal_update",
        "session_list",
        "session_register",
        "session_update",
        "state_create",
      ]);

      const listTool = tools.find((t) => t.name === "project_list");
      const resolveTool = tools.find((t) => t.name === "project_resolve");
      assert.ok(listTool);
      assert.ok(resolveTool);

      const listProps = (listTool.inputSchema.properties ?? {}) as Record<string, unknown>;
      const resolveProps = (resolveTool.inputSchema.properties ?? {}) as Record<string, unknown>;
      assert.equal("session" in listProps, false);
      assert.equal("session" in resolveProps, true);
    } finally {
      await harness.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("resolves project, echoes projectId, and degrades session to null when absent", async () => {
    const tempDir = makeTempDir("hoshin-mcp-resolve-");
    const harness = await connectInMemory({ cwd: tempDir });
    try {
      const resolveResult = await harness.client.callTool({
        name: "project_resolve",
        arguments: {},
      });
      assert.equal(resolveResult.isError, undefined);

      const structured = resolveResult.structuredContent as Record<string, unknown>;
      assert.equal(typeof structured["projectId"], "string");
      assert.equal(structured["created"], true);
      assert.equal(structured["session"], null);

      const listResult = await harness.client.callTool({
        name: "project_list",
        arguments: {},
      });
      const listStructured = listResult.structuredContent as {
        projectId: string | null;
        projects: Array<{ id: string }>;
      };
      assert.equal(listStructured.projectId, structured["projectId"]);
      assert.equal(listStructured.projects.length, 1);
      assert.equal(listStructured.projects[0]?.id, structured["projectId"]);

      const resource = await harness.client.readResource({ uri: "hoshin://projects" });
      assert.equal(resource.contents.length, 1);
      const textContent = resource.contents[0] as { text: string };
      const parsedResource = JSON.parse(textContent.text) as { projects: Array<{ id: string }> };
      assert.equal(parsedResource.projects[0]?.id, structured["projectId"]);
    } finally {
      await harness.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("captures OpenCode _meta sessionID automatically and supports fallback session input", async () => {
    const tempDir = makeTempDir("hoshin-mcp-session-");
    const harness = await connectInMemory({ cwd: tempDir });
    try {
      // 1. Automatic capture via _meta["ai.opencode/sessionID"]
      const metaResult = await harness.client.callTool({
        name: "project_resolve",
        arguments: {},
        _meta: { [OPENCODE_SESSION_META_KEY]: "ses_opencode_123" },
      });
      const metaStructured = metaResult.structuredContent as {
        session: { harness: string; session_id: string } | null;
      };
      assert.deepEqual(metaStructured.session, {
        harness: "opencode",
        session_id: "ses_opencode_123",
      });

      // 2. Fallback input when _meta is absent
      const fallbackResult = await harness.client.callTool({
        name: "project_resolve",
        arguments: {
          session: { harness: "claude-code", session_id: "cc_session_9" },
        },
      });
      const fallbackStructured = fallbackResult.structuredContent as {
        session: { harness: string; session_id: string } | null;
      };
      assert.deepEqual(fallbackStructured.session, {
        harness: "claude-code",
        session_id: "cc_session_9",
      });

      // 3. Automatic _meta takes precedence over manual fallback
      const precedenceResult = await harness.client.callTool({
        name: "project_resolve",
        arguments: {
          session: { harness: "claude-code", session_id: "cc_ignored" },
        },
        _meta: { [OPENCODE_SESSION_META_KEY]: "ses_priority_77" },
      });
      const precedenceStructured = precedenceResult.structuredContent as {
        session: { harness: string; session_id: string } | null;
      };
      assert.deepEqual(precedenceStructured.session, {
        harness: "opencode",
        session_id: "ses_priority_77",
      });
    } finally {
      await harness.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("returns actionable errors with next steps on missing project", async () => {
    const tempDir = makeTempDir("hoshin-mcp-error-");
    const harness = await connectInMemory({ cwd: tempDir });
    try {
      const result = await harness.client.callTool({
        name: "project_resolve",
        arguments: { project: "nonexistent-slug", autoCreate: false },
      });

      assert.equal(result.isError, true);
      const payload = result.structuredContent as {
        code: string;
        error: string;
        next?: string;
      };
      assert.equal(payload.code, "PROJECT_NOT_FOUND");
      assert.ok(payload.next && payload.next.includes("project_list"));
    } finally {
      await harness.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("allows adding and removing capability modules without changing host plumbing", async () => {
    const tempDir = makeTempDir("hoshin-mcp-module-");
    const customModule: HoshinModule = {
      name: "notes",
      instructions: "Use note_ping to verify custom module registration.",
      tools: [
        defineTool({
          name: "note_ping",
          description: "Echo a note message with the resolved projectId.",
          inputSchema: {
            message: z.string().min(1),
          },
          handler: (input, ctx) => {
            const resolved = ctx.resolveProject({ autoCreate: true });
            return {
              projectId: resolved?.project.id ?? null,
              echo: input.message,
            };
          },
        }),
      ],
      prompts: [
        {
          name: "note_summary",
          description: "Summarize notes for the active project.",
          handler: () => [{ role: "user", text: "Summarize open notes." }],
        },
      ],
    };

    const withCustom = await connectInMemory({
      cwd: tempDir,
      modules: [...DEFAULT_MODULES, customModule],
    });
    try {
      const { tools } = await withCustom.client.listTools();
      assert.ok(tools.some((t) => t.name === "note_ping"));

      const { prompts } = await withCustom.client.listPrompts();
      assert.ok(prompts.some((p) => p.name === "note_summary"));

      const call = await withCustom.client.callTool({
        name: "note_ping",
        arguments: { message: "hello" },
      });
      const structured = call.structuredContent as { projectId: string; echo: string };
      assert.equal(structured.echo, "hello");
      assert.equal(typeof structured.projectId, "string");
    } finally {
      await withCustom.close();
    }

    const withoutCustom = await connectInMemory({
      cwd: tempDir,
      modules: DEFAULT_MODULES,
    });
    try {
      const { tools } = await withoutCustom.client.listTools();
      assert.equal(tools.some((t) => t.name === "note_ping"), false);
    } finally {
      await withoutCustom.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("rejects duplicate module or tool names at server creation time", async () => {
    const db = await openDatabase({ dbPath: ":memory:" });
    try {
      assert.throws(
        () =>
          createHoshinMcpServer({
            db,
            modules: [...DEFAULT_MODULES, ...DEFAULT_MODULES],
          }),
        /Duplicate module name/,
      );
    } finally {
      db.close();
    }
  });

  it("serves over real stdio transport via the CLI entrypoint", async () => {
    const tempDir = makeTempDir("hoshin-stdio-e2e-");
    const dbPath = path.join(tempDir, "hoshin.db");
    const projectDir = path.join(tempDir, "sample-repo");
    fs.mkdirSync(projectDir, { recursive: true });

    const cliScript = path.resolve("src/cli.ts");
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cliScript, "mcp", "--db", dbPath, "--cwd", projectDir],
    });
    const client = new Client({ name: "hoshin-stdio-test", version: "0.0.1" });

    try {
      await client.connect(transport);
      const result = await client.callTool({
        name: "project_resolve",
        arguments: {},
        _meta: { [OPENCODE_SESSION_META_KEY]: "ses_stdio_e2e" },
      });
      const structured = result.structuredContent as {
        projectId: string;
        project: { slug: string };
        session: { harness: string; session_id: string };
      };
      assert.equal(typeof structured.projectId, "string");
      assert.equal(structured.project.slug, "sample-repo");
      assert.deepEqual(structured.session, {
        harness: "opencode",
        session_id: "ses_stdio_e2e",
      });
    } finally {
      await client.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
