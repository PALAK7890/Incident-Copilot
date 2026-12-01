import type { Pool } from 'pg';
import type { rankSuspects } from './scoring.js';

export async function loadAnalysisInput(db: Pool, incidentId: string) {
  const result = await db.query<{
    first_seen: Date;
    github_repo: string | null;
    stack_trace: string | null;
    release: string | null;
  }>(
    "SELECT i.first_seen, p.github_repo, event.stack_trace, event.release " +
    "FROM incidents i JOIN projects p ON p.id = i.project_id " +
    "LEFT JOIN LATERAL (SELECT stack_trace, release FROM events WHERE project_id = i.project_id " +
    "AND incident_id = i.id ORDER BY created_at DESC, id DESC LIMIT 1) event ON true WHERE i.id = $1",
    [incidentId],
  );
  return result.rows[0];
}

export async function failAnalysis(db: Pool, incidentId: string, code: string) {
  await db.query(
    "UPDATE incidents SET analysis_status = 'failed', analysis_error = $2 WHERE id = $1",
    [incidentId, code],
  );
}
