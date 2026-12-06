CREATE TABLE IF NOT EXISTS postmortems (
  incident_id uuid PRIMARY KEY REFERENCES incidents(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('pending','running','draft','failed')),
  content jsonb,
  generated_by text CHECK (generated_by IN ('llm','template')),
  edited boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 0,
  input_hash text,
  model text,
  error text,
  generated_at timestamptz,
  last_paid_at timestamptz,
  paid_on_day integer NOT NULL DEFAULT 0,
  github_issue_url text,
  github_issue_number integer,
  issue_lock_at timestamptz,
  issue_lock_token uuid,
  worker_token uuid,
  worker_lease_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS postmortems_queue ON postmortems (status, created_at);
