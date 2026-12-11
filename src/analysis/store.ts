import { redactSecrets } from '../redact.js';
import { inTransaction } from '../db.js';
import type { Pool } from 'pg';
import type { RankedSuspect, Nomination } from './expansion.js';

type StoredSuspect = Omit<RankedSuspect, 'deterministicScore' | 'nomination'> & { nomination?: Nomination };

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

export async function failAnalysis(db: Pool, incidentId: string, code: string, token?: string) {
  await db.query(
    "UPDATE incidents SET analysis_status = 'failed', analysis_error = $2, worker_token = NULL, worker_lease_until = NULL " +
    "WHERE id = $1 AND worker_token IS NOT DISTINCT FROM $3::uuid",
    [incidentId, code, token],
  );
}

export async function saveSuspects(db: Pool, incidentId: string, suspects: StoredSuspect[], token?: string) {
  await inTransaction(db, async (client) => {
    const owned = await client.query(
      "UPDATE incidents SET analysis_status = 'done', analyzed_at = now(), analysis_error = NULL, " +
      "llm_status = 'pending', llm_error = NULL, llm_summary = NULL, llm_root_cause = NULL, ranked_at = NULL, worker_token = NULL, worker_lease_until = NULL " +
      "WHERE id = $1 AND worker_token IS NOT DISTINCT FROM $2::uuid",
      [incidentId, token],
    );
    if (!owned.rowCount) return;

    await client.query('DELETE FROM suspects WHERE incident_id = $1', [incidentId]);
    for (const suspect of suspects) {
      await client.query(
        'INSERT INTO suspects (incident_id, rank, commit_sha, score, message, author, committed_at, html_url, evidence, nomination) ' +
        'VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
        [incidentId, suspect.rank, suspect.sha, suspect.score, redactSecrets(suspect.message),
          suspect.author === null ? null : redactSecrets(suspect.author),
          suspect.committedAt, suspect.htmlUrl, JSON.stringify(suspect.evidence.map(item => 'reason' in item ? {
            reason: item.reason, files: item.files.map(file => redactSecrets(file)),
          } : ({
            ...item, function: redactSecrets(item.function), file: redactSecrets(item.file),
            matchedRepoPath: redactSecrets(item.matchedRepoPath),
          }))), suspect.nomination ?? 'stack_match'],
      );
    }
  });
}
