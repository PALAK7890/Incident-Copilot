import type { Pool } from 'pg';

export async function claimNextIncident(db: Pool) {
  const result = await db.query<{ id: string; first_seen: Date; analysis_status: 'running' }>(
    "UPDATE incidents SET analysis_status = 'running', analysis_error = NULL " +
    "WHERE id = (SELECT id FROM incidents WHERE analysis_status = 'pending' " +
    'ORDER BY first_seen, id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *',
  );
  return result.rows[0] ?? null;
}

export async function queueIncidentAnalysis(db: Pool, projectId: string, incidentId: string) {
  const result = await db.query<{ status: 'pending' | 'running' }>(
    "WITH target AS (SELECT id, analysis_status, llm_status FROM incidents WHERE project_id = $1 AND id = $2 FOR UPDATE), " +
    "queued AS (UPDATE incidents SET analysis_status = 'pending', analysis_error = NULL, llm_status = 'pending', " +
    "llm_error = NULL, llm_summary = NULL, llm_root_cause = NULL, ranked_at = NULL " +
    "FROM target WHERE incidents.id = target.id AND target.analysis_status <> 'running' " +
    "AND target.llm_status <> 'running' RETURNING incidents.id) " +
    "SELECT CASE WHEN queued.id IS NULL THEN 'running' ELSE 'pending' END AS status " +
    'FROM target LEFT JOIN queued ON queued.id = target.id',
    [projectId, incidentId],
  );
  return result.rows[0]?.status ?? null;
}
