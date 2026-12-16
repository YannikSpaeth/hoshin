import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createProject,
  createState,
  createTag,
  deleteTag,
  getStateByName,
  getTagByName,
  listStates,
  listTags,
  openDatabase,
} from "../src/index.ts";

describe("states", () => {
  it("seeds the default global states on a fresh database", async () => {
    const store = await openDatabase({ dbPath: ":memory:" });
    try {
      const states = listStates(store.db);
      assert.deepEqual(
        states.map((s) => ({ name: s.name, kind: s.kind, projectId: s.projectId })),
        [
          { name: "open", kind: "open", projectId: null },
          { name: "raw", kind: "open", projectId: null },
          { name: "needs_info", kind: "open", projectId: null },
          { name: "ready", kind: "open", projectId: null },
          { name: "parked", kind: "parked", projectId: null },
          { name: "done", kind: "closed", projectId: null },
          { name: "rejected", kind: "closed", projectId: null },
          { name: "promoted", kind: "closed", projectId: null },
          { name: "dropped", kind: "closed", projectId: null },
        ],
      );
    } finally {
      store.close();
    }
  });

  it("supports project-specific states, kind filtering, and uniqueness enforcement", async () => {
    const store = await openDatabase({ dbPath: ":memory:" });
    try {
      const project = createProject(store.db, { name: "Demo" });

      const custom = createState(store.db, {
        name: "In Review",
        kind: "open",
        projectId: project.id,
        sortOrder: 15,
      });
      assert.equal(custom.name, "in review");
      assert.equal(custom.projectId, project.id);

      const openStates = listStates(store.db, { projectId: project.id, kind: "open" });
      assert.deepEqual(
        openStates.map((s) => s.name),
        ["open", "raw", "needs_info", "ready", "in review"],
      );

      const projectOnly = listStates(store.db, {
        projectId: project.id,
        includeGlobal: false,
      });
      assert.equal(projectOnly.length, 1);
      assert.equal(projectOnly[0]?.id, custom.id);

      // Project-specific state overrides global lookup of the same name
      const overrideOpen = createState(store.db, {
        name: "open",
        kind: "open",
        projectId: project.id,
      });
      const lookedUp = getStateByName(store.db, "open", project.id);
      assert.equal(lookedUp?.id, overrideOpen.id);

      // Duplicate global state name fails
      assert.throws(() => createState(store.db, { name: "open", kind: "open" }));

      // Duplicate project state name fails
      assert.throws(() =>
        createState(store.db, { name: "in review", kind: "open", projectId: project.id }),
      );
    } finally {
      store.close();
    }
  });
});

describe("tags", () => {
  it("supports global tags (projectId null) and project-specific tags", async () => {
    const store = await openDatabase({ dbPath: ":memory:" });
    try {
      const project = createProject(store.db, { name: "Demo" });

      const bug = createTag(store.db, { name: "Bug", description: "Defect report" });
      const backend = createTag(store.db, { name: "backend" });
      const localTag = createTag(store.db, {
        name: "release-blocker",
        projectId: project.id,
      });

      assert.equal(bug.name, "bug");
      assert.equal(bug.projectId, null);
      assert.equal(localTag.projectId, project.id);

      assert.deepEqual(
        listTags(store.db).map((t) => t.name),
        ["backend", "bug"],
      );

      assert.deepEqual(
        listTags(store.db, { projectId: project.id }).map((t) => t.name),
        ["backend", "bug", "release-blocker"],
      );

      assert.deepEqual(
        listTags(store.db, { projectId: project.id, includeGlobal: false }).map((t) => t.name),
        ["release-blocker"],
      );

      // Duplicate global tag fails
      assert.throws(() => createTag(store.db, { name: "bug" }));

      // Project-specific tag with same name as global tag is allowed and takes precedence
      const projectBug = createTag(store.db, { name: "bug", projectId: project.id });
      assert.equal(getTagByName(store.db, "bug", project.id)?.id, projectBug.id);
      assert.equal(getTagByName(store.db, "bug")?.id, bug.id);

      assert.equal(deleteTag(store.db, backend.id), true);
      assert.equal(deleteTag(store.db, backend.id), false);
    } finally {
      store.close();
    }
  });
});
