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

export async function saveSuspects(db: Pool, incidentId: string, suspects: ReturnType<typeof rankSuspects>) {
  const client = await db.connect();
  let discard = false;
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM suspects WHERE incident_id = $1', [incidentId]);
    for (const suspect of suspects) {
      await client.query(
        'INSERT INTO suspects (incident_id, rank, commit_sha, score, message, author, committed_at, html_url, evidence) ' +
        'VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
        [incidentId, suspect.rank, suspect.sha, suspect.score, suspect.message, suspect.author,
          suspect.committedAt, suspect.htmlUrl, JSON.stringify(suspect.evidence)],
      );
    }
    await client.query(
      "UPDATE incidents SET analysis_status = 'done', analyzed_at = now(), analysis_error = NULL, " +
      "llm_status = 'pending', llm_error = NULL, llm_summary = NULL, llm_root_cause = NULL, ranked_at = NULL WHERE id = $1",
      [incidentId],
    );
    await client.query('COMMIT');
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}
