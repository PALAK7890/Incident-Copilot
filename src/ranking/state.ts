import type { Pool } from 'pg';

export async function claimNextForRanking(db: Pool) {
  const result = await db.query<{ id: string }>(
    "UPDATE incidents SET llm_status = 'running', llm_error = NULL " +
    "WHERE id = (SELECT id FROM incidents WHERE llm_status = 'pending' AND analysis_status = 'done' " +
    'ORDER BY first_seen, id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *',
  );
  return result.rows[0] ?? null;
}

export async function finishWithoutRanking(db: Pool, incidentId: string, status: 'skipped' | 'failed', code?: string) {
  await db.query(
    'UPDATE incidents SET llm_status = $2, llm_error = $3 WHERE id = $1',
    [incidentId, status, code ?? null],
  );
}
