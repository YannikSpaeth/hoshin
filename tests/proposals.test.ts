import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  createExplicitState,
  createHoshinMcpServer,
  createProject,
  createProposal,
  createTag,
  getProposalById,
  HoshinError,
  listProposals,
  listTags,
  OPENCODE_SESSION_META_KEY,
  openDatabase,
  runCli,
  searchProposals,
  updateProposal,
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
  const client = new Client({ name: "hoshin-proposals-test", version: "0.0.1" });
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

describe("proposals store", () => {
  it("supports full proposal lifecycle, guardrails, tags, payload merge/replace, and multi-session dedup", async () => {
    const store = await openDatabase({ dbPath: ":memory:" });
    try {
      const project = createProject(store.db, { name: "Hoshin App" });
      createTag(store.db, { name: "global-bug", projectId: null });

      // Create with initial state, tags, payload (preserving explicit null values), and first session
      const created = createProposal(store.db, {
        projectId: project.id,
        title: "Add CSV export",
        summary: "Allow exporting active proposals to CSV.",
        state: "raw",
        tags: ["Global-Bug", "export", "EXPORT"],
        payload: {
          risks: "large datasets",
          open_questions: ["streaming or buffered?"],
          pending_owner: null,
        },
        session: { harness: "opencode", session_id: "ses_01" },
      });

      assert.equal(created.state, "raw");
      assert.equal(created.stateKind, "open");
      assert.deepEqual(created.tags, ["export", "global-bug"]);
      assert.deepEqual(created.payload, {
        risks: "large datasets",
        open_questions: ["streaming or buffered?"],
        pending_owner: null,
      });
      assert.equal(created.sessions.length, 1);
      assert.equal(created.sessions[0]?.session_id, "ses_01");

      // Missing tag 'export' was auto-created as project-scoped; 'global-bug' reused global tag
      const projectTags = listTags(store.db, { projectId: project.id, includeGlobal: false });
      assert.deepEqual(
        projectTags.map((t) => t.name),
        ["export"],
      );

      // Update merges payload keys, deletes null keys, adds/removes tags, and deduplicates sessions
      const updated = updateProposal(store.db, {
        id: created.id,
        title: "Add streaming CSV export",
        state: "ready",
        addTags: ["cli"],
        removeTags: ["global-bug"],
        payload: {
          estimate: "small",
          open_questions: null,
        },
        session: { harness: "opencode", session_id: "ses_01" },
      });

      assert.equal(updated.title, "Add streaming CSV export");
      assert.equal(updated.state, "ready");
      assert.deepEqual(updated.tags, ["cli", "export"]);
      assert.deepEqual(updated.payload, {
        risks: "large datasets",
        estimate: "small",
        pending_owner: null,
      });
      assert.equal(updated.sessions.length, 1);

      // Adding a tag that shadows a linked global tag does not duplicate the tag name
      const shadowTagProposal = createProposal(store.db, {
        projectId: project.id,
        title: "Shadow tag test",
        summary: "Links global tag first",
        state: "raw",
        tags: ["global-bug"],
      });
      createTag(store.db, { name: "global-bug", projectId: project.id });
      const afterShadowAdd = updateProposal(store.db, {
        id: shadowTagProposal.id,
        addTags: ["global-bug"],
      });
      assert.deepEqual(afterShadowAdd.tags, ["global-bug"]);

      // Second harness session links alongside the first; replacePayload without payload fails
      assert.throws(
        () => updateProposal(store.db, { id: created.id, replacePayload: true }),
        (err: unknown) => err instanceof HoshinError && err.code === "INVALID_INPUT",
      );

      // replacePayload with payload wipes omitted keys
      const replaced = updateProposal(store.db, {
        id: created.id,
        payload: { final_notes: "ready for GitHub" },
        replacePayload: true,
        session: { harness: "claude-code", session_id: "cc_99" },
      });

      assert.deepEqual(replaced.payload, { final_notes: "ready for GitHub" });
      assert.deepEqual(
        replaced.sessions.map((s) => `${s.harness}:${s.session_id}`).sort(),
        ["claude-code:cc_99", "opencode:ses_01"],
      );

      // Promoting without externalRef is rejected
      assert.throws(
        () => updateProposal(store.db, { id: created.id, state: "promoted" }),
        (err: unknown) => err instanceof HoshinError && err.code === "EXTERNAL_REF_REQUIRED",
      );

      // Promoting with externalRef succeeds and closes the proposal
      const promoted = updateProposal(store.db, {
        id: created.id,
        state: "promoted",
        externalRef: "gh#42",
      });
      assert.equal(promoted.state, "promoted");
      assert.equal(promoted.stateKind, "closed");
      assert.equal(promoted.externalRef, "gh#42");

      // Reload via getProposalById
      const reloaded = getProposalById(store.db, created.id);
      assert.deepEqual(reloaded, promoted);
    } finally {
      store.close();
    }
  });

  it("rejects unknown states and supports explicit custom state creation", async () => {
    const store = await openDatabase({ dbPath: ":memory:" });
    try {
      const project = createProject(store.db, { name: "Custom States" });

      assert.throws(
        () =>
          createProposal(store.db, {
            projectId: project.id,
            title: "Design review",
            summary: "Needs UX sign-off",
            state: "waiting_on_design",
          }),
        (err: unknown) => err instanceof HoshinError && err.code === "STATE_NOT_FOUND",
      );

      const customState = createExplicitState(store.db, {
        name: "waiting_on_design",
        kind: "open",
        projectId: project.id,
        sortOrder: 15,
      });
      assert.equal(customState.projectId, project.id);

      const proposal = createProposal(store.db, {
        projectId: project.id,
        title: "Design review",
        summary: "Needs UX sign-off",
        state: "waiting_on_design",
      });
      assert.equal(proposal.state, "waiting_on_design");
      assert.equal(proposal.stateKind, "open");

      // Rejecting without a reason fails
      assert.throws(
        () => updateProposal(store.db, { id: proposal.id, state: "rejected" }),
        (err: unknown) => err instanceof HoshinError && err.code === "REASON_REQUIRED",
      );

      const rejected = updateProposal(store.db, {
        id: proposal.id,
        state: "rejected",
        reason: "Out of scope for v1",
      });
      assert.equal(rejected.state, "rejected");
      assert.equal(rejected.reason, "Out of scope for v1");

      // Unrelated update preserves existing state_id even if a project-scoped state shadows a global name
      const globalProposal = createProposal(store.db, {
        projectId: project.id,
        title: "Keep global state",
        summary: "Uses global raw state",
        state: "raw",
      });
      createExplicitState(store.db, {
        name: "raw",
        kind: "parked",
        projectId: project.id,
      });
      const renamed = updateProposal(store.db, {
        id: globalProposal.id,
        title: "Keep global state (renamed)",
      });
      assert.equal(renamed.state, "raw");
      assert.equal(renamed.stateKind, "open");

      // Reserved lifecycle states cannot be created with the wrong kind
      assert.throws(
        () =>
          createExplicitState(store.db, {
            name: "promoted",
            kind: "open",
            projectId: project.id,
          }),
        (err: unknown) => err instanceof HoshinError && err.code === "INVALID_STATE_KIND",
      );
      assert.throws(
        () =>
          createExplicitState(store.db, {
            name: "parked",
            kind: "closed",
            projectId: project.id,
          }),
        (err: unknown) => err instanceof HoshinError && err.code === "INVALID_STATE_KIND",
      );

      // Object.prototype property names like "constructor" are not falsely treated as reserved
      const ctorState = createExplicitState(store.db, {
        name: "constructor",
        kind: "open",
        projectId: project.id,
      });
      assert.equal(ctorState.name, "constructor");

      // Pre-existing v1 project state shadowing "promoted" with wrong kind falls back to global closed "promoted"
      store.db
        .prepare(
          `INSERT INTO states (id, project_id, name, kind, sort_order, created_at, updated_at)
           VALUES (?, ?, 'promoted', 'open', 5, ?, ?)`,
        )
        .run(
          "11111111-1111-4000-8000-000000000099",
          project.id,
          new Date().toISOString(),
          new Date().toISOString(),
        );
      const promotedFallback = updateProposal(store.db, {
        id: globalProposal.id,
        state: "promoted",
        externalRef: "gh#99",
      });
      assert.equal(promotedFallback.state, "promoted");
      assert.equal(promotedFallback.stateKind, "closed");

      // Arbitrary JSON keys like "__proto__" round-trip cleanly on create and update
      const protoPayload = JSON.parse('{"__proto__":"note","keep":1}') as Record<string, unknown>;
      const protoProposal = createProposal(store.db, {
        projectId: project.id,
        title: "Proto payload",
        summary: "Preserve arbitrary JSON keys",
        state: "raw",
        payload: protoPayload,
      });
      assert.equal(Object.prototype.hasOwnProperty.call(protoProposal.payload, "__proto__"), true);
      assert.equal(protoProposal.payload["__proto__"], "note");
    } finally {
      store.close();
    }
  });

  it("lists active items with counts by default and searches across all states with combinable filters", async () => {
    const store = await openDatabase({ dbPath: ":memory:" });
    try {
      const project = createProject(store.db, { name: "Filter Demo" });

      const activeA = createProposal(store.db, {
        projectId: project.id,
        title: "OAuth login",
        summary: "Support OAuth2 sign-in",
        state: "ready",
        tags: ["auth", "security"],
        payload: { notes: "PKCE flow required" },
      });

      const activeB = createProposal(store.db, {
        projectId: project.id,
        title: "Dark mode",
        summary: "Add theme toggle",
        state: "raw",
        tags: ["ui"],
      });

      const parked = createProposal(store.db, {
        projectId: project.id,
        title: "Offline sync",
        summary: "Sync SQLite over LAN",
        state: "parked",
        tags: ["sync", "security"],
        reason: "Wait for multi-device design",
      });

      const promoted = createProposal(store.db, {
        projectId: project.id,
        title: "Backup pruning",
        summary: "Keep latest 5 migration backups",
        state: "promoted",
        tags: ["storage"],
        externalRef: "gh#12",
      });

      const rejected = createProposal(store.db, {
        projectId: project.id,
        title: "Mongo adapter",
        summary: "Add MongoDB backend",
        state: "rejected",
        tags: ["storage"],
        reason: "SQLite only by design",
        payload: { context: "PKCE is unrelated here" },
      });

      // Default list returns only active (open) items + compact count footer
      const defaultList = listProposals(store.db, { projectId: project.id });
      assert.deepEqual(
        defaultList.proposals.map((p) => p.id).sort(),
        [activeA.id, activeB.id].sort(),
      );
      assert.deepEqual(defaultList.counts, { open: 2, parked: 1, closed: 2, total: 5 });

      // List with combinable tag + includeAll filter
      const securityAll = listProposals(store.db, {
        projectId: project.id,
        includeAll: true,
        tags: ["security"],
      });
      assert.deepEqual(
        securityAll.proposals.map((p) => p.id).sort(),
        [activeA.id, parked.id].sort(),
      );

      // Search across all states by payload field only
      const payloadSearch = searchProposals(store.db, {
        projectId: project.id,
        query: "PKCE",
        fields: ["payload"],
      });
      assert.equal(payloadSearch.totalMatched, 2);
      assert.deepEqual(
        payloadSearch.proposals.map((p) => p.id).sort(),
        [activeA.id, rejected.id].sort(),
      );

      // Combine query + field + stateKind + tags
      const closedStorage = searchProposals(store.db, {
        projectId: project.id,
        query: "SQLite",
        fields: ["reason"],
        stateKind: "closed",
        tags: ["storage"],
      });
      assert.deepEqual(
        closedStorage.proposals.map((p) => p.id),
        [rejected.id],
      );

      // Filter by externalRef across closed items
      const byRef = searchProposals(store.db, {
        projectId: project.id,
        externalRef: "gh#12",
      });
      assert.deepEqual(
        byRef.proposals.map((p) => p.id),
        [promoted.id],
      );
    } finally {
      store.close();
    }
  });
});

