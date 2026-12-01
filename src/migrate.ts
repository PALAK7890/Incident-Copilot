import { readdir, readFile } from 'node:fs/promises';
import { connect } from './db.js';

const pool = connect();
try {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(683912340)');
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY)');
    const directory = new URL('../../db/', import.meta.url);
    const migrations = (await readdir(directory)).filter((name) => /^\d{3}_[\w-]+\.sql$/.test(name));
    for (const migration of migrations.sort()) {
      const version = Number(migration.slice(0, 3));
      const applied = await client.query('SELECT 1 FROM schema_migrations WHERE version = $1', [version]);
      if (applied.rowCount) continue;
      await client.query(await readFile(new URL(migration, directory), 'utf8'));
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version]);
    }
    await client.query('COMMIT');
  } finally {
    client.release(true);
  }
} finally {
  await pool.end();
}
