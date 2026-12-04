import { connect } from './db.js';
import { createKey, hashKey } from './keys.js';

const [name, repository] = process.argv.slice(2);
if (!name?.trim() || (repository !== undefined && !/^[\w.-]+\/[\w.-]+$/.test(repository))) {
  throw new Error('Usage: npm run project:create -- "Project name" [owner/repository]');
}

const pool = connect();
try {
  const apiKey = createKey();
  const result = await pool.query(
    'INSERT INTO projects (name, api_key_hash, github_repo) VALUES ($1, $2, $3) RETURNING id',
    [name.trim(), hashKey(apiKey), repository ?? null],
  );
  console.log(JSON.stringify({ projectId: result.rows[0].id, apiKey }));
} catch (error) {
  if (process.env.NODE_ENV !== 'production') throw error;
  console.error('Project creation failed. Check database connectivity and migrations.');
  process.exitCode = 1;
} finally {
  await pool.end();
}
