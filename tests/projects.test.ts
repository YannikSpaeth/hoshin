import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  createProject,
  DB_PATH_ENV_VAR,
  listProjectPaths,
  mapProjectPath,
  openDatabase,
  resolveDbPath,
  resolveProject,
} from "../src/index.ts";

describe("database path resolution", () => {
  it("uses HOSHIN_DB_PATH when set", () => {
    const customPath = path.join(os.tmpdir(), "custom-hoshin.db");
    const resolved = resolveDbPath({
      env: { [DB_PATH_ENV_VAR]: customPath },
    });
    assert.equal(resolved, path.resolve(customPath));
  });

  it("falls back to OS-specific persistent user data directories", () => {
    const winPath = resolveDbPath({
      env: { LOCALAPPDATA: "C:\\Users\\demo\\AppData\\Local" },
      platform: "win32",
      homedir: "C:\\Users\\demo",
    });
    assert.equal(winPath, "C:\\Users\\demo\\AppData\\Local\\hoshin\\hoshin.db");

    const macPath = resolveDbPath({
      env: {},
      platform: "darwin",
      homedir: "/Users/demo",
    });
    assert.equal(macPath, "/Users/demo/Library/Application Support/hoshin/hoshin.db");

    const linuxPath = resolveDbPath({
      env: {},
      platform: "linux",
      homedir: "/home/demo",
    });
    assert.equal(linuxPath, "/home/demo/.local/share/hoshin/hoshin.db");
  });
});

