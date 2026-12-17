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
  createThread,
  getThread,
  listThreads,
  OPENCODE_SESSION_META_KEY,
  openDatabase,
  runCli,
  updateThread,
  upsertQuestion,
} from "../src/index.ts";

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function invokeCli(argv: readonly string[], options: { cwd: string; dbPath: string }) {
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
    cwd: options.cwd,
    dbPath: options.dbPath,
    stdout,
    stderr,
  });

  return { code, stdout: outText, stderr: errText };
}

async function connectInMemory(cwd: string) {
  const db = await openDatabase({ dbPath: ":memory:" });
  const server = createHoshinMcpServer({ db, cwd });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "hoshin-threads-test", version: "0.0.1" });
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

describe("threads & questions store", () => {
  it("creates, lists (non-closed default + counts + filters + search + time range), and updates threads", async () => {
    const store = await openDatabase({ dbPath: ":memory:" });
    try {
      const project = createProject(store.db, { name: "Hoshin" });

      const tOpen = createThread(store.db, {
        projectId: project.id,
        title: "Clean cut to threads",
        summary: "Drop legacy tables and move to 4-table scratchpad",
        status: "open",
        externalRef: "gh#23",
        session: { harness: "opencode", session_id: "ses_pl_1" },
        payload: { priority: "high" },
      });

      const tActive = createThread(store.db, {
        projectId: project.id,
        title: "Global Markdown skills",
        summary: "Write hoshin-pl and hoshin-fl skills",
        status: "active",
        externalRef: "gh#24",
        session: { harness: "opencode", session_id: "ses_pl_1" }, // Same PL session allowed on multiple threads
        payload: {},
      });

      const tParked = createThread(store.db, {
        projectId: project.id,
        title: "Sync adapter exploration",
        summary: null,
        status: "parked",
        externalRef: null,
        session: null,
        payload: {},
      });

      const tClosed = createThread(store.db, {
        projectId: project.id,
        title: "Old v0.1 cleanup",
        summary: "Done",
        status: "closed",
        externalRef: "gh#10",
        session: null,
        payload: {},
      });

      // Set deterministic timestamps for time-range and sort assertions
      store.db
        .prepare("UPDATE threads SET created_at = ?, updated_at = ? WHERE id = ?")
        .run("2026-01-01T00:00:00.000Z", "2026-01-01T10:00:00.000Z", tOpen.id);
      store.db
        .prepare("UPDATE threads SET created_at = ?, updated_at = ? WHERE id = ?")
        .run("2026-01-02T00:00:00.000Z", "2026-01-03T10:00:00.000Z", tActive.id);
      store.db
        .prepare("UPDATE threads SET created_at = ?, updated_at = ? WHERE id = ?")
        .run("2026-01-03T00:00:00.000Z", "2026-01-02T10:00:00.000Z", tParked.id);
      store.db
        .prepare("UPDATE threads SET created_at = ?, updated_at = ? WHERE id = ?")
        .run("2026-01-04T00:00:00.000Z", "2026-01-04T10:00:00.000Z", tClosed.id);

      // Default list returns non_closed (open, active, parked) ordered by updated_at DESC
      const defaultList = listThreads(store.db, { projectId: project.id });
      assert.deepEqual(
        defaultList.threads.map((t) => t.id),
        [tActive.id, tParked.id, tOpen.id],
      );
      assert.deepEqual(defaultList.counts, {
        open: 1,
        active: 1,
        parked: 1,
        closed: 1,
        total: 4,
      });

      // Filter by externalRef
      const byRef = listThreads(store.db, {
        projectId: project.id,
        status: "all",
        externalRef: "gh#23",
      });
      assert.deepEqual(
        byRef.threads.map((t) => t.id),
        [tOpen.id],
      );

      // Case-insensitive query across title/summary/externalRef
      const byQuery = listThreads(store.db, {
        projectId: project.id,
        status: "all",
        query: "SCRATCHPAD",
      });
      assert.deepEqual(
        byQuery.threads.map((t) => t.id),
        [tOpen.id],
      );

      // Time range + sortBy created_at asc + limit
      const byTime = listThreads(store.db, {
        projectId: project.id,
        status: "all",
        since: "2026-01-02T00:00:00.000Z",
        until: "2026-01-03T12:00:00.000Z",
        sortBy: "created_at",
        sortDirection: "asc",
        limit: 1,
      });
      assert.deepEqual(
        byTime.threads.map((t) => t.id),
        [tActive.id],
      );

      // Update thread (re-bind session to FL, clear summary, update status & payload)
      const updated = updateThread(store.db, {
        id: tOpen.id,
        status: "active",
        summary: null,
        session: { harness: "opencode", session_id: "ses_fl_23" },
        payload: { priority: "critical" },
      });
      assert.equal(updated.status, "active");
      assert.equal(updated.summary, null);
      assert.deepEqual(updated.session, { harness: "opencode", session_id: "ses_fl_23" });
      assert.deepEqual(updated.payload, { priority: "critical" });
      assert.equal(updated.title, "Clean cut to threads");
    } finally {
      store.close();
    }
  });

  it("supports question upsert, parent_id roll-ups, cycle/cross-thread guards, and thread_get filters", async () => {
    const store = await openDatabase({ dbPath: ":memory:" });
    try {
      const project = createProject(store.db, { name: "Hoshin" });
      const threadA = createThread(store.db, {
        projectId: project.id,
        title: "Thread A",
        summary: null,
        status: "open",
        externalRef: "gh#23",
        session: null,
        payload: {},
      });
      const threadB = createThread(store.db, {
        projectId: project.id,
        title: "Thread B",
        summary: null,
        status: "open",
        externalRef: null,
        session: null,
        payload: {},
      });

      const rootRes = upsertQuestion(store.db, {
        id: null,
        threadId: threadA.id,
        parentId: null,
        question: "What statuses should threads have?",
        answer: null,
        status: "open",
        role: "PL",
        payload: {},
      });
      assert.equal(rootRes.created, true);
      assert.equal(rootRes.question.role, "pl");

      const childRes = upsertQuestion(store.db, {
        id: null,
        threadId: threadA.id,
        parentId: rootRes.question.id,
        question: "Should thread_list include parked by default?",
        answer: "Yes, all non-closed threads.",
        status: "answered",
        role: "fl",
        payload: { qNumber: "Q5" },
      });
      assert.equal(childRes.question.parentId, rootRes.question.id);

      const grandChildRes = upsertQuestion(store.db, {
        id: null,
        threadId: threadA.id,
        parentId: childRes.question.id,
        question: "Should closed counts still be returned?",
        answer: null,
        status: "open",
        role: "fl",
        payload: {},
      });
      assert.equal(grandChildRes.question.parentId, childRes.question.id);

      // Guard: self-parent rejected
      assert.throws(
        () =>
          upsertQuestion(store.db, {
            id: rootRes.question.id,
            threadId: threadA.id,
            parentId: rootRes.question.id,
          }),
        /cannot be its own parent/,
      );

      // Guard: cycle rejected (root -> grandChild -> child -> root)
      assert.throws(
        () =>
          upsertQuestion(store.db, {
            id: rootRes.question.id,
            threadId: threadA.id,
            parentId: grandChildRes.question.id,
          }),
        /parent cycle/,
      );

      // Guard: cross-thread parent rejected
      assert.throws(
        () =>
          upsertQuestion(store.db, {
            id: null,
            threadId: threadB.id,
            parentId: rootRes.question.id,
            question: "Cross-thread attempt",
            answer: null,
            status: "open",
            role: "pl",
            payload: {},
          }),
        /belongs to a different thread/,
      );

      // Set deterministic created_at timestamps so sort order is independent of sub-ms clock speed
      store.db
        .prepare("UPDATE questions SET created_at = ? WHERE id = ?")
        .run("2026-01-01T00:00:01.000Z", rootRes.question.id);
      store.db
        .prepare("UPDATE questions SET created_at = ? WHERE id = ?")
        .run("2026-01-01T00:00:02.000Z", childRes.question.id);
      store.db
        .prepare("UPDATE questions SET created_at = ? WHERE id = ?")
        .run("2026-01-01T00:00:03.000Z", grandChildRes.question.id);

      // thread_get defaults to open questions only, plus counts for all statuses
      const defaultGet = getThread(store.db, { id: threadA.id });
      assert.deepEqual(
        defaultGet.questions.map((q) => q.id),
        [rootRes.question.id, grandChildRes.question.id],
      );
      assert.deepEqual(defaultGet.questionCounts, {
        open: 2,
        answered: 1,
        parked: 0,
        synced: 0,
        total: 3,
      });

      // Filter by status=all & role=fl & query
      const filteredGet = getThread(store.db, {
        id: threadA.id,
        questionStatus: "all",
        questionRole: "fl",
        questionQuery: "non-closed",
      });
      assert.deepEqual(
        filteredGet.questions.map((q) => q.id),
        [childRes.question.id],
      );

      // Filter by parentId="root"
      const rootOnly = getThread(store.db, {
        id: threadA.id,
        questionStatus: "all",
        questionParentId: "root",
      });
      assert.deepEqual(
        rootOnly.questions.map((q) => q.id),
        [rootRes.question.id],
      );

      // Update existing question answer & status
      const updatedQ = upsertQuestion(store.db, {
        id: rootRes.question.id,
        threadId: threadA.id,
        answer: "open, active, parked, closed",
        status: "synced",
      });
      assert.equal(updatedQ.created, false);
      assert.equal(updatedQ.question.status, "synced");
      assert.equal(updatedQ.question.answer, "open, active, parked, closed");

      // ON DELETE SET NULL when parent question is deleted
      store.db.prepare("DELETE FROM questions WHERE id = ?").run(rootRes.question.id);
      const afterDelete = getThread(store.db, { id: threadA.id, questionStatus: "all" });
      const childAfter = afterDelete.questions.find((q) => q.id === childRes.question.id);
      assert.ok(childAfter);
      assert.equal(childAfter.parentId, null);

      // Guard: THREAD_MISMATCH on update
      assert.throws(
        () =>
          upsertQuestion(store.db, {
            id: childRes.question.id,
            threadId: threadB.id,
            status: "parked",
          }),
        /belongs to thread/,
      );

      // Guard: blank/partial session pointer rejected in store
      assert.throws(
        () =>
          createThread(store.db, {
            projectId: project.id,
            title: "Bad session",
            summary: null,
            status: "open",
            externalRef: null,
            session: { harness: "   ", session_id: "ses_1" },
            payload: {},
          }),
        /non-empty harness and session_id/,
      );

      // Guard: invalid non-ISO timestamp rejected
      assert.throws(
        () => listThreads(store.db, { projectId: project.id, since: "Dec 1 2026" }),
        /ISO-8601/,
      );

      // Guard: limit bounds rejected
      assert.throws(
        () => listThreads(store.db, { projectId: project.id, limit: 0 }),
        /between 1 and 200/,
      );

      // LIKE escaping: literal '%' and '_' do not match arbitrary text
      const special = createThread(store.db, {
        projectId: project.id,
        title: "100% snake_case check",
        summary: null,
        status: "open",
        externalRef: null,
        session: null,
        payload: {},
      });
      const pctMatches = listThreads(store.db, { projectId: project.id, query: "100%" });
      assert.deepEqual(
        pctMatches.threads.map((t) => t.id),
        [special.id],
      );
      const underscoreMatches = listThreads(store.db, { projectId: project.id, query: "snake_case" });
      assert.deepEqual(
        underscoreMatches.threads.map((t) => t.id),
        [special.id],
      );

      // No-op update does not bump updated_at
      store.db
        .prepare("UPDATE threads SET updated_at = ? WHERE id = ?")
        .run("2026-01-01T00:00:00.000Z", special.id);
      const noOp = updateThread(store.db, { id: special.id });
      assert.equal(noOp.updatedAt, "2026-01-01T00:00:00.000Z");

      // Deleting project cascades to threads and questions
      store.db.prepare("DELETE FROM projects WHERE id = ?").run(project.id);
      const remainingThreads = store.db.prepare("SELECT COUNT(*) AS c FROM threads").get() as {
        c: number;
      };
      const remainingQuestions = store.db.prepare("SELECT COUNT(*) AS c FROM questions").get() as {
        c: number;
      };
      assert.equal(remainingThreads.c, 0);
      assert.equal(remainingQuestions.c, 0);
    } finally {
      store.close();
    }
  });
});

