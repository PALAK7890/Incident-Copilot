CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  api_key_hash text NOT NULL UNIQUE,
  github_repo text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id),
  fingerprint text NOT NULL,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  first_seen timestamptz NOT NULL,
  last_seen timestamptz NOT NULL,
  event_count integer NOT NULL CHECK (event_count > 0),
  embedding vector,
  UNIQUE (project_id, id)
);

CREATE UNIQUE INDEX incidents_open_fingerprint
  ON incidents (project_id, fingerprint) WHERE status = 'open';
CREATE INDEX incidents_feed ON incidents (project_id, last_seen DESC, id DESC);

CREATE TABLE events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  incident_id uuid NOT NULL,
  fingerprint text NOT NULL,
  message text NOT NULL,
  stack_trace text NOT NULL,
  frames jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (project_id, incident_id) REFERENCES incidents (project_id, id)
);

CREATE INDEX events_by_incident ON events (project_id, incident_id, created_at DESC, id DESC);
