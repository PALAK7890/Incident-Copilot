CREATE TABLE IF NOT EXISTS retention_schedule (
  singleton boolean PRIMARY KEY CHECK (singleton),
  last_started_at timestamptz NOT NULL
);
