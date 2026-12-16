INSERT OR IGNORE INTO states (id, project_id, name, kind, sort_order, created_at, updated_at) VALUES
  ('00000000-0000-4000-8000-000000000005', NULL, 'raw', 'open', 11, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('00000000-0000-4000-8000-000000000006', NULL, 'needs_info', 'open', 12, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('00000000-0000-4000-8000-000000000007', NULL, 'ready', 'open', 13, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('00000000-0000-4000-8000-000000000008', NULL, 'rejected', 'closed', 35, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('00000000-0000-4000-8000-000000000009', NULL, 'promoted', 'closed', 36, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

CREATE TABLE proposals (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  state_id TEXT NOT NULL REFERENCES states(id),
  reason TEXT,
  external_ref TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_proposals_project_state ON proposals(project_id, state_id);
CREATE INDEX idx_proposals_project_updated ON proposals(project_id, updated_at);
CREATE INDEX idx_proposals_external_ref
  ON proposals(project_id, external_ref)
  WHERE external_ref IS NOT NULL;

CREATE TABLE proposal_tags (
  proposal_id TEXT NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (proposal_id, tag_id)
);

CREATE INDEX idx_proposal_tags_tag_id ON proposal_tags(tag_id);

CREATE TABLE proposal_sessions (
  id TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
  harness TEXT NOT NULL,
  session_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_proposal_sessions_unique
  ON proposal_sessions(proposal_id, harness, session_id);
CREATE INDEX idx_proposal_sessions_proposal_id
  ON proposal_sessions(proposal_id);
