CREATE TABLE project_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
  name text NOT NULL, role text NOT NULL CHECK (role IN ('viewer','responder','ingest')),
  key_hash text UNIQUE NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL, revoked_at timestamptz
);
CREATE INDEX access_by_project ON project_access(project_id,created_at DESC);
CREATE TABLE access_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
  actor text NOT NULL, action text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_feed ON access_audit(project_id,created_at DESC);
ALTER TABLE incidents ADD COLUMN service text,
  ADD COLUMN dependencies text[] NOT NULL DEFAULT '{}',
  ADD COLUMN environment text, ADD COLUMN release text;
CREATE TABLE incident_minutes (
  incident_id uuid NOT NULL REFERENCES incidents ON DELETE CASCADE,
  minute timestamptz NOT NULL, hits integer NOT NULL DEFAULT 1,
  PRIMARY KEY (incident_id,minute)
);
CREATE INDEX minute_expiry ON incident_minutes(minute);
CREATE TABLE service_pulses (
  project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
  service text NOT NULL, environment text NOT NULL, release text,
  seen_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(project_id,service,environment)
);
CREATE TABLE project_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
  source text NOT NULL, kind text NOT NULL, detail text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), delivered_at timestamptz,
  attempts int NOT NULL DEFAULT 0, next_try timestamptz NOT NULL DEFAULT now(),
  UNIQUE(project_id,source,kind)
);
CREATE INDEX alerts_feed ON project_alerts(project_id,created_at DESC);
CREATE TABLE copilot_usage (
  project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
  day date NOT NULL, calls int NOT NULL, PRIMARY KEY(project_id,day)
);
