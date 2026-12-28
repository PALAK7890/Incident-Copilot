import { PgvectorUnavailable, requirePgvector } from './config/pgvector.js';
import { readdir, readFile } from 'node:fs/promises';
import { connect, inTransaction } from './db.js';

const pool = connect();
try {
  await inTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(683912340)');
    await requirePgvector(client);
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY)');
    const directory = new URL('../../db/', import.meta.url);
    const migrations = (await readdir(directory)).filter((name) => /^\d{3}_[\w-]+\.sql$/.test(name));
    let createdSchema = false;
    for (const migration of migrations.sort()) {
      const version = Number(migration.slice(0, 3));
      const applied = await client.query('SELECT 1 FROM schema_migrations WHERE version = $1', [version]);
      if (applied.rowCount) continue;
      await client.query(await readFile(new URL(migration, directory), 'utf8'));
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version]);
      if (version === 1) createdSchema = true;
    }

    // Seed only a brand-new schema under the migration lock. Never recreate
    // a revoked key on subsequent deploys or apply it to an existing project.
    const keyHash = process.env.INITIAL_PROJECT_KEY_HASH?.trim();
    if (createdSchema && keyHash) {
      if (!/^[0-9a-f]{64}$/.test(keyHash)) throw new Error('Invalid initial project key hash');
      await client.query('INSERT INTO projects (name, api_key_hash) VALUES ($1, $2)',
        ['Incident Copilot', keyHash]);
    }
  });
} catch (error) {
  const message = error instanceof Error && 'code' in error && error.code === 'P0406'
    ? 'Cannot create the HNSW index. Check pgvector 0.5.0 or later and index permissions.'
    : error instanceof PgvectorUnavailable
    ? error.message : 'Database migration failed. Check connectivity, permissions and migration history.';
  console.error(message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
