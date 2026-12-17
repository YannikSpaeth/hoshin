DROP TABLE IF EXISTS proposal_sessions;
DROP TABLE IF EXISTS proposal_tags;
DROP TABLE IF EXISTS proposals;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS states;
DROP TABLE IF EXISTS tags;

CREATE TABLE threads (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  summary TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'active', 'parked', 'closed')),
  external_ref TEXT,
  harness TEXT,
  session_id TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (harness IS NULL AND session_id IS NULL)
    OR (harness IS NOT NULL AND session_id IS NOT NULL)
  )
);

CREATE INDEX idx_threads_project_status_updated
  ON threads(project_id, status, updated_at);

CREATE INDEX idx_threads_project_updated
  ON threads(project_id, updated_at);

CREATE INDEX idx_threads_external_ref
  ON threads(project_id, external_ref)
  WHERE external_ref IS NOT NULL;

CREATE INDEX idx_threads_project_pointer
  ON threads(project_id, harness, session_id)
  WHERE harness IS NOT NULL AND session_id IS NOT NULL;

CREATE TABLE questions (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES questions(id) ON DELETE SET NULL,
  question TEXT NOT NULL,
  answer TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'answered', 'parked', 'synced')),
  role TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (parent_id IS NULL OR parent_id <> id)
);

CREATE INDEX idx_questions_thread_status_created
  ON questions(thread_id, status, created_at);

CREATE INDEX idx_questions_parent_id
  ON questions(parent_id)
  WHERE parent_id IS NOT NULL;
