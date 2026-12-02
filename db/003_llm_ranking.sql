ALTER TABLE suspects
  ADD COLUMN llm_confidence real,
  ADD COLUMN llm_reasoning text,
  ADD COLUMN llm_citations jsonb,
  ADD COLUMN final_score real;

ALTER TABLE incidents
  ADD COLUMN llm_status text NOT NULL DEFAULT 'pending'
    CHECK (llm_status IN ('pending', 'running', 'done', 'failed', 'skipped')),
  ADD COLUMN llm_error text,
  ADD COLUMN llm_summary text,
  ADD COLUMN llm_root_cause text,
  ADD COLUMN llm_input_hash text,
  ADD COLUMN llm_result jsonb,
  ADD COLUMN ranked_at timestamptz;

CREATE INDEX incidents_pending_ranking ON incidents (first_seen, id)
  WHERE llm_status = 'pending' AND analysis_status = 'done';
