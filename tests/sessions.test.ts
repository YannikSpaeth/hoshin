import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  createHoshinMcpServer,
  createProject,
  HoshinError,
  listSessions,
  OPENCODE_SESSION_META_KEY,
  openDatabase,
  registerSession,
  resolveProject,
  runCli,
  updateSession,
} from "../src/index.ts";

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function invokeCli(
  argv: readonly string[],
  options: { cwd?: string; dbPath?: string } = {},
) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let outText = "";
  let errText = "";
  stdout.on("data", (chunk: Buffer | string) => {
    outText += chunk.toString();
  });
  stderr.on("data", (chunk: Buffer | string) => {
    errText += chunk.toString();
  });

  const code = await runCli(argv, {
    ...options,
    stdout,
    stderr,
  });

  return { code, stdout: outText, stderr: errText };
}

async function connectMcp(cwd: string) {
  const db = await openDatabase({ dbPath: ":memory:" });
  const server = createHoshinMcpServer({ db, cwd });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "hoshin-sessions-test", version: "0.0.1" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  return {
    db,
    client,
    async close() {
      await client.close();
      await server.close();
      db.close();
    },
  };
}

describe("sessions store", () => {
  it("assigns atomic per-project PL #N numbers, supports null pointers, and keeps re-registration idempotent", async () => {
    const store = await openDatabase({ dbPath: ":memory:" });
    try {
      const alpha = createProject(store.db, { name: "Alpha" });
      const beta = createProject(store.db, { name: "Beta" });

      const pl1 = registerSession(store.db, {
        projectId: alpha.id,
        role: "project-lead",
        label: "auto",
        parentSessionId: null,
        externalRef: null,
        summary: "Initial planning",
        payload: { focus: "roadmap" },
        session: { harness: "opencode", session_id: "ses_alpha_pl1" },
      });
      assert.equal(pl1.alreadyRegistered, false);
      assert.equal(pl1.session.label, "PL #1");
      assert.equal(pl1.session.sequenceNumber, 1);
      assert.equal(pl1.session.harness, "opencode");
      assert.equal(pl1.session.sessionId, "ses_alpha_pl1");
      assert.deepEqual(pl1.session.payload, { focus: "roadmap" });

      // Idempotent re-registration returns existing session without burning PL #2
      const duplicate = registerSession(store.db, {
        projectId: alpha.id,
        role: "project-lead",
        label: "auto",
        parentSessionId: null,
        externalRef: null,
        summary: "Retry after compaction",
        payload: {},
        session: { harness: "opencode", session_id: "ses_alpha_pl1" },
      });
      assert.equal(duplicate.alreadyRegistered, true);
      assert.equal(duplicate.session.id, pl1.session.id);
      assert.equal(duplicate.session.sequenceNumber, 1);
      assert.ok(duplicate.reason && duplicate.reason.includes("PL #1"));

      // Harness without a session pointer still increments PL numbering cleanly
      const pl2 = registerSession(store.db, {
        projectId: alpha.id,
        role: "project-lead",
        label: "auto",
        parentSessionId: null,
        externalRef: null,
        summary: "Codex planning session",
        payload: {},
        session: null,
      });
      assert.equal(pl2.alreadyRegistered, false);
      assert.equal(pl2.session.label, "PL #2");
      assert.equal(pl2.session.sequenceNumber, 2);
      assert.equal(pl2.session.harness, null);
      assert.equal(pl2.session.sessionId, null);

      // Separate project gets its own PL #1 sequence
      const betaPl1 = registerSession(store.db, {
        projectId: beta.id,
        role: "project-lead",
        label: "auto",
        parentSessionId: null,
        externalRef: null,
        summary: "Beta kickoff",
        payload: {},
        session: { harness: "opencode", session_id: "ses_beta_pl1" },
      });
      assert.equal(betaPl1.session.label, "PL #1");
      assert.equal(betaPl1.session.sequenceNumber, 1);
    } finally {
      store.close();
    }
  });

  it("supports open role names, FL auto-labeling, parent lineage resolution, and unregistered parents", async () => {
    const store = await openDatabase({ dbPath: ":memory:" });
    try {
      const project = createProject(store.db, { name: "Hoshin" });

      const pl = registerSession(store.db, {
        projectId: project.id,
        role: "project-lead",
        label: "auto",
        parentSessionId: null,
        externalRef: null,
        summary: "Triage",
        payload: {},
        session: { harness: "opencode", session_id: "ses_pl_parent" },
      });

      // FL auto-label from gh#20 and parent linked via harness session_id (resolved to PL UUID)
      const fl = registerSession(store.db, {
        projectId: project.id,
        role: "feature-lead",
        label: "auto",
        parentSessionId: "ses_pl_parent",
        externalRef: "gh#20",
        summary: "Build sessions registry",
        payload: { branch: "feat/issue-20-sessions" },
        session: { harness: "opencode", session_id: "ses_fl_20" },
      });
      assert.equal(fl.session.label, "FL #20");
      assert.equal(fl.session.sequenceNumber, null);
      assert.equal(fl.session.parentSessionId, pl.session.id);

      // Custom role with unregistered external parent ID (e.g. ad-hoc Codex chat)
      const reviewer = registerSession(store.db, {
        projectId: project.id,
        role: "Reviewer",
        label: "Opus Review #20",
        parentSessionId: "codex_adhoc_999",
        externalRef: "gh#20",
        summary: "Cross-model review",
        payload: { model: "claude-opus-5.5" },
        session: null,
      });
      assert.equal(reviewer.session.role, "reviewer");
      assert.equal(reviewer.session.parentSessionId, "codex_adhoc_999");

      // FL with auto label and no externalRef fails with actionable error
      assert.throws(
        () =>
          registerSession(store.db, {
            projectId: project.id,
            role: "feature-lead",
            label: "auto",
            parentSessionId: null,
            externalRef: null,
            summary: null,
            payload: {},
          }),
        (err: unknown) => err instanceof HoshinError && err.code === "LABEL_REQUIRED",
      );

      // Reserved sentinel keywords rejected as literal labels
      assert.throws(
        () =>
          registerSession(store.db, {
            projectId: project.id,
            role: "reviewer",
            label: "none",
            parentSessionId: null,
            externalRef: null,
            summary: null,
            payload: {},
          }),
        (err: unknown) => err instanceof HoshinError && err.code === "INVALID_LABEL",
      );

      // Reusing an existing pointer with a different role throws SESSION_POINTER_CONFLICT
      assert.throws(
        () =>
          registerSession(store.db, {
            projectId: project.id,
            role: "feature-lead",
            label: "FL #99",
            parentSessionId: null,
            externalRef: "gh#99",
            summary: "Accidental reuse",
            payload: {},
            session: { harness: "opencode", session_id: "ses_pl_parent" },
          }),
        (err: unknown) => err instanceof HoshinError && err.code === "SESSION_POINTER_CONFLICT",
      );

      // Parent UUID from a different project is rejected
      const otherProject = createProject(store.db, { name: "Other Project" });
      assert.throws(
        () =>
          registerSession(store.db, {
            projectId: otherProject.id,
            role: "feature-lead",
            label: "FL #1",
            parentSessionId: pl.session.id,
            externalRef: "gh#1",
            summary: null,
            payload: {},
          }),
        (err: unknown) => err instanceof HoshinError && err.code === "INVALID_PARENT_SESSION",
      );

      // Child registered before parent is still found when filtering by parent's UUID later
      const earlyChild = registerSession(store.db, {
        projectId: project.id,
        role: "worker",
        label: "Worker A",
        parentSessionId: "ses_late_parent",
        externalRef: null,
        summary: "Registered before parent",
        payload: {},
      });
      const lateParent = registerSession(store.db, {
        projectId: project.id,
        role: "project-lead",
        label: "auto",
        parentSessionId: null,
        externalRef: null,
        summary: "Registered after child",
        payload: {},
        session: { harness: "opencode", session_id: "ses_late_parent" },
      });
      const foundChildren = listSessions(store.db, {
        projectId: project.id,
        parentSessionId: lateParent.session.id,
      });
      assert.equal(foundChildren.sessions.length, 1);
      assert.equal(foundChildren.sessions[0]?.id, earlyChild.session.id);
    } finally {
      store.close();
    }
  });

  it("filters, searches (including literal %/_), sorts, and counts sessions accurately", async () => {
    const store = await openDatabase({ dbPath: ":memory:" });
    try {
      const project = createProject(store.db, { name: "Search Project" });

      const pl1 = registerSession(store.db, {
        projectId: project.id,
        role: "project-lead",
        label: "auto",
        parentSessionId: null,
        externalRef: null,
        summary: "100% architecture alignment",
        payload: { topic: "schema_v3" },
        session: { harness: "opencode", session_id: "ses_s1" },
      });

      const pl2 = registerSession(store.db, {
        projectId: project.id,
        role: "project-lead",
        label: "auto",
        parentSessionId: null,
        externalRef: null,
        summary: "Backlog grooming",
        payload: {},
        session: { harness: "codex", session_id: "codex_s2" },
      });

      const fl20 = registerSession(store.db, {
        projectId: project.id,
        role: "feature-lead",
        label: "auto",
        parentSessionId: pl1.session.id,
        externalRef: "gh#20",
        summary: "Implement session search",
        payload: { pr: 25 },
        session: { harness: "opencode", session_id: "ses_fl20" },
      });

      // Close pl1
      updateSession(store.db, {
        id: pl1.session.id,
        status: "closed",
        summary: "100% architecture alignment (done)",
      });

      // Default list returns all statuses with counts
      const all = listSessions(store.db, { projectId: project.id });
      assert.equal(all.totalMatched, 3);
      assert.deepEqual(all.counts, { active: 2, closed: 1, total: 3 });

      // Filter by status
      const closedOnly = listSessions(store.db, { projectId: project.id, status: "closed" });
      assert.equal(closedOnly.sessions.length, 1);
      assert.equal(closedOnly.sessions[0]?.id, pl1.session.id);

      // Filter by parentSessionId using parent's harness session_id
      const children = listSessions(store.db, {
        projectId: project.id,
        parentSessionId: "ses_s1",
      });
      assert.equal(children.sessions.length, 1);
      assert.equal(children.sessions[0]?.id, fl20.session.id);

      // Filter by harness
      const codexOnly = listSessions(store.db, { projectId: project.id, harness: "codex" });
      assert.equal(codexOnly.sessions.length, 1);
      assert.equal(codexOnly.sessions[0]?.id, pl2.session.id);

      // Text query with literal '%' and '_' (must not match wildcard rows)
      const percentMatch = listSessions(store.db, { projectId: project.id, query: "100%" });
      assert.equal(percentMatch.sessions.length, 1);
      assert.equal(percentMatch.sessions[0]?.id, pl1.session.id);

      const payloadUnderscore = listSessions(store.db, {
        projectId: project.id,
        query: "schema_v3",
      });
      assert.equal(payloadUnderscore.sessions.length, 1);
      assert.equal(payloadUnderscore.sessions[0]?.id, pl1.session.id);

      // Sort by sequence_number ascending puts PL #1, PL #2 first and NULLs (FL #20) last
      const bySeqAsc = listSessions(store.db, {
        projectId: project.id,
        sortBy: "sequence_number",
        sortDir: "asc",
      });
      assert.deepEqual(
        bySeqAsc.sessions.map((s) => s.label),
        ["PL #1", "PL #2", "FL #20"],
      );

      // Sort by label ascending
      const byLabelAsc = listSessions(store.db, {
        projectId: project.id,
        sortBy: "label",
        sortDir: "asc",
      });
      assert.deepEqual(
        byLabelAsc.sessions.map((s) => s.label),
        ["FL #20", "PL #1", "PL #2"],
      );
    } finally {
      store.close();
    }
  });

  it("updates sessions by UUID, harness session_id, or explicit 'current', with payload merge/replace", async () => {
    const store = await openDatabase({ dbPath: ":memory:" });
    try {
      const project = createProject(store.db, { name: "Update Project" });
      const created = registerSession(store.db, {
        projectId: project.id,
        role: "feature-lead",
        label: "auto",
        parentSessionId: null,
        externalRef: "gh#20",
        summary: "Started",
        payload: { a: 1, b: 2 },
        session: { harness: "opencode", session_id: "ses_update_1" },
      });

      // Update via 'current' and shallow-merge payload
      const merged = updateSession(store.db, {
        id: "current",
        projectId: project.id,
        summary: "Merged PR",
        status: "closed",
        payload: { b: 20, c: 3 },
        session: { harness: "opencode", session_id: "ses_update_1" },
      });
      assert.equal(merged.session.id, created.session.id);
      assert.equal(merged.session.status, "closed");
      assert.equal(merged.session.summary, "Merged PR");
      assert.deepEqual(merged.session.payload, { a: 1, b: 20, c: 3 });

      // Replace payload via harness session_id
      const replaced = updateSession(store.db, {
        id: "ses_update_1",
        projectId: project.id,
        payload: { only: true },
        replacePayload: true,
      });
      assert.deepEqual(replaced.session.payload, { only: true });

      // 'current' without session pointer throws SESSION_NOT_AVAILABLE
      assert.throws(
        () =>
          updateSession(store.db, {
            id: "current",
            projectId: project.id,
            status: "closed",
            session: null,
          }),
        (err: unknown) => err instanceof HoshinError && err.code === "SESSION_NOT_AVAILABLE",
      );

      // No changes throws NO_CHANGES
      assert.throws(
        () =>
          updateSession(store.db, {
            id: created.session.id,
          }),
        (err: unknown) => err instanceof HoshinError && err.code === "NO_CHANGES",
      );

      // Self-parenting is rejected
      assert.throws(
        () =>
          updateSession(store.db, {
            id: created.session.id,
            parentSessionId: created.session.id,
          }),
        (err: unknown) => err instanceof HoshinError && err.code === "INVALID_PARENT_SESSION",
      );

      // Reserved label 'auto' is rejected on update
      assert.throws(
        () =>
          updateSession(store.db, {
            id: created.session.id,
            label: "auto",
          }),
        (err: unknown) => err instanceof HoshinError && err.code === "INVALID_LABEL",
      );
    } finally {
      store.close();
    }
  });
});

