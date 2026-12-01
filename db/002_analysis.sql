ALTER TABLE events
  ADD COLUMN IF NOT EXISTS release text,
  ADD COLUMN IF NOT EXISTS environment text;

ALTER TABLE incidents
  ADD COLUMN analysis_status text NOT NULL DEFAULT 'pending'
    CHECK (analysis_status IN ('pending', 'running', 'done', 'failed')),
  ADD COLUMN analysis_error text,
  ADD COLUMN analyzed_at timestamptz;

CREATE INDEX incidents_pending_analysis ON incidents (first_seen, id)
  WHERE analysis_status = 'pending';

CREATE TABLE suspects (
  id serial PRIMARY KEY,
  incident_id uuid NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  rank integer NOT NULL,
  commit_sha text NOT NULL,
  score real NOT NULL,
  message text NOT NULL,
  author text,
  committed_at timestamptz,
  html_url text,
  evidence jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (incident_id, commit_sha)
);
