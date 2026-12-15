import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function loadPackageVersion(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const pkgPath = path.resolve(currentDir, "../../package.json");
  const raw = fs.readFileSync(pkgPath, "utf8");
  const parsed = JSON.parse(raw) as { version?: unknown };
  return typeof parsed.version === "string" ? parsed.version : "0.0.0";
}

export const APP_VERSION = loadPackageVersion();
