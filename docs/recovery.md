# Database Backup & Recovery Guide

Hoshin stores all data in a single local SQLite database (`hoshin.db`) using WAL (Write-Ahead Log) mode. Before applying any pending schema migration on an existing database, Hoshin automatically creates a standalone snapshot using Node 24's built-in `node:sqlite` backup API.

## 1. Where files live

By default, `hoshin.db` lives in your OS user data directory (unless overridden with `HOSHIN_DB_PATH`):

| OS | Default database path |
| --- | --- |
| Windows | `%LOCALAPPDATA%\hoshin\hoshin.db` |
| macOS | `~/Library/Application Support/hoshin/hoshin.db` |
| Linux | `${XDG_DATA_HOME:-~/.local/share}/hoshin/hoshin.db` |

Backups are stored in a `backups/` folder next to `hoshin.db`:

- `backups/migrations/` — Automatic pre-migration snapshots (named `<timestamp>-pre-migration-before-<migration_id>.db`). Hoshin keeps the latest **10** and prunes older ones automatically.
- `backups/manual/` — Manual snapshots created via `createBackup({ kind: "manual" })`. Never auto-deleted.

> **When backups are skipped:** Brand-new empty databases (first-time setup) and databases with no pending migrations do not create a pre-migration backup. If a backup fails before a migration, Hoshin aborts the migration and leaves `hoshin.db` untouched.

## 2. Verify a database or backup

You do not need an external `sqlite3` CLI installed — Node 24's built-in `node:sqlite` can check any file directly:

```bash
node --input-type=module -e "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync(process.argv[1], { readOnly: true }); console.log('integrity:', db.prepare('PRAGMA integrity_check;').all()); console.log('foreign_keys:', db.prepare('PRAGMA foreign_key_check;').all()); console.log('migrations:', db.prepare('SELECT id, applied_at FROM schema_migrations ORDER BY id').all()); db.close();" "/path/to/hoshin.db"
```

A healthy database prints `integrity_check: 'ok'` and an empty `foreign_keys: []` array.

## 3. Restore from a backup

1. **Stop Hoshin** and any coding agent sessions currently using `hoshin.db`.
2. **Verify the backup file** you plan to restore using the command above.
3. **Move aside the current database and its WAL sidecar files** (`hoshin.db`, `hoshin.db-wal`, `hoshin.db-shm`) so SQLite does not replay old WAL pages on top of the restored file:

   **PowerShell (Windows):**
   ```powershell
   $dir = "$env:LOCALAPPDATA\hoshin"
   Move-Item "$dir\hoshin.db" "$dir\hoshin.db.broken" -Force
   Remove-Item "$dir\hoshin.db-wal", "$dir\hoshin.db-shm" -ErrorAction SilentlyContinue
   Copy-Item "$dir\backups\migrations\<chosen-backup>.db" "$dir\hoshin.db"
   ```

   **bash / zsh (macOS / Linux):**
   ```bash
   DIR="${XDG_DATA_HOME:-$HOME/.local/share}/hoshin" # macOS: "$HOME/Library/Application Support/hoshin"
   mv "$DIR/hoshin.db" "$DIR/hoshin.db.broken"
   rm -f "$DIR/hoshin.db-wal" "$DIR/hoshin.db-shm"
   cp "$DIR/backups/migrations/<chosen-backup>.db" "$DIR/hoshin.db"
   ```

4. **Re-run the integrity check** on `hoshin.db` to confirm the restored copy is healthy before starting Hoshin again.
