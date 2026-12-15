import path from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import {
  createProject,
  findMainGitRoot,
  getProjectBySlug,
  HoshinError,
  listProjectPaths,
  listProjects,
  mapProjectPath,
  resolveProject,
  type Project,
} from "../../core/index.ts";
import { defineTool, type HoshinCliCommand, type HoshinCliContext, type HoshinModule } from "../types.ts";

function serializeProject(project: Project, paths?: readonly string[]) {
  return {
    id: project.id,
    slug: project.slug,
    name: project.name,
    description: project.description,
    ...(paths !== undefined ? { paths } : {}),
  };
}

const projectListTool = defineTool({
  name: "project_list",
  description: "List all registered Hoshin projects with their IDs, slugs, and mapped local paths.",
  inputSchema: {},
  annotations: {
    readOnlyHint: true,
    idempotentHint: true,
  },
  handler: (_input, ctx) => {
    const active = ctx.resolveProject({ autoCreate: false });
    const projects = listProjects(ctx.db).map((project) =>
      serializeProject(
        project,
        listProjectPaths(ctx.db, project.id).map((entry) => entry.path),
      ),
    );

    return {
      projectId: active?.project.id ?? null,
      projects,
    };
  },
});

const projectResolveTool = defineTool({
  name: "project_resolve",
  description: "Resolve the active Hoshin project by ID, slug, or working directory path.",
  inputSchema: {
    project: z.string().trim().min(1).optional().describe("Explicit project ID or slug."),
    cwd: z.string().trim().min(1).optional().describe("Working directory path override."),
    autoCreate: z
      .boolean()
      .optional()
      .describe("Auto-create and map the project if missing (default: true)."),
  },
  mutates: true,
  annotations: {
    idempotentHint: true,
  },
  handler: (input, ctx) => {
    const resolved = ctx.resolveProject({
      ...(input.project !== undefined ? { project: input.project } : {}),
      ...(input.cwd !== undefined ? { cwd: input.cwd } : {}),
      ...(input.autoCreate !== undefined ? { autoCreate: input.autoCreate } : {}),
    });

    if (!resolved) {
      throw new HoshinError(
        "PROJECT_NOT_FOUND",
        "No matching project found.",
        "Call project_list to see existing projects, or retry project_resolve with autoCreate: true.",
      );
    }

    const paths = listProjectPaths(ctx.db, resolved.project.id).map((entry) => entry.path);
    return {
      projectId: resolved.project.id,
      project: serializeProject(resolved.project, paths),
      source: resolved.source,
      created: resolved.created,
      session: ctx.session,
    };
  },
});

function printProjectHelp(stdout: NodeJS.WritableStream): void {
  stdout.write(
    [
      "Usage: hoshin project <command> [options]",
      "",
      "Commands:",
      "  init [name]   Create or map a project for the current directory",
      "  list          List registered projects and mapped paths",
      "",
      "Options for init:",
      "  --slug <slug>          Custom project slug",
      "  --path <dir>           Directory to map (defaults to git root or cwd)",
      "  --description <text>   Optional project description",
      "  --json                 Output compact JSON",
      "",
      "Options for list:",
      "  --json                 Output compact JSON",
      "",
    ].join("\n"),
  );
}

