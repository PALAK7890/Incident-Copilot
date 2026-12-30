-- A sign-in inherits a single existing grant. Re-check that grant on every request.
CREATE TABLE github_accounts (
  identity_id uuid PRIMARY KEY,
  credential_hash text NOT NULL,
  session_hash text UNIQUE,
  expires_at timestamptz NOT NULL
);
ALTER TABLE incidents ADD COLUMN fix_proposal jsonb;
