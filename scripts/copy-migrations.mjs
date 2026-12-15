import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = path.join(rootDir, "src");
const distDir = path.join(rootDir, "dist");

function copySqlMigrations(currentSrcDir) {
  const entries = fs.readdirSync(currentSrcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(currentSrcDir, entry.name);
    if (entry.isDirectory()) {
      copySqlMigrations(srcPath);
      continue;
    }

    if (entry.isFile() && entry.name.endsWith(".sql")) {
      const relativePath = path.relative(srcDir, srcPath);
      const destPath = path.join(distDir, relativePath);
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

copySqlMigrations(srcDir);
