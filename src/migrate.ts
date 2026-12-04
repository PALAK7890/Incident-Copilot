import { requirePgvector } from './config/pgvector.js';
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
    for (const migration of migrations.sort()) {
      const version = Number(migration.slice(0, 3));
      const applied = await client.query('SELECT 1 FROM schema_migrations WHERE version = $1', [version]);
      if (applied.rowCount) continue;
      await client.query(await readFile(new URL(migration, directory), 'utf8'));
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version]);
    }
  });
} catch (error) {
  const message = error instanceof Error && error.message.startsWith('pgvector is required.')
    ? error.message : 'Database migration failed. Check connectivity, permissions and migration history.';
  console.error(message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