describe("sessions MCP tools", () => {
  it("registers with automatic _meta capture, lists with filters/sorting, and updates via explicit 'current'", async () => {
    const workDir = makeTempDir("hoshin-sessions-mcp-");
    const env = await connectMcp(workDir);
    try {
      const resolved = resolveProject(env.db.db, { cwd: workDir, autoCreate: true });
      assert.ok(resolved);
      const project = resolved.project;

      // Register PL via automatic _meta capture using sessionTarget="current"
      const regRes = await env.client.callTool({
        name: "session_register",
        arguments: {
          projectId: project.id,
          role: "project-lead",
          label: "auto",
          sessionTarget: "current",
          parentSessionId: "none",
          externalRef: "none",
          summary: "Plan issue #20",
          payload: { sprint: 1 },
        },
        _meta: { [OPENCODE_SESSION_META_KEY]: "ses_mcp_pl1" },
      });
      assert.notEqual(regRes.isError, true);
      const regData = regRes.structuredContent as {
        projectId: string;
        alreadyRegistered: boolean;
        session: { id: string; label: string; harness: string; sessionId: string; sequenceNumber: number };
      };
      assert.equal(regData.projectId, project.id);
      assert.equal(regData.alreadyRegistered, false);
      assert.equal(regData.session.label, "PL #1");
      assert.equal(regData.session.harness, "opencode");
      assert.equal(regData.session.sessionId, "ses_mcp_pl1");

      // Re-registering returns alreadyRegistered=true and reason
      const dupRes = await env.client.callTool({
        name: "session_register",
        arguments: {
          projectId: project.id,
          role: "project-lead",
          label: "auto",
          sessionTarget: "current",
          parentSessionId: "none",
          externalRef: "none",
          summary: "Duplicate call",
          payload: {},
        },
        _meta: { [OPENCODE_SESSION_META_KEY]: "ses_mcp_pl1" },
      });
      const dupData = dupRes.structuredContent as { alreadyRegistered: boolean; reason?: string };
      assert.equal(dupData.alreadyRegistered, true);
      assert.ok(dupData.reason);

      // PL can register a spawned FL with an explicit pointer (or "none") without colliding with its own _meta
      const flRes = await env.client.callTool({
        name: "session_register",
        arguments: {
          projectId: project.id,
          role: "feature-lead",
          label: "auto",
          sessionTarget: { harness: "opencode", session_id: "ses_mcp_fl20" },
          parentSessionId: regData.session.id,
          externalRef: "gh#20",
          summary: "Build sessions",
          payload: {},
        },
        _meta: { [OPENCODE_SESSION_META_KEY]: "ses_mcp_pl1" },
      });
      assert.notEqual(flRes.isError, true);
      const flData = flRes.structuredContent as {
        alreadyRegistered: boolean;
        session: { label: string; sessionId: string; parentSessionId: string };
      };
      assert.equal(flData.alreadyRegistered, false);
      assert.equal(flData.session.label, "FL #20");
      assert.equal(flData.session.sessionId, "ses_mcp_fl20");
      assert.equal(flData.session.parentSessionId, regData.session.id);

      // Update self using explicit id="current" (and "unchanged" on optional fields is a no-op)
      const updRes = await env.client.callTool({
        name: "session_update",
        arguments: {
          id: "current",
          status: "closed",
          summary: "Handed off to FL #20",
          label: "unchanged",
          payload: { done: true },
        },
        _meta: { [OPENCODE_SESSION_META_KEY]: "ses_mcp_pl1" },
      });
      assert.notEqual(updRes.isError, true);
      const updData = updRes.structuredContent as {
        session: { label: string; status: string; summary: string; payload: Record<string, unknown> };
      };
      assert.equal(updData.session.label, "PL #1");
      assert.equal(updData.session.status, "closed");
      assert.equal(updData.session.summary, "Handed off to FL #20");
      assert.deepEqual(updData.session.payload, { sprint: 1, done: true });

      // List with query & status filter
      const listRes = await env.client.callTool({
        name: "session_list",
        arguments: {
          status: "closed",
          query: "FL #20",
          sortBy: "label",
          sortDir: "asc",
        },
      });
      assert.notEqual(listRes.isError, true);
      const listData = listRes.structuredContent as {
        projectId: string;
        sessions: Array<{ id: string }>;
        totalMatched: number;
        counts: { active: number; closed: number; total: number };
      };
      assert.equal(listData.projectId, project.id);
      assert.equal(listData.totalMatched, 1);
      assert.equal(listData.sessions[0]?.id, regData.session.id);
      assert.deepEqual(listData.counts, { active: 1, closed: 1, total: 2 });
    } finally {
      await env.close();
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  });
});

describe("sessions CLI commands", () => {
  it("enforces explicit required flags and supports register, list, and update", async () => {
    const tmpDir = makeTempDir("hoshin-sessions-cli-");
    const dbPath = path.join(tmpDir, "hoshin.db");
    const repoDir = path.join(tmpDir, "repo");
    fs.mkdirSync(repoDir, { recursive: true });

    try {
      const init = await invokeCli(["project", "init", "CLI Sessions"], {
        cwd: repoDir,
        dbPath,
      });
      assert.equal(init.code, 0, init.stderr);

      // Missing required explicit flags fails with actionable error
      const missingFlag = await invokeCli(
        ["session", "register", "--project", "cli-sessions", "--role", "project-lead"],
        { cwd: repoDir, dbPath },
      );
      assert.equal(missingFlag.code, 1);
      assert.match(missingFlag.stderr, /MISSING_FLAG/);

      // Valid register with all explicit args
      const reg = await invokeCli(
        [
          "session",
          "register",
          "--project",
          "cli-sessions",
          "--role",
          "project-lead",
          "--label",
          "auto",
          "--parent",
          "none",
          "--external-ref",
          "none",
          "--summary",
          "CLI kickoff",
          "--payload",
          '{"via":"cli"}',
          "--harness",
          "opencode",
          "--session-id",
          "ses_cli_1",
          "--json",
        ],
        { cwd: repoDir, dbPath },
      );
      assert.equal(reg.code, 0, reg.stderr);
      const regJson = JSON.parse(reg.stdout) as {
        alreadyRegistered: boolean;
        session: { id: string; label: string };
      };
      assert.equal(regJson.alreadyRegistered, false);
      assert.equal(regJson.session.label, "PL #1");

      // Update via 'current' + --harness/--session-id
      const upd = await invokeCli(
        [
          "session",
          "update",
          "current",
          "--status",
          "closed",
          "--summary",
          "CLI done",
          "--harness",
          "opencode",
          "--session-id",
          "ses_cli_1",
          "--json",
        ],
        { cwd: repoDir, dbPath },
      );
      assert.equal(upd.code, 0, upd.stderr);
      const updJson = JSON.parse(upd.stdout) as { session: { status: string; summary: string } };
      assert.equal(updJson.session.status, "closed");
      assert.equal(updJson.session.summary, "CLI done");

      // List with filter & sort
      const list = await invokeCli(
        [
          "session",
          "list",
          "--status",
          "closed",
          "--query",
          "CLI done",
          "--sort-by",
          "sequence_number",
          "--sort-dir",
          "asc",
          "--json",
        ],
        { cwd: repoDir, dbPath },
      );
      assert.equal(list.code, 0, list.stderr);
      const listJson = JSON.parse(list.stdout) as {
        totalMatched: number;
        sessions: Array<{ id: string }>;
      };
      assert.equal(listJson.totalMatched, 1);
      assert.equal(listJson.sessions[0]?.id, regJson.session.id);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
