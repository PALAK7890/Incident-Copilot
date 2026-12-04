-- ranked_at also records cache replays and is cleared when analysis is queued.
-- Keep the last paid completion across those transitions for the UTC budget.
ALTER TABLE incidents
  ADD COLUMN llm_last_paid_at timestamptz,
  ADD COLUMN llm_ranked_from_cache boolean NOT NULL DEFAULT false;

UPDATE incidents SET llm_last_paid_at = ranked_at
WHERE llm_status = 'done' AND ranked_at IS NOT NULL;

CREATE INDEX incidents_paid_reviews ON incidents (project_id, llm_last_paid_at)
  WHERE llm_last_paid_at IS NOT NULL;