describe("threads & questions MCP tools", () => {
  it("runs full PL -> FL workflow over MCP with explicit arguments and _meta session capture", async () => {
    const tempDir = makeTempDir("hoshin-mcp-threads-");
    const harness = await connectInMemory(tempDir);
    try {
      const resolved = await harness.client.callTool({
        name: "project_resolve",
        arguments: {},
        _meta: { [OPENCODE_SESSION_META_KEY]: "ses_pl_1" },
      });
      const projectId = (resolved.structuredContent as { projectId: string }).projectId;

      const created = await harness.client.callTool({
        name: "thread_create",
        arguments: {
          projectId,
          title: "Issue 23 scratchpad",
          summary: "Initial PL notes",
          status: "open",
          externalRef: "gh#23",
          sessionTarget: "current",
          payload: {},
        },
        _meta: { [OPENCODE_SESSION_META_KEY]: "ses_pl_1" },
      });
      assert.equal(created.isError, undefined);
      const threadId = (created.structuredContent as { thread: { id: string; session: unknown } })
        .thread.id;
      assert.deepEqual(
        (created.structuredContent as { thread: { session: unknown } }).thread.session,
        { harness: "opencode", session_id: "ses_pl_1" },
      );

      // Reject sessionTarget: "current" when no caller session is available
      const missingSession = await harness.client.callTool({
        name: "thread_create",
        arguments: {
          projectId,
          title: "Should fail without session",
          summary: "none",
          status: "open",
          externalRef: "none",
          sessionTarget: "current",
          payload: {},
        },
      });
      assert.equal(missingSession.isError, true);
      assert.equal(
        (missingSession.structuredContent as { code: string }).code,
        "SESSION_UNAVAILABLE",
      );

      // Reject 'unchanged' on id: 'new'
      const invalidNew = await harness.client.callTool({
        name: "question_upsert",
        arguments: {
          id: "new",
          threadId,
          parentId: "unchanged",
          question: "Q1?",
          answer: "none",
          status: "open",
          role: "pl",
          payload: {},
        },
      });
      assert.equal(invalidNew.isError, true);

      // Create Q1 and child Q2
      const q1Res = await harness.client.callTool({
        name: "question_upsert",
        arguments: {
          id: "new",
          threadId,
          parentId: "none",
          question: "What statuses?",
          answer: "none",
          status: "open",
          role: "pl",
          payload: {},
        },
      });
      assert.equal(q1Res.isError, undefined);
      const q1Id = (q1Res.structuredContent as { question: { id: string } }).question.id;

      // Update Q1 to answered
      const q1Updated = await harness.client.callTool({
        name: "question_upsert",
        arguments: {
          id: q1Id,
          threadId,
          parentId: "unchanged",
          question: "unchanged",
          answer: "open, active, parked, closed",
          status: "answered",
          role: "unchanged",
          payload: "unchanged",
        },
      });
      assert.equal(q1Updated.isError, undefined);

      // FL picks up thread by externalRef, re-binds sessionTarget: "current", reads answered questions
      const listRes = await harness.client.callTool({
        name: "thread_list",
        arguments: { projectId, externalRef: "gh#23" },
      });
      const listed = listRes.structuredContent as { threads: Array<{ id: string }> };
      assert.deepEqual(
        listed.threads.map((t) => t.id),
        [threadId],
      );

      const updatedThread = await harness.client.callTool({
        name: "thread_update",
        arguments: {
          id: threadId,
          title: "unchanged",
          summary: "FL picked up",
          status: "active",
          externalRef: "unchanged",
          sessionTarget: "current",
          payload: "unchanged",
        },
        _meta: { [OPENCODE_SESSION_META_KEY]: "ses_fl_23" },
      });
      assert.equal(updatedThread.isError, undefined);
      assert.deepEqual(
        (updatedThread.structuredContent as { thread: { session: unknown } }).thread.session,
        { harness: "opencode", session_id: "ses_fl_23" },
      );

      const getRes = await harness.client.callTool({
        name: "thread_get",
        arguments: { id: threadId, questionStatus: "all" },
      });
      const getPayload = getRes.structuredContent as {
        questions: Array<{ id: string; status: string }>;
        questionCounts: { answered: number; total: number };
      };
      assert.equal(getPayload.questions.length, 1);
      assert.equal(getPayload.questions[0]?.status, "answered");
      assert.equal(getPayload.questionCounts.answered, 1);
    } finally {
      await harness.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe("threads & questions CLI", () => {
  it("supports thread create/list/get/update and question upsert via CLI", async () => {
    const tempDir = makeTempDir("hoshin-cli-threads-");
    const dbPath = path.join(tempDir, "hoshin.db");
    const repoDir = path.join(tempDir, "demo-repo");
    fs.mkdirSync(repoDir, { recursive: true });

    try {
      const initRes = await invokeCli(["project", "init", "Demo", "--json"], {
        cwd: repoDir,
        dbPath,
      });
      assert.equal(initRes.code, 0);
      const { projectId } = JSON.parse(initRes.stdout) as { projectId: string };

      // Missing required flags fails with actionable error
      const missingFlag = await invokeCli(["thread", "create", "--project", projectId], {
        cwd: repoDir,
        dbPath,
      });
      assert.equal(missingFlag.code, 1);
      assert.match(missingFlag.stderr, /MISSING_ARGUMENT/);

      // Blank/partial session target rejected in CLI
      const badSessionTarget = await invokeCli(
        [
          "thread",
          "create",
          "--project",
          projectId,
          "--title",
          "Bad",
          "--summary",
          "none",
          "--status",
          "open",
          "--external-ref",
          "none",
          "--session-target",
          " :ses_1",
          "--payload",
          "{}",
        ],
        { cwd: repoDir, dbPath },
      );
      assert.equal(badSessionTarget.code, 1);
      assert.match(badSessionTarget.stderr, /INVALID_SESSION_TARGET/);

      const createRes = await invokeCli(
        [
          "thread",
          "create",
          "--project",
          projectId,
          "--title",
          "CLI thread",
          "--summary",
          "Initial",
          "--status",
          "open",
          "--external-ref",
          "gh#23",
          "--session-target",
          "opencode:ses_cli_1",
          "--payload",
          "{}",
          "--json",
        ],
        { cwd: repoDir, dbPath },
      );
      assert.equal(createRes.code, 0);
      const { thread } = JSON.parse(createRes.stdout) as {
        thread: { id: string; session: { harness: string; session_id: string } };
      };
      assert.deepEqual(thread.session, { harness: "opencode", session_id: "ses_cli_1" });

      const qCreate = await invokeCli(
        [
          "question",
          "upsert",
          "--id",
          "new",
          "--thread",
          thread.id,
          "--parent",
          "none",
          "--question",
          "Does CLI parity work?",
          "--answer",
          "none",
          "--status",
          "open",
          "--role",
          "fl",
          "--payload",
          "{}",
          "--json",
        ],
        { cwd: repoDir, dbPath },
      );
      assert.equal(qCreate.code, 0);
      const { question } = JSON.parse(qCreate.stdout) as { question: { id: string } };

      const qUpdate = await invokeCli(
        [
          "question",
          "upsert",
          "--id",
          question.id,
          "--thread",
          thread.id,
          "--parent",
          "unchanged",
          "--question",
          "unchanged",
          "--answer",
          "Yes",
          "--status",
          "answered",
          "--role",
          "unchanged",
          "--payload",
          "unchanged",
          "--json",
        ],
        { cwd: repoDir, dbPath },
      );
      assert.equal(qUpdate.code, 0);

      const updateRes = await invokeCli(
        [
          "thread",
          "update",
          thread.id,
          "--title",
          "unchanged",
          "--summary",
          "Updated via CLI",
          "--status",
          "active",
          "--external-ref",
          "unchanged",
          "--session-target",
          "unchanged",
          "--payload",
          "unchanged",
          "--json",
        ],
        { cwd: repoDir, dbPath },
      );
      assert.equal(updateRes.code, 0);

      const listRes = await invokeCli(["thread", "list", "--external-ref", "gh#23", "--json"], {
        cwd: repoDir,
        dbPath,
      });
      assert.equal(listRes.code, 0);
      const listData = JSON.parse(listRes.stdout) as { threads: Array<{ id: string }> };
      assert.deepEqual(
        listData.threads.map((t) => t.id),
        [thread.id],
      );

      const getRes = await invokeCli(
        ["thread", "get", thread.id, "--question-status", "all", "--json"],
        { cwd: repoDir, dbPath },
      );
      assert.equal(getRes.code, 0);
      const getData = JSON.parse(getRes.stdout) as {
        thread: { summary: string; status: string };
        questions: Array<{ id: string; answer: string }>;
      };
      assert.equal(getData.thread.status, "active");
      assert.equal(getData.thread.summary, "Updated via CLI");
      assert.equal(getData.questions[0]?.answer, "Yes");

      // CLI rejects 'unchanged' with --id new and rejects extra positionals
      const badNewQ = await invokeCli(
        [
          "question",
          "upsert",
          "--id",
          "new",
          "--thread",
          thread.id,
          "--parent",
          "unchanged",
          "--question",
          "Q",
          "--answer",
          "none",
          "--status",
          "open",
          "--role",
          "fl",
          "--payload",
          "{}",
        ],
        { cwd: repoDir, dbPath },
      );
      assert.equal(badNewQ.code, 1);
      assert.match(badNewQ.stderr, /INVALID_ARGUMENT/);

      const extraPositional = await invokeCli(["thread", "get", thread.id, "extra"], {
        cwd: repoDir,
        dbPath,
      });
      assert.equal(extraPositional.code, 1);
      assert.match(extraPositional.stderr, /INVALID_ARGS/);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