describe("proposals MCP integration", () => {
  it("exposes tools, auto-captures _meta sessionID, and returns actionable errors", async () => {
    const tempDir = makeTempDir("hoshin-mcp-proposals-");
    const harness = await connectMcp(tempDir);

    try {
      const resolved = await harness.client.callTool({
        name: "project_resolve",
        arguments: {},
      });
      const { projectId } = resolved.structuredContent as { projectId: string };

      // Create custom project state explicitly via state_create
      const stateRes = await harness.client.callTool({
        name: "state_create",
        arguments: {
          name: "needs_design",
          kind: "open",
          scope: projectId,
        },
      });
      assert.equal(stateRes.isError, undefined);
      const statePayload = stateRes.structuredContent as {
        scope: string;
        state: { name: string; projectId: string };
      };
      assert.equal(statePayload.scope, "project");
      assert.equal(statePayload.state.name, "needs_design");

      // Create proposal with OpenCode _meta sessionID
      const createRes = await harness.client.callTool({
        name: "proposal_create",
        arguments: {
          projectId,
          title: "Improve MCP help",
          summary: "Add concise module hints",
          state: "needs_design",
          tags: ["mcp", "dx"],
          payload: { author_note: "keep responses compact" },
        },
        _meta: {
          [OPENCODE_SESSION_META_KEY]: "ses_opencode_1",
        },
      });
      assert.equal(createRes.isError, undefined);
      const created = (createRes.structuredContent as { proposal: { id: string; sessions: Array<{ harness: string; session_id: string }> } }).proposal;
      assert.equal(created.sessions.length, 1);
      assert.equal(created.sessions[0]?.harness, "opencode");
      assert.equal(created.sessions[0]?.session_id, "ses_opencode_1");

      // Update with fallback session from another harness
      const updateRes = await harness.client.callTool({
        name: "proposal_update",
        arguments: {
          id: created.id,
          state: "promoted",
          externalRef: "gh#77",
          payload: { reviewer: "feature-lead" },
          session: { harness: "codex", session_id: "cx_2" },
        },
      });
      assert.equal(updateRes.isError, undefined);

      // proposal_get returns full payload and both linked sessions
      const getRes = await harness.client.callTool({
        name: "proposal_get",
        arguments: { id: created.id },
      });
      const detail = (
        getRes.structuredContent as {
          projectId: string;
          proposal: {
            payload: Record<string, unknown>;
            sessions: Array<{ harness: string; session_id: string }>;
          };
        }
      );
      assert.equal(detail.projectId, projectId);
      assert.deepEqual(detail.proposal.payload, {
        author_note: "keep responses compact",
        reviewer: "feature-lead",
      });
      assert.equal(detail.proposal.sessions.length, 2);

      // proposal_list hides closed proposal by default and reports counts
      const listRes = await harness.client.callTool({
        name: "proposal_list",
        arguments: { projectId },
      });
      const listed = listRes.structuredContent as {
        projectId: string;
        proposals: unknown[];
        counts: { open: number; parked: number; closed: number; total: number };
      };
      assert.equal(listed.proposals.length, 0);
      assert.deepEqual(listed.counts, { open: 0, parked: 0, closed: 1, total: 1 });

      // proposal_search finds promoted proposal by payload field
      const searchRes = await harness.client.callTool({
        name: "proposal_search",
        arguments: {
          projectId,
          query: "feature-lead",
          fields: ["payload"],
        },
      });
      const searched = searchRes.structuredContent as {
        totalMatched: number;
        proposals: Array<{ id: string }>;
      };
      assert.equal(searched.totalMatched, 1);
      assert.equal(searched.proposals[0]?.id, created.id);

      // Actionable error when rejecting without reason
      const badReject = await harness.client.callTool({
        name: "proposal_update",
        arguments: {
          id: created.id,
          state: "rejected",
        },
      });
      assert.equal(badReject.isError, true);
      const errPayload = badReject.structuredContent as { code: string; next: string };
      assert.equal(errPayload.code, "REASON_REQUIRED");
      assert.ok(errPayload.next.length > 0);
    } finally {
      await harness.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe("proposals CLI integration", () => {
  it("supports state and proposal commands end-to-end", async () => {
    const tempDir = makeTempDir("hoshin-cli-proposals-");
    const dbPath = path.join(tempDir, "hoshin.db");
    const repoDir = path.join(tempDir, "workspace");
    fs.mkdirSync(repoDir, { recursive: true });

    try {
      const init = await invokeCli(["project", "init", "CLI Demo", "--json"], {
        dbPath,
        cwd: repoDir,
      });
      assert.equal(init.code, 0);

      // Create global state via CLI
      const stCreate = await invokeCli(
        ["state", "create", "triage_hold", "--kind", "parked", "--scope", "global", "--json"],
        { dbPath, cwd: repoDir },
      );
      assert.equal(stCreate.code, 0);
      const stPayload = JSON.parse(stCreate.stdout) as { scope: string; state: { name: string } };
      assert.equal(stPayload.scope, "global");
      assert.equal(stPayload.state.name, "triage_hold");

      // Empty --payload is rejected instead of silently ignored
      const badPayload = await invokeCli(
        [
          "proposal",
          "create",
          "--title",
          "Bad payload",
          "--summary",
          "Should fail",
          "--state",
          "raw",
          "--payload",
          "",
        ],
        { dbPath, cwd: repoDir },
      );
      assert.equal(badPayload.code, 1);
      assert.match(badPayload.stderr, /INVALID_JSON/);

      // Create proposal via CLI
      const created = await invokeCli(
        [
          "proposal",
          "create",
          "--title",
          "CLI Search",
          "--summary",
          "Search proposals from CLI",
          "--state",
          "raw",
          "--tag",
          "cli",
          "--payload",
          '{"priority":"high"}',
          "--json",
        ],
        { dbPath, cwd: repoDir },
      );
      assert.equal(created.code, 0);
      const proposalId = (JSON.parse(created.stdout) as { proposal: { id: string } }).proposal.id;

      // List active proposals (human-readable)
      const listed = await invokeCli(["proposal", "list"], { dbPath, cwd: repoDir });
      assert.equal(listed.code, 0);
      assert.match(listed.stdout, /CLI Search/);
      assert.match(listed.stdout, /Counts: open=1 parked=0 closed=0 total=1/);

      // Park then reject via shorthand commands
      const parked = await invokeCli(
        ["proposal", "park", proposalId, "--reason", "Waiting for feedback", "--json"],
        { dbPath, cwd: repoDir },
      );
      assert.equal(parked.code, 0);

      const rejected = await invokeCli(
        ["proposal", "reject", proposalId, "--reason", "Superseded by built-in search", "--json"],
        { dbPath, cwd: repoDir },
      );
      assert.equal(rejected.code, 0);

      // Search finds rejected proposal across closed states
      const searched = await invokeCli(
        ["proposal", "search", "Superseded", "--field", "reason", "--json"],
        { dbPath, cwd: repoDir },
      );
      assert.equal(searched.code, 0);
      const searchPayload = JSON.parse(searched.stdout) as {
        totalMatched: number;
        proposals: Array<{ id: string; state: string }>;
      };
      assert.equal(searchPayload.totalMatched, 1);
      assert.equal(searchPayload.proposals[0]?.id, proposalId);
      assert.equal(searchPayload.proposals[0]?.state, "rejected");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
