import type { PoolClient } from 'pg';

/** Hold the project lock through the paid review and its commit. Ingestion can still insert events. */
export async function rankingBudget(client: PoolClient, projectId: string, incidentId: string, limit: number, token?: string) {
  await client.query('SELECT id FROM projects WHERE id = $1 FOR NO KEY UPDATE', [projectId]);
  const owned = await client.query(
    'SELECT 1 FROM incidents WHERE id = $1 AND worker_token IS NOT DISTINCT FROM $2::uuid', [incidentId, token],
  );
  if (!owned.rowCount) return 'lost_claim';
  if (limit === 0) return 'daily_limit';
  const result = await client.query<{ available: boolean }>(
    `SELECT count(*) < $2::bigint AS available
     FROM incidents, (SELECT date_trunc('day', statement_timestamp(), 'UTC') AS start) AS today
     WHERE project_id = $1 AND (llm_last_paid_at >= today.start OR
       (llm_status = 'done' AND NOT llm_ranked_from_cache AND ranked_at >= today.start))`, [projectId, limit],
  );
  return result.rows[0]?.available ? 'available' : 'daily_limit';
}
