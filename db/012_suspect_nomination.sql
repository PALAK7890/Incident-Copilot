ALTER TABLE suspects ADD COLUMN IF NOT EXISTS nomination text NOT NULL DEFAULT 'stack_match'
  CHECK (nomination IN ('stack_match', 'risk_file'));