function runProjectInit(args: readonly string[], ctx: HoshinCliContext): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        slug: { type: "string" },
        path: { type: "string" },
        description: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new HoshinError(
      "INVALID_ARGS",
      message,
      "Run 'hoshin project --help' to see valid options.",
    );
  }

  if (parsed.values.help) {
    printProjectHelp(ctx.stdout);
    return 0;
  }

  const rawTargetDir = parsed.values.path
    ? path.resolve(ctx.cwd, parsed.values.path)
    : (findMainGitRoot(ctx.cwd) ?? path.resolve(ctx.cwd));
  const explicitName = parsed.positionals[0]?.trim();
  const explicitSlug = parsed.values.slug?.trim();

  let project: Project;
  let created = false;

  if (explicitName || explicitSlug) {
    const lookupSlug = explicitSlug ?? explicitName!;
    const existing = getProjectBySlug(ctx.db.db, lookupSlug);
    if (existing) {
      project = existing;
      created = false;
    } else {
      project = createProject(ctx.db.db, {
        name: explicitName ?? explicitSlug!,
        ...(explicitSlug ? { slug: explicitSlug } : {}),
        ...(parsed.values.description !== undefined
          ? { description: parsed.values.description }
          : {}),
      });
      created = true;
    }
    mapProjectPath(ctx.db.db, project.id, rawTargetDir);
  } else {
    const resolved = resolveProject(ctx.db.db, {
      cwd: rawTargetDir,
      autoCreate: true,
    });
    if (!resolved) {
      throw new HoshinError(
        "PROJECT_INIT_FAILED",
        "Could not resolve or initialize a project for this directory.",
        "Pass an explicit name, e.g. 'hoshin project init my-project'.",
      );
    }
    project = resolved.project;
    created = resolved.created;
    mapProjectPath(ctx.db.db, project.id, rawTargetDir);
  }

  const mappedPaths = listProjectPaths(ctx.db.db, project.id).map((entry) => entry.path);
  const payload = {
    projectId: project.id,
    project: serializeProject(project, mappedPaths),
    created,
  };

  if (parsed.values.json) {
    ctx.stdout.write(`${JSON.stringify(payload)}\n`);
    return 0;
  }

  const status = created ? "Initialized" : "Mapped";
  ctx.stdout.write(
    [
      `${status} project "${project.name}" (${project.slug})`,
      `  id:   ${project.id}`,
      `  path: ${rawTargetDir}`,
      "",
    ].join("\n"),
  );
  return 0;
}

function runProjectList(args: readonly string[], ctx: HoshinCliContext): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: false,
      options: {
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new HoshinError(
      "INVALID_ARGS",
      message,
      "Run 'hoshin project --help' to see valid options.",
    );
  }

  if (parsed.values.help) {
    printProjectHelp(ctx.stdout);
    return 0;
  }

  const projects = listProjects(ctx.db.db).map((project) =>
    serializeProject(
      project,
      listProjectPaths(ctx.db.db, project.id).map((entry) => entry.path),
    ),
  );

  if (parsed.values.json) {
    ctx.stdout.write(`${JSON.stringify({ projects })}\n`);
    return 0;
  }

  if (projects.length === 0) {
    ctx.stdout.write(
      "No projects registered yet. Run 'hoshin project init' inside a project directory to create one.\n",
    );
    return 0;
  }

  for (const project of projects) {
    ctx.stdout.write(`${project.slug} (${project.id}) — ${project.name}\n`);
    for (const mappedPath of project.paths ?? []) {
      ctx.stdout.write(`  path: ${mappedPath}\n`);
    }
  }
  return 0;
}

const projectCliCommand: HoshinCliCommand = {
  name: "project",
  summary: "Initialize or list Hoshin projects",
  usage: "hoshin project <init|list> [options]",
  run(args, ctx) {
    const [subcommand, ...rest] = args;
    if (!subcommand || subcommand === "help" || subcommand === "--help" || subcommand === "-h") {
      printProjectHelp(ctx.stdout);
      return 0;
    }

    if (subcommand === "init") {
      return runProjectInit(rest, ctx);
    }

    if (subcommand === "list") {
      return runProjectList(rest, ctx);
    }

    throw new HoshinError(
      "UNKNOWN_SUBCOMMAND",
      `Unknown project subcommand "${subcommand}".`,
      "Use 'hoshin project init' or 'hoshin project list'.",
    );
  },
};

export const projectModule: HoshinModule = {
  name: "project",
  description: "Core project discovery, resolution, and local path mapping.",
  instructions:
    "Use project_resolve to confirm the active projectId before scoping work, or project_list to inspect registered projects.",
  tools: [projectListTool, projectResolveTool],
  resources: [
    {
      name: "projects",
      uri: "hoshin://projects",
      description: "Compact JSON list of registered Hoshin projects and mapped local paths.",
      mimeType: "application/json",
      handler: (ctx) => {
        const projects = listProjects(ctx.db).map((project) =>
          serializeProject(
            project,
            listProjectPaths(ctx.db, project.id).map((entry) => entry.path),
          ),
        );
        return JSON.stringify({ projects });
      },
    },
  ],
  cliCommands: [projectCliCommand],
};
