ALTER TABLE incidents
  ADD COLUMN IF NOT EXISTS embed_status text NOT NULL DEFAULT 'pending'
    CHECK (embed_status IN ('pending','running','done','failed','skipped')),
  ADD COLUMN IF NOT EXISTS embed_error text,
  ADD COLUMN IF NOT EXISTS embed_model text,
  ADD COLUMN IF NOT EXISTS embed_input_hash text,
  ADD COLUMN IF NOT EXISTS embedded_at timestamptz,
  ADD COLUMN IF NOT EXISTS embed_worker_token uuid,
  ADD COLUMN IF NOT EXISTS embed_worker_lease_until timestamptz,
  ADD COLUMN IF NOT EXISTS resolution_note text,
  ADD COLUMN IF NOT EXISTS fix_commit_sha text,
  ADD COLUMN IF NOT EXISTS resolved_at timestamptz;

DO $$
BEGIN
  IF (SELECT atttypmod FROM pg_attribute
      WHERE attrelid = 'incidents'::regclass AND attname = 'embedding') <> 1536 THEN
    ALTER TABLE incidents ALTER COLUMN embedding TYPE vector(1536)
      USING CASE WHEN vector_dims(embedding) = 1536 THEN embedding END;
  END IF;
  BEGIN
    CREATE INDEX IF NOT EXISTS incidents_embedding_cosine ON incidents USING hnsw (embedding vector_cosine_ops);
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION USING ERRCODE = 'P0406',
      MESSAGE = 'Cannot create the cosine HNSW index. Check pgvector 0.5.0 or later and index permissions.';
  END;
END $$;

CREATE INDEX IF NOT EXISTS incidents_memory_fingerprint ON incidents (project_id, fingerprint);
