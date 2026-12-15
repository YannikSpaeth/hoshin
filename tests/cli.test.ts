import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";
import { APP_VERSION, DEFAULT_MODULES, runCli, type HoshinModule } from "../src/index.ts";

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function invokeCli(
  argv: readonly string[],
  options: {
    cwd?: string;
    dbPath?: string;
    modules?: readonly HoshinModule[];
  } = {},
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

describe("CLI host", () => {
  it("prints version and help", async () => {
    const versionRes = await invokeCli(["--version"]);
    assert.equal(versionRes.code, 0);
    assert.equal(versionRes.stdout.trim(), `hoshin ${APP_VERSION}`);

    const helpRes = await invokeCli(["--help"]);
    assert.equal(helpRes.code, 0);
    assert.match(helpRes.stdout, /\bmcp\b/);
    assert.match(helpRes.stdout, /\bproject\b/);
    assert.match(helpRes.stdout, /\bversion\b/);
  });

  it("initializes and lists projects via CLI", async () => {
    const tempDir = makeTempDir("hoshin-cli-project-");
    const dbPath = path.join(tempDir, "hoshin.db");
    const repoDir = path.join(tempDir, "demo-app");
    fs.mkdirSync(repoDir, { recursive: true });

    try {
      const emptyList = await invokeCli(["project", "list"], { dbPath, cwd: repoDir });
      assert.equal(emptyList.code, 0);
      assert.match(emptyList.stdout, /No projects registered yet/);

      const initRes = await invokeCli(["project", "init", "Demo App", "--json"], {
        dbPath,
        cwd: repoDir,
      });
      assert.equal(initRes.code, 0);
      const initPayload = JSON.parse(initRes.stdout) as {
        projectId: string;
        created: boolean;
        project: { slug: string; name: string };
      };
      assert.equal(initPayload.created, true);
      assert.equal(initPayload.project.slug, "demo-app");

      const listRes = await invokeCli(["project", "list", "--json"], {
        dbPath,
        cwd: repoDir,
      });
      assert.equal(listRes.code, 0);
      const listPayload = JSON.parse(listRes.stdout) as {
        projects: Array<{ id: string; slug: string }>;
      };
      assert.equal(listPayload.projects.length, 1);
      assert.equal(listPayload.projects[0]?.id, initPayload.projectId);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("returns actionable errors for unknown commands and subcommands", async () => {
    const unknownCmd = await invokeCli(["nonexistent"]);
    assert.equal(unknownCmd.code, 1);
    assert.match(unknownCmd.stderr, /UNKNOWN_COMMAND/);
    assert.match(unknownCmd.stderr, /Available commands:/);
    assert.match(unknownCmd.stderr, /Next:/);

    const tempDir = makeTempDir("hoshin-cli-err-");
    const dbPath = path.join(tempDir, "hoshin.db");
    try {
      const unknownSub = await invokeCli(["project", "bogus"], { dbPath, cwd: tempDir });
      assert.equal(unknownSub.code, 1);
      assert.match(unknownSub.stderr, /UNKNOWN_SUBCOMMAND/);
      assert.match(unknownSub.stderr, /hoshin project init/);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("supports module-registered CLI commands without modifying CLI host", async () => {
    const tempDir = makeTempDir("hoshin-cli-mod-");
    const dbPath = path.join(tempDir, "hoshin.db");
    const customModule: HoshinModule = {
      name: "demo",
      cliCommands: [
        {
          name: "demo",
          summary: "Demo module command",
          run: (args, ctx) => {
            ctx.stdout.write(`demo:${args.join(",")}\n`);
            return 0;
          },
        },
      ],
    };

    try {
      const res = await invokeCli(["demo", "alpha", "beta"], {
        dbPath,
        cwd: tempDir,
        modules: [...DEFAULT_MODULES, customModule],
      });
      assert.equal(res.code, 0);
      assert.equal(res.stdout.trim(), "demo:alpha,beta");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("passes resolved db and cwd options to the MCP launcher", async () => {
    let capturedDbPath: string | undefined;
    let capturedCwd: string | undefined;
    const stdout = new PassThrough();
    const stderr = new PassThrough();

    const code = await runCli(["mcp", "--db", ":memory:", "--cwd", "."], {
      cwd: process.cwd(),
      stdout,
      stderr,
      startMcp: async (opts) => {
        capturedDbPath = opts.dbPath;
        capturedCwd = opts.cwd;
        return {
          server: {} as never,
          transport: {} as never,
          close: async () => {},
        };
      },
    });

    assert.equal(code, 0);
    assert.equal(capturedDbPath, ":memory:");
    assert.equal(capturedCwd, process.cwd());
  });
});
