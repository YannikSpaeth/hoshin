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
  questions {
    TEXT id PK
    TEXT thread_id FK
    TEXT parent_id FK
    TEXT question
    TEXT answer
    TEXT status
    TEXT role
    TEXT payload_json
    TEXT created_at
    TEXT updated_at
  }
  threads {
    TEXT id PK
    TEXT project_id FK
    TEXT title
    TEXT summary
    TEXT status
    TEXT external_ref
    TEXT harness
    TEXT session_id
    TEXT payload_json
    TEXT created_at
    TEXT updated_at
  }

  projects ||--o{ project_paths : "project_id"
  projects ||--o{ threads : "project_id"
  questions |o--o{ questions : "parent_id"
  threads ||--o{ questions : "thread_id"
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

### `questions`

| Column | Type | Nullable | Default | Keys |
| --- | --- | --- | --- | --- |
| `id` | `TEXT` | No | — | PK |
| `thread_id` | `TEXT` | No | — | FK -> `threads(id)` |
| `parent_id` | `TEXT` | Yes | — | FK -> `questions(id)` |
| `question` | `TEXT` | No | — | — |
| `answer` | `TEXT` | Yes | — | — |
| `status` | `TEXT` | No | `'open'` | — |
| `role` | `TEXT` | No | — | — |
| `payload_json` | `TEXT` | No | `'{}'` | — |
| `created_at` | `TEXT` | No | — | — |
| `updated_at` | `TEXT` | No | — | — |

**Foreign keys:**
- `parent_id` -> `questions(id)` (ON DELETE SET NULL)
- `thread_id` -> `threads(id)` (ON DELETE CASCADE)

**Check constraints:**
- `status IN ('open', 'answered', 'parked', 'synced')`
- `json_valid(payload_json)`
- `parent_id IS NULL OR parent_id <> id`

**Indexes:**
- `idx_questions_parent_id` (on `parent_id`) `WHERE parent_id IS NOT NULL`
- `idx_questions_thread_status_created` (on `thread_id, status, created_at`)

### `threads`

| Column | Type | Nullable | Default | Keys |
| --- | --- | --- | --- | --- |
| `id` | `TEXT` | No | — | PK |
| `project_id` | `TEXT` | No | — | FK -> `projects(id)` |
| `title` | `TEXT` | No | — | — |
| `summary` | `TEXT` | Yes | — | — |
| `status` | `TEXT` | No | `'open'` | — |
| `external_ref` | `TEXT` | Yes | — | — |
| `harness` | `TEXT` | Yes | — | — |
| `session_id` | `TEXT` | Yes | — | — |
| `payload_json` | `TEXT` | No | `'{}'` | — |
| `created_at` | `TEXT` | No | — | — |
| `updated_at` | `TEXT` | No | — | — |

**Foreign keys:**
- `project_id` -> `projects(id)` (ON DELETE CASCADE)

**Check constraints:**
- `status IN ('open', 'active', 'parked', 'closed')`
- `json_valid(payload_json)`
- `(harness IS NULL AND session_id IS NULL) OR (harness IS NOT NULL AND session_id IS NOT NULL)`

**Indexes:**
- `idx_threads_external_ref` (on `project_id, external_ref`) `WHERE external_ref IS NOT NULL`
- `idx_threads_project_pointer` (on `project_id, harness, session_id`) `WHERE harness IS NOT NULL AND session_id IS NOT NULL`
- `idx_threads_project_status_updated` (on `project_id, status, updated_at`)
- `idx_threads_project_updated` (on `project_id, updated_at`)
