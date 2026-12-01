import type { Pool } from 'pg';

export async function claimNextIncident(db: Pool) {
  const result = await db.query<{ id: string }>(
    "UPDATE incidents SET analysis_status = 'running', analysis_error = NULL " +
    "WHERE id = (SELECT id FROM incidents WHERE analysis_status = 'pending' " +
    'ORDER BY first_seen, id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id',
  );
  return result.rows[0] ?? null;
}
