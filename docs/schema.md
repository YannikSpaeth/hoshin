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
  proposal_sessions {
    TEXT id PK
    TEXT proposal_id FK
    TEXT harness
    TEXT session_id
    TEXT created_at
  }
  proposal_tags {
    TEXT proposal_id PK,FK
    TEXT tag_id PK,FK
    TEXT created_at
  }
  proposals {
    TEXT id PK
    TEXT project_id FK
    TEXT title
    TEXT summary
    TEXT state_id FK
    TEXT reason
    TEXT external_ref
    TEXT payload_json
    TEXT created_at
    TEXT updated_at
  }
  sessions {
    TEXT id PK
    TEXT project_id FK
    TEXT role
    INTEGER sequence_number
    TEXT label
    TEXT harness
    TEXT session_id
    TEXT parent_session_id
    TEXT external_ref
    TEXT status
    TEXT summary
    TEXT payload_json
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
  projects ||--o{ proposals : "project_id"
  projects ||--o{ sessions : "project_id"
  projects |o--o{ states : "project_id"
  projects |o--o{ tags : "project_id"
  proposals ||--o{ proposal_sessions : "proposal_id"
  proposals ||--o{ proposal_tags : "proposal_id"
  states ||--o{ proposals : "state_id"
  tags ||--o{ proposal_tags : "tag_id"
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

### `proposal_sessions`

| Column | Type | Nullable | Default | Keys |
| --- | --- | --- | --- | --- |
| `id` | `TEXT` | No | — | PK |
| `proposal_id` | `TEXT` | No | — | FK -> `proposals(id)` |
| `harness` | `TEXT` | No | — | — |
| `session_id` | `TEXT` | No | — | — |
| `created_at` | `TEXT` | No | — | — |

**Foreign keys:**
- `proposal_id` -> `proposals(id)` (ON DELETE CASCADE)

**Indexes:**
- `idx_proposal_sessions_proposal_id` (on `proposal_id`)
- `idx_proposal_sessions_unique` (UNIQUE on `proposal_id, harness, session_id`)

### `proposal_tags`

| Column | Type | Nullable | Default | Keys |
| --- | --- | --- | --- | --- |
| `proposal_id` | `TEXT` | No | — | PK, FK -> `proposals(id)` |
| `tag_id` | `TEXT` | No | — | PK, FK -> `tags(id)` |
| `created_at` | `TEXT` | No | — | — |

**Foreign keys:**
- `proposal_id` -> `proposals(id)` (ON DELETE CASCADE)
- `tag_id` -> `tags(id)` (ON DELETE CASCADE)

**Indexes:**
- `idx_proposal_tags_tag_id` (on `tag_id`)

### `proposals`

| Column | Type | Nullable | Default | Keys |
| --- | --- | --- | --- | --- |
| `id` | `TEXT` | No | — | PK |
| `project_id` | `TEXT` | No | — | FK -> `projects(id)` |
| `title` | `TEXT` | No | — | — |
| `summary` | `TEXT` | No | — | — |
| `state_id` | `TEXT` | No | — | FK -> `states(id)` |
| `reason` | `TEXT` | Yes | — | — |
| `external_ref` | `TEXT` | Yes | — | — |
| `payload_json` | `TEXT` | No | `'{}'` | — |
| `created_at` | `TEXT` | No | — | — |
| `updated_at` | `TEXT` | No | — | — |

**Foreign keys:**
- `project_id` -> `projects(id)` (ON DELETE CASCADE)
- `state_id` -> `states(id)`

**Check constraints:**
- `json_valid(payload_json)`

**Indexes:**
- `idx_proposals_external_ref` (on `project_id, external_ref`) `WHERE external_ref IS NOT NULL`
- `idx_proposals_project_state` (on `project_id, state_id`)
- `idx_proposals_project_updated` (on `project_id, updated_at`)

### `sessions`

| Column | Type | Nullable | Default | Keys |
| --- | --- | --- | --- | --- |
| `id` | `TEXT` | No | — | PK |
| `project_id` | `TEXT` | No | — | FK -> `projects(id)` |
| `role` | `TEXT` | No | — | — |
| `sequence_number` | `INTEGER` | Yes | — | — |
| `label` | `TEXT` | No | — | — |
| `harness` | `TEXT` | Yes | — | — |
| `session_id` | `TEXT` | Yes | — | — |
| `parent_session_id` | `TEXT` | Yes | — | — |
| `external_ref` | `TEXT` | Yes | — | — |
| `status` | `TEXT` | No | `'active'` | — |
| `summary` | `TEXT` | Yes | — | — |
| `payload_json` | `TEXT` | No | `'{}'` | — |
| `created_at` | `TEXT` | No | — | — |
| `updated_at` | `TEXT` | No | — | — |

**Foreign keys:**
- `project_id` -> `projects(id)` (ON DELETE CASCADE)

**Check constraints:**
- `status IN ('active', 'closed')`
- `json_valid(payload_json)`
- `(harness IS NULL AND session_id IS NULL) OR (harness IS NOT NULL AND session_id IS NOT NULL)`

**Indexes:**
- `idx_sessions_external_ref` (on `project_id, external_ref`) `WHERE external_ref IS NOT NULL`
- `idx_sessions_parent_session_id` (on `project_id, parent_session_id`) `WHERE parent_session_id IS NOT NULL`
- `idx_sessions_project_pointer` (UNIQUE on `project_id, harness, session_id`) `WHERE harness IS NOT NULL AND session_id IS NOT NULL`
- `idx_sessions_project_role` (on `project_id, role`)
- `idx_sessions_project_role_seq` (UNIQUE on `project_id, role, sequence_number`) `WHERE sequence_number IS NOT NULL`
- `idx_sessions_project_status_updated` (on `project_id, status, updated_at`)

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
