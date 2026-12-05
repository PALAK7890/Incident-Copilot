CREATE INDEX IF NOT EXISTS incidents_embedding_work ON incidents (first_seen, id)
  WHERE embed_status IN ('pending', 'running');
