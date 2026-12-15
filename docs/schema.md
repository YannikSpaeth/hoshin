<!-- Generated from SQLite migrations by scripts/schema-docs.ts. Do not edit manually. -->
# Database Schema

Auto-generated from a freshly migrated SQLite database. Regenerate after schema changes with:

```bash
npm run docs:schema
```

> **Note:** Hoshin also maintains an internal `schema_migrations (id, applied_at)` table to track applied SQL migrations. It is omitted below to keep this reference focused on application data.

## Entity Relationship Diagram

```mermaid
erDiagram
  project_paths {
    TEXT id PK
    TEXT project_id FK
    TEXT path UK
    TEXT created_at
    TEXT updated_at
  }
  projects {
    TEXT id PK
    TEXT slug UK
    TEXT name
    TEXT description
    TEXT created_at
    TEXT updated_at
  }
  states {
    TEXT id PK
    TEXT project_id FK
    TEXT name
    TEXT kind
    INTEGER sort_order
    TEXT created_at
    TEXT updated_at
  }
  tags {
    TEXT id PK
    TEXT project_id FK
    TEXT name
    TEXT description
    TEXT created_at
    TEXT updated_at
  }

  projects ||--o{ project_paths : "project_id"
  projects |o--o{ states : "project_id"
  projects |o--o{ tags : "project_id"
```

## Tables

### `project_paths`

| Column | Type | Nullable | Default | Keys |
| --- | --- | --- | --- | --- |
| `id` | `TEXT` | No | — | PK |
| `project_id` | `TEXT` | No | — | FK -> `projects(id)` |
| `path` | `TEXT` | No | — | UNIQUE |
| `created_at` | `TEXT` | No | — | — |
| `updated_at` | `TEXT` | No | — | — |

**Foreign keys:**
- `project_id` -> `projects(id)` (ON DELETE CASCADE)

**Indexes:**
- `idx_project_paths_project_id` (on `project_id`)

### `projects`

| Column | Type | Nullable | Default | Keys |
| --- | --- | --- | --- | --- |
| `id` | `TEXT` | No | — | PK |
| `slug` | `TEXT` | No | — | UNIQUE |
| `name` | `TEXT` | No | — | — |
| `description` | `TEXT` | Yes | — | — |
| `created_at` | `TEXT` | No | — | — |
| `updated_at` | `TEXT` | No | — | — |

### `states`

| Column | Type | Nullable | Default | Keys |
| --- | --- | --- | --- | --- |
| `id` | `TEXT` | No | — | PK |
| `project_id` | `TEXT` | Yes | — | FK -> `projects(id)` |
| `name` | `TEXT` | No | — | — |
| `kind` | `TEXT` | No | — | — |
| `sort_order` | `INTEGER` | No | `0` | — |
| `created_at` | `TEXT` | No | — | — |
| `updated_at` | `TEXT` | No | — | — |

**Foreign keys:**
- `project_id` -> `projects(id)` (ON DELETE CASCADE)

**Check constraints:**
- `kind IN ('open', 'parked', 'closed')`

**Indexes:**
- `idx_states_global_name` (UNIQUE on `name`) `WHERE project_id IS NULL`
- `idx_states_project_name` (UNIQUE on `project_id, name`) `WHERE project_id IS NOT NULL`

### `tags`

| Column | Type | Nullable | Default | Keys |
| --- | --- | --- | --- | --- |
| `id` | `TEXT` | No | — | PK |
| `project_id` | `TEXT` | Yes | — | FK -> `projects(id)` |
| `name` | `TEXT` | No | — | — |
| `description` | `TEXT` | Yes | — | — |
| `created_at` | `TEXT` | No | — | — |
| `updated_at` | `TEXT` | No | — | — |

**Foreign keys:**
- `project_id` -> `projects(id)` (ON DELETE CASCADE)

**Indexes:**
- `idx_tags_global_name` (UNIQUE on `name`) `WHERE project_id IS NULL`
- `idx_tags_project_name` (UNIQUE on `project_id, name`) `WHERE project_id IS NOT NULL`
