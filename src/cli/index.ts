import path from "node:path";
import { parseArgs } from "node:util";
import {
  APP_NAME,
  APP_VERSION,
  formatActionableError,
  HoshinError,
  openDatabase,
} from "../core/index.ts";
import {
  startStdioMcpServer,
  type RunningMcpServer,
  type StartStdioMcpServerOptions,
} from "../mcp/index.ts";
import {
  DEFAULT_MODULES,
  type HoshinCliCommand,
  type HoshinModule,
} from "../modules/index.ts";

export interface RunCliOptions {
  readonly cwd?: string;
  readonly dbPath?: string;
  readonly modules?: readonly HoshinModule[];
  readonly stdout?: NodeJS.WritableStream;
  readonly stderr?: NodeJS.WritableStream;
  readonly startMcp?: (options: StartStdioMcpServerOptions) => Promise<RunningMcpServer>;
}

function collectCliCommands(modules: readonly HoshinModule[]): Map<string, HoshinCliCommand> {
  const commands = new Map<string, HoshinCliCommand>();
  const reserved = new Set(["mcp", "version", "help"]);

  for (const mod of modules) {
    for (const cmd of mod.cliCommands ?? []) {
      if (reserved.has(cmd.name)) {
        throw new Error(`Module "${mod.name}" cannot register reserved CLI command "${cmd.name}".`);
      }
      if (commands.has(cmd.name)) {
        throw new Error(`Duplicate CLI command "${cmd.name}" in module "${mod.name}".`);
      }
      commands.set(cmd.name, cmd);
    }
  }

  return commands;
}

function formatRootHelp(moduleCommands: ReadonlyMap<string, HoshinCliCommand>): string {
  const lines = [
    `${APP_NAME} v${APP_VERSION}`,
    "",
    "Usage: hoshin [--db <path>] [--cwd <dir>] <command> [options]",
    "",
    "Core commands:",
    "  mcp           Start the stdio MCP server",
    "  version       Print the Hoshin version",
    "  help          Show this help message",
  ];

  if (moduleCommands.size > 0) {
    lines.push("", "Module commands:");
    for (const cmd of moduleCommands.values()) {
      lines.push(`  ${cmd.name.padEnd(13)} ${cmd.summary}`);
    }
  }

  lines.push("", "Run 'hoshin <command> --help' for command-specific options.", "");
  return lines.join("\n");
}

function extractLeadingGlobalFlags(argv: readonly string[]): {
  dbPath?: string;
  cwd?: string;
  rest: readonly string[];
} {
  let dbPath: string | undefined;
  let cwd: string | undefined;
  let index = 0;

  while (index < argv.length) {
    const token = argv[index];
    if (token === "--db") {
      const value = argv[index + 1];
      if (!value) {
        throw new HoshinError(
          "INVALID_ARGS",
          "Option '--db' requires a path argument.",
          "Example: hoshin --db /path/to/hoshin.db project list",
        );
      }
      dbPath = value;
      index += 2;
      continue;
    }
    if (token === "--cwd") {
      const value = argv[index + 1];
      if (!value) {
        throw new HoshinError(
          "INVALID_ARGS",
          "Option '--cwd' requires a directory argument.",
          "Example: hoshin --cwd /path/to/repo project init",
        );
      }
      cwd = value;
      index += 2;
      continue;
    }
    break;
  }

  return {
    ...(dbPath !== undefined ? { dbPath } : {}),
    ...(cwd !== undefined ? { cwd } : {}),
    rest: argv.slice(index),
  };
}

function printMcpHelp(stdout: NodeJS.WritableStream): void {
  stdout.write(
    [
      "Usage: hoshin mcp [options]",
      "",
      "Start the Hoshin MCP server over stdio.",
      "",
      "Options:",
      "  --db <path>    Override SQLite database path",
      "  --cwd <dir>    Override working directory for project resolution",
      "  -h, --help     Show this help message",
      "",
    ].join("\n"),
  );
}

async function runMcpCommand(
  args: readonly string[],
  baseCwd: string,
  baseDbPath: string | undefined,
  modules: readonly HoshinModule[],
  stdout: NodeJS.WritableStream,
  startMcp: (options: StartStdioMcpServerOptions) => Promise<RunningMcpServer>,
): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: false,
      options: {
        db: { type: "string" },
        cwd: { type: "string" },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new HoshinError(
      "INVALID_ARGS",
      message,
      "Run 'hoshin mcp --help' to see valid options.",
    );
  }

  if (parsed.values.help) {
    printMcpHelp(stdout);
    return 0;
  }

  const resolvedCwd = parsed.values.cwd ? path.resolve(baseCwd, parsed.values.cwd) : baseCwd;
  const resolvedDbPath = parsed.values.db ?? baseDbPath;

  const running = await startMcp({
    ...(resolvedDbPath ? { dbPath: resolvedDbPath } : {}),
    cwd: resolvedCwd,
    modules,
  });

  if (startMcp === startStdioMcpServer) {
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) {
          return;
        }
        settled = true;
        process.off("SIGINT", onShutdown);
        process.off("SIGTERM", onShutdown);
        process.stdin.off("end", onShutdown);
        process.stdin.off("close", onShutdown);
        resolve();
      };

      const onShutdown = () => {
        void running.close().finally(finish);
      };

      const prevOnClose = running.transport.onclose;
      running.transport.onclose = () => {
        prevOnClose?.();
        finish();
      };

      process.on("SIGINT", onShutdown);
      process.on("SIGTERM", onShutdown);
      process.stdin.once("end", onShutdown);
      process.stdin.once("close", onShutdown);
    });
  }

  return 0;
}

export async function runCli(
  argv: readonly string[],
  options: RunCliOptions = {},
): Promise<number> {
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const modules = options.modules ?? DEFAULT_MODULES;
  const startMcp = options.startMcp ?? startStdioMcpServer;

  try {
    const moduleCommands = collectCliCommands(modules);
    const { dbPath: flagDbPath, cwd: flagCwd, rest } = extractLeadingGlobalFlags(argv);
    const baseCwd = flagCwd
      ? path.resolve(options.cwd ?? process.cwd(), flagCwd)
      : (options.cwd ?? process.cwd());
    const dbPath = flagDbPath ?? options.dbPath;

    const [command, ...commandArgs] = rest;

    if (!command || command === "help" || command === "--help" || command === "-h") {
      stdout.write(formatRootHelp(moduleCommands));
      return 0;
    }

    if (command === "version" || command === "--version" || command === "-v") {
      stdout.write(`${APP_NAME} ${APP_VERSION}\n`);
      return 0;
    }

    if (command === "mcp") {
      return await runMcpCommand(commandArgs, baseCwd, dbPath, modules, stdout, startMcp);
    }

    const moduleCommand = moduleCommands.get(command);
    if (moduleCommand) {
      const db = await openDatabase({
        ...(dbPath ? { dbPath } : {}),
      });
      try {
        return await moduleCommand.run(commandArgs, {
          db,
          cwd: baseCwd,
          stdout,
          stderr,
        });
      } finally {
        db.close();
      }
    }

    const available = ["mcp", ...moduleCommands.keys(), "version", "help"].join(", ");
    throw new HoshinError(
      "UNKNOWN_COMMAND",
      `Unknown command "${command}". Available commands: ${available}.`,
      "Run 'hoshin --help' to see usage.",
    );
  } catch (error) {
    const payload = formatActionableError(error);
    stderr.write(`Error (${payload.code}): ${payload.error}\n`);
    if (payload.next) {
      stderr.write(`Next: ${payload.next}\n`);
    }
    return 1;
  }
}
