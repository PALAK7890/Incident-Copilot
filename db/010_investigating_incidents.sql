ALTER TABLE incidents DROP CONSTRAINT IF EXISTS incidents_status_check;
ALTER TABLE incidents ADD CONSTRAINT incidents_status_check CHECK (status IN ('open','investigating','resolved'));

CREATE UNIQUE INDEX IF NOT EXISTS incidents_active_fingerprint ON incidents(project_id, fingerprint)
  WHERE status IN ('open','investigating');
DROP INDEX IF EXISTS incidents_open_fingerprint;