describe("3-step project resolution", () => {
  it("resolves explicit project names and respects autoCreate", async () => {
    const store = await openDatabase({ dbPath: ":memory:" });
    try {
      const missing = resolveProject(store.db, {
        project: "alpha-app",
        autoCreate: false,
      });
      assert.equal(missing, null);

      const created = resolveProject(store.db, { project: "Alpha App" });
      assert.ok(created);
      assert.equal(created.source, "explicit");
      assert.equal(created.created, true);
      assert.equal(created.project.slug, "alpha-app");

      const foundBySlug = resolveProject(store.db, { project: "alpha-app" });
      assert.ok(foundBySlug);
      assert.equal(foundBySlug.source, "explicit");
      assert.equal(foundBySlug.created, false);
      assert.equal(foundBySlug.project.id, created.project.id);

      const foundById = resolveProject(store.db, { project: created.project.id });
      assert.ok(foundById);
      assert.equal(foundById.project.id, created.project.id);
    } finally {
      store.close();
    }
  });

  it("resolves via local path mapping including nested subdirectories", async () => {
    const store = await openDatabase({ dbPath: ":memory:" });
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoshin-proj-"));
    const repoDir = path.join(tmpDir, "local-checkout");
    const subDir = path.join(repoDir, "src", "core");
    fs.mkdirSync(subDir, { recursive: true });

    try {
      const project = createProject(store.db, { name: "Shared Project", slug: "shared-project" });
      mapProjectPath(store.db, project.id, repoDir);

      const resolved = resolveProject(store.db, { cwd: subDir });
      assert.ok(resolved);
      assert.equal(resolved.source, "path_mapping");
      assert.equal(resolved.created, false);
      assert.equal(resolved.project.id, project.id);
    } finally {
      store.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("falls back to normalized git root folder name without writing files into the repo", async () => {
    const store = await openDatabase({ dbPath: ":memory:" });
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoshin-git-"));
    const repoDir = path.join(tmpDir, "My Cool_Repo");
    const gitDir = path.join(repoDir, ".git");
    const nestedDir = path.join(repoDir, "packages", "web");
    fs.mkdirSync(gitDir, { recursive: true });
    fs.mkdirSync(nestedDir, { recursive: true });

    const beforeEntries = fs.readdirSync(repoDir).sort();

    try {
      const first = resolveProject(store.db, { cwd: nestedDir });
      assert.ok(first);
      assert.equal(first.source, "fallback");
      assert.equal(first.created, true);
      assert.equal(first.project.slug, "my-cool-repo");

      // Verify nothing was written into the target git repo
      const afterEntries = fs.readdirSync(repoDir).sort();
      assert.deepEqual(afterEntries, beforeEntries);

      // Verify path mapping was recorded so subsequent lookups hit step 2
      const paths = listProjectPaths(store.db, first.project.id);
      assert.equal(paths.length, 1);

      const second = resolveProject(store.db, { cwd: nestedDir });
      assert.ok(second);
      assert.equal(second.source, "path_mapping");
      assert.equal(second.created, false);
      assert.equal(second.project.id, first.project.id);
    } finally {
      store.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("falls back to cwd folder name when outside any git repository", async () => {
    const store = await openDatabase({ dbPath: ":memory:" });
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoshin-nogit-"));
    const folderDir = path.join(tmpDir, "Scratch Notes");
    fs.mkdirSync(folderDir, { recursive: true });

    try {
      const unresolved = resolveProject(store.db, { cwd: folderDir, autoCreate: false });
      assert.equal(unresolved, null);

      const resolved = resolveProject(store.db, { cwd: folderDir });
      assert.ok(resolved);
      assert.equal(resolved.source, "fallback");
      assert.equal(resolved.created, true);
      assert.equal(resolved.project.slug, "scratch-notes");
    } finally {
      store.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("resolves linked Git worktrees to the main repository project instead of creating per-worktree projects", async () => {
    const store = await openDatabase({ dbPath: ":memory:" });
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoshin-wt-"));
    const mainRepo = path.join(tmpDir, "hoshin");
    const mainGitDir = path.join(mainRepo, ".git");
    const wt1MetaDir = path.join(mainGitDir, "worktrees", "hoshin-fl-5");
    const wt2MetaDir = path.join(mainGitDir, "worktrees", "hoshin-fl-6");
    const wt1Dir = path.join(tmpDir, "hoshin-fl-5");
    const wt1Nested = path.join(wt1Dir, "src", "mcp");
    const wt2Dir = path.join(tmpDir, "hoshin-fl-6");

    fs.mkdirSync(wt1MetaDir, { recursive: true });
    fs.mkdirSync(wt2MetaDir, { recursive: true });
    fs.mkdirSync(wt1Nested, { recursive: true });
    fs.mkdirSync(wt2Dir, { recursive: true });

    fs.writeFileSync(path.join(wt1MetaDir, "commondir"), "../..\n", "utf8");
    fs.writeFileSync(path.join(wt2MetaDir, "commondir"), "../..\n", "utf8");
    fs.writeFileSync(path.join(wt1Dir, ".git"), `gitdir: ${wt1MetaDir}\n`, "utf8");
    fs.writeFileSync(path.join(wt2Dir, ".git"), `gitdir: ${wt2MetaDir}\n`, "utf8");

    try {
      // First resolution from inside worktree 1 creates the project using the main repo name ("hoshin")
      const fromWt1 = resolveProject(store.db, { cwd: wt1Nested });
      assert.ok(fromWt1);
      assert.equal(fromWt1.created, true);
      assert.equal(fromWt1.project.slug, "hoshin");
      assert.equal(fromWt1.project.name, "hoshin");

      // Second parallel worktree resolves to the exact same project via main repo path mapping
      const fromWt2 = resolveProject(store.db, { cwd: wt2Dir });
      assert.ok(fromWt2);
      assert.equal(fromWt2.created, false);
      assert.equal(fromWt2.source, "path_mapping");
      assert.equal(fromWt2.project.id, fromWt1.project.id);

      // Main checkout also resolves to the exact same project
      const fromMain = resolveProject(store.db, { cwd: mainRepo });
      assert.ok(fromMain);
      assert.equal(fromMain.created, false);
      assert.equal(fromMain.source, "path_mapping");
      assert.equal(fromMain.project.id, fromWt1.project.id);

      // Only the main repo path is stored (no stale per-worktree duplicates)
      const paths = listProjectPaths(store.db, fromWt1.project.id);
      assert.equal(paths.length, 1);
    } finally {
      store.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
