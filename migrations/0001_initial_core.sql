CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE project_paths (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_project_paths_project_id ON project_paths(project_id);

CREATE TABLE states (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('open', 'parked', 'closed')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_states_global_name
  ON states(name)
  WHERE project_id IS NULL;

CREATE UNIQUE INDEX idx_states_project_name
  ON states(project_id, name)
  WHERE project_id IS NOT NULL;

CREATE TABLE tags (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_tags_global_name
  ON tags(name)
  WHERE project_id IS NULL;

CREATE UNIQUE INDEX idx_tags_project_name
  ON tags(project_id, name)
  WHERE project_id IS NOT NULL;

INSERT INTO states (id, project_id, name, kind, sort_order, created_at, updated_at) VALUES
  ('00000000-0000-4000-8000-000000000001', NULL, 'open', 'open', 10, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('00000000-0000-4000-8000-000000000002', NULL, 'parked', 'parked', 20, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('00000000-0000-4000-8000-000000000003', NULL, 'done', 'closed', 30, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('00000000-0000-4000-8000-000000000004', NULL, 'dropped', 'closed', 40, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
