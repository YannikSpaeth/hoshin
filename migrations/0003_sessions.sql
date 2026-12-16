CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  sequence_number INTEGER,
  label TEXT NOT NULL,
  harness TEXT,
  session_id TEXT,
  parent_session_id TEXT,
  external_ref TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  summary TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (harness IS NULL AND session_id IS NULL)
    OR (harness IS NOT NULL AND session_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX idx_sessions_project_role_seq
  ON sessions(project_id, role, sequence_number)
  WHERE sequence_number IS NOT NULL;

CREATE UNIQUE INDEX idx_sessions_project_pointer
  ON sessions(project_id, harness, session_id)
  WHERE harness IS NOT NULL AND session_id IS NOT NULL;

CREATE INDEX idx_sessions_project_status_updated
  ON sessions(project_id, status, updated_at);

CREATE INDEX idx_sessions_project_role
  ON sessions(project_id, role);

CREATE INDEX idx_sessions_external_ref
  ON sessions(project_id, external_ref)
  WHERE external_ref IS NOT NULL;

CREATE INDEX idx_sessions_parent_session_id
  ON sessions(project_id, parent_session_id)
  WHERE parent_session_id IS NOT NULL;
