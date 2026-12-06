CREATE TABLE IF NOT EXISTS project_usage (
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  day date NOT NULL,
  events integer NOT NULL CHECK (events > 0),
  PRIMARY KEY (project_id, day)
);
