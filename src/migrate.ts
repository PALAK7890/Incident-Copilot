import { readFile } from 'node:fs/promises';
import { connect } from './db.js';

const pool = connect();
try {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(683912340)');
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY)');
    const applied = await client.query('SELECT 1 FROM schema_migrations WHERE version = 1');
    if (!applied.rowCount) {
      const sql = await readFile(new URL('../../db/001_initial.sql', import.meta.url), 'utf8');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (version) VALUES (1)');
    }
    await client.query('COMMIT');
  } finally {
    client.release(true);
  }
} finally {
  await pool.end();
}
