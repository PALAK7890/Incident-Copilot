-- Both pipeline stages run exclusively per incident.
ALTER TABLE incidents
  ADD COLUMN worker_token uuid,
  ADD COLUMN worker_lease_until timestamptz;

CREATE INDEX incidents_expiring_work ON incidents (worker_lease_until)
  WHERE analysis_status = 'running' OR llm_status = 'running';
